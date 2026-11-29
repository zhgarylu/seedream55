// 场景课件原型的服务：静态页面 + 课件生成接口。
import './lib/env.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildLesson, SUBJECTS, TYPES, stagesOf } from './lib/pipeline.mjs';
import { apiKey } from './lib/ark.mjs';

const ROOT = import.meta.dirname;
const PUBLIC = path.join(ROOT, 'public');
const LESSONS = path.join(ROOT, 'lessons');
const PORT = Number(process.env.PORT) || 5178;
const HOST = process.env.HOST || '127.0.0.1';
// 生成课件要花钱，所以放到公网时必须设置密码；只在本机使用时可以不设。
const PASSWORD = process.env.ADMIN_PASSWORD || '';
const MAX_LESSONS_PER_DAY = Number(process.env.MAX_LESSONS_PER_DAY) || 30;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};
const GRADES = ['小学低年级', '小学中年级', '小学高年级', '初中'];

fs.mkdirSync(LESSONS, { recursive: true });

const lessonFile = (id) => path.join(LESSONS, id, 'lesson.json');
const readLesson = (id) => JSON.parse(fs.readFileSync(lessonFile(id), 'utf8'));
const writeLesson = (lesson) => fs.writeFileSync(lessonFile(lesson.id), JSON.stringify(lesson, null, 2));

function listLessons() {
  return fs
    .readdirSync(LESSONS)
    .filter((id) => fs.existsSync(lessonFile(id)))
    .map(readLesson)
    .sort((a, b) => b.createdAt - a.createdAt);
}

// 服务重启后，上次没跑完的任务不会继续，标成失败以免页面一直转圈。
for (const l of listLessons()) {
  if (l.status !== 'ready' && l.status !== 'error') {
    l.failedAt = l.status;
    l.error = '生成过程被中断（服务重启）';
    l.status = 'error';
    writeLesson(l);
  }
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function serveFile(res, baseDir, relPath) {
  const file = path.resolve(baseDir, '.' + path.posix.normalize('/' + relPath));
  if (!file.startsWith(baseDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return send(res, 404, { error: '未找到' });
  }
  send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 1e5) reject(new Error('请求体过大'));
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/* ---------- 密码校验 ---------- */
const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
const passwordMatches = (given) => crypto.timingSafeEqual(digest(given), digest(PASSWORD));

// 密码错误次数限制：同一来源 10 分钟内错 10 次就暂时拒绝，防止被逐个试出来。
const failures = new Map();
const WINDOW = 10 * 60 * 1000;
const clientOf = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
function lockedOut(req) {
  const f = failures.get(clientOf(req));
  return !!f && Date.now() - f.since < WINDOW && f.count >= 10;
}
function recordFailure(req) {
  const key = clientOf(req);
  const f = failures.get(key);
  if (!f || Date.now() - f.since >= WINDOW) failures.set(key, { since: Date.now(), count: 1 });
  else f.count++;
}

// 检查请求是否带了正确的密码；不通过时直接回应并返回 false。
function requirePassword(req, res, given) {
  if (!PASSWORD) return true;
  if (lockedOut(req)) return send(res, 429, { error: '密码错误次数过多，请 10 分钟后再试' }), false;
  if (given === undefined) {
    const h = req.headers.authorization || '';
    try {
      given = h.startsWith('Bearer ') ? decodeURIComponent(h.slice(7)) : '';
    } catch {
      given = '';
    }
  }
  if (passwordMatches(given)) return true;
  recordFailure(req);
  return send(res, 401, { error: '密码不正确' }), false;
}

async function login(req, res) {
  let input = {};
  try {
    input = JSON.parse(await readBody(req));
  } catch {}
  if (requirePassword(req, res, String(input.password ?? ''))) send(res, 200, { ok: true });
}

async function createLesson(req, res) {
  let input;
  try {
    input = JSON.parse(await readBody(req));
  } catch {
    return send(res, 400, { error: '请求格式不正确' });
  }
  const topic = String(input.topic || '').trim().slice(0, 300);
  const subject = Object.hasOwn(SUBJECTS, input.subject) ? input.subject : '科学';
  const grade = GRADES.includes(input.grade) ? input.grade : GRADES[1];
  const type = Object.hasOwn(TYPES, input.type) ? input.type : 'scene';
  // 数量的含义随类型不同（对象数 / 标签数 / 步数），只接受该类型允许的取值
  const counts = TYPES[type].counts;
  const count = counts.includes(Number(input.count)) ? Number(input.count) : counts[Math.min(1, counts.length - 1)];
  if (!topic) return send(res, 400, { error: '请填写课件主题' });
  if (!apiKey()) return send(res, 500, { error: '服务端未配置 ARK_API_KEY' });
  const today = listLessons().filter((l) => Date.now() - l.createdAt < 24 * 3600 * 1000).length;
  if (today >= MAX_LESSONS_PER_DAY) return send(res, 429, { error: `最近 24 小时已生成 ${today} 份课件，达到上限，请明天再试` });

  const lesson = {
    id: Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
    type,
    subject,
    topic,
    grade,
    count,
    title: topic,
    status: 'planning',
    createdAt: Date.now(),
  };
  fs.mkdirSync(path.join(LESSONS, lesson.id));
  writeLesson(lesson);
  send(res, 200, lesson);
  runLesson(lesson);
}

const running = new Set();

// 在后台跑生成管线；已完成的步骤记在 lesson.done 里，所以对失败的课件再调一次就是续跑。
function runLesson(lesson) {
  running.add(lesson.id);
  buildLesson(lesson, path.join(LESSONS, lesson.id), () => writeLesson(lesson))
    .catch((e) => {
      console.error(`[${lesson.id}] 生成失败：`, e.message);
      lesson.failedAt = lesson.status;
      lesson.status = 'error';
      lesson.error = e.message;
      writeLesson(lesson);
    })
    .finally(() => running.delete(lesson.id));
}

function retryLesson(res, id) {
  if (!fs.existsSync(lessonFile(id))) return send(res, 404, { error: '没有找到这份课件' });
  const lesson = readLesson(id);
  if (lesson.status !== 'error' || running.has(id)) return send(res, 409, { error: '这份课件不需要重试' });
  if (!apiKey()) return send(res, 500, { error: '服务端未配置 ARK_API_KEY' });
  lesson.status = stagesOf(lesson).find((s) => !lesson.done?.[s]) || 'packing';
  writeLesson(lesson);
  send(res, 200, lesson);
  runLesson(lesson);
}

const LOOPBACK = ['127.0.0.1', 'localhost', '::1'];
if (!LOOPBACK.includes(HOST) && !PASSWORD) {
  console.error('拒绝启动：HOST 不是本机地址时必须设置 ADMIN_PASSWORD，否则任何人都能用你的 API Key 生成课件。');
  process.exit(1);
}

http
  .createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const p = decodeURIComponent(url.pathname);

      if (p === '/api/subjects' && req.method === 'GET') return send(res, 200, Object.keys(SUBJECTS));
      if (p === '/api/types' && req.method === 'GET')
        return send(res, 200, Object.entries(TYPES).map(([id, t]) => ({ id, label: t.label, counts: t.counts, unit: t.unit })));
      if (p === '/api/lessons' && req.method === 'GET') return send(res, 200, listLessons());
      if (p === '/api/config' && req.method === 'GET') return send(res, 200, { passwordRequired: !!PASSWORD });
      if (p === '/api/login' && req.method === 'POST') return await login(req, res);
      if (p === '/api/lessons' && req.method === 'POST') return requirePassword(req, res) && (await createLesson(req, res));

      const retry = /^\/api\/lessons\/([a-z0-9]+)\/retry$/.exec(p);
      if (retry && req.method === 'POST') return requirePassword(req, res) && retryLesson(res, retry[1]);

      const m = /^\/lessons\/([a-z0-9]+)\/([\w.-]+)$/.exec(p);
      if (m && req.method === 'GET') return serveFile(res, path.join(LESSONS, m[1]), m[2]);

      if (req.method === 'GET') return serveFile(res, PUBLIC, p === '/' ? 'index.html' : p);
      send(res, 405, { error: '不支持的请求' });
    } catch (e) {
      console.error(e);
      send(res, 500, { error: '服务器内部错误' });
    }
  })
  .listen(PORT, HOST, () => {
    console.log(`场景课件原型已启动：http://localhost:${PORT}（生成课件${PASSWORD ? '需要' : '不需要'}密码）`);
    if (!apiKey()) console.warn('注意：未检测到 ARK_API_KEY，无法生成新课件。');
  });
