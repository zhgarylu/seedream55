// 生成独立的静态演示站点 docs/：不需要服务端，也不调用任何模型，可直接用 GitHub Pages 托管。
// 用法：npm run demo
// 它把学生端页面和下面列出的课件复制到 docs/，并生成一个课件画廊首页。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'docs');

// 要放进演示站的课件。subject 用来补上早期课件缺少的学科字段。
const DEMOS = [
  { id: 'mwz5b11i2bf6ac' }, // 图解标签：花的结构
  { id: 'mwz5n38s68c0d4' }, // 图解标签：火山的内部结构
  { id: 'mwz5n38673da6f' }, // 过程时间轴：菜豆的一生
  { id: 'mwz5n38q809827' }, // 过程时间轴：蝴蝶的一生
  { id: 'mx1vzyh0dab3e3' }, // 互动场景：广州地标与花景（24 个对象）
  { id: 'mwymzuu14b6856', subject: '科学' },
  { id: 'mwyngkq51f78f0', subject: '科学' },
  { id: 'mwyo7taie1e20d' },
  { id: 'mwyo7tbb3b595f' },
  { id: 'mwyo7tbd2a3e66' },
  { id: 'mwyodtrof2b591' },
  { id: 'o2testmwynu8sp', subject: '化学' },
  { id: 'mwyodtrm84e9bc' },
  { id: 'mwyodtrq8758a4' },
];
// “框选编辑”实验用到的图片（都在制取氧气那份课件的目录里）
const EDIT_LESSON = 'o2testmwynu8sp';
const EDITS = [
  { file: 'scene.webp', title: '原图', note: '模型第一次生成的装置图。铁夹夹在了试管底部，是错的。' },
  { file: 'edit-clamp.jpg', title: '修正铁夹', note: '框选铁架台和试管，让铁夹改夹在靠近管口处。' },
  { file: 'edit-cotton.jpg', title: '去掉棉花', note: '只框选试管口，去掉棉花，其余画面完全不变。' },
  { file: 'edit-tilt.jpg', title: '试管口朝上', note: '把试管改成管口朝上，导管自动改道接入水槽。' },
];

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'lessons'), { recursive: true });
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
for (const f of ['play.html', 'play.js', 'label.html', 'label.js', 'process.html', 'process.js', 'pop.html', 'pop.js', 'film.html', 'film.js', 'paper-common.js', 'style.css']) fs.copyFileSync(path.join(ROOT, 'public', f), path.join(OUT, f));
// 纸艺页面用到的第三方库（papercraft、three.js，都是 MIT）和纸火车图片
for (const dir of ['papercraft', 'vendor', 'assets']) fs.cpSync(path.join(ROOT, 'public', dir), path.join(OUT, dir), { recursive: true });

const lessons = [];
for (const demo of DEMOS) {
  const src = path.join(ROOT, 'lessons', demo.id);
  if (!fs.existsSync(path.join(src, 'lesson.json'))) {
    console.warn(`跳过 ${demo.id}：本地没有这份课件`);
    continue;
  }
  const lesson = JSON.parse(fs.readFileSync(path.join(src, 'lesson.json'), 'utf8'));
  if (lesson.status !== 'ready') {
    console.warn(`跳过 ${demo.id}：课件还没有生成完成`);
    continue;
  }
  lesson.subject = lesson.subject || demo.subject || '科学';
  const dst = path.join(OUT, 'lessons', demo.id);
  fs.mkdirSync(dst);
  // 只复制课件实际引用的文件
  const files = lesson.type === 'process' ? lesson.steps.map((s) => s.file) : [lesson.scene, lesson.base, ...lesson.layers.map((l) => l.file)];
  for (const f of new Set(files)) fs.copyFileSync(path.join(src, f), path.join(dst, f));
  fs.writeFileSync(path.join(dst, 'lesson.json'), JSON.stringify(lesson, null, 2));
  lessons.push(lesson);
}

const editDir = path.join(ROOT, 'lessons', EDIT_LESSON);
const edits = EDITS.filter((e) => fs.existsSync(path.join(editDir, e.file)) && fs.existsSync(path.join(OUT, 'lessons', EDIT_LESSON)));
for (const e of edits) fs.copyFileSync(path.join(editDir, e.file), path.join(OUT, 'lessons', EDIT_LESSON, e.file));

// 三类课件各自的页面、规模说明和玩法
const KINDS = {
  scene: (l) => ({ page: 'play.html', size: `${l.layers.filter((x) => x.isObject).length} 个对象`, modes: ['探索', '找一找', ...(l.sort ? ['分一分'] : []), '拼一拼'] }),
  label: (l) => ({ page: 'label.html', size: `${l.labels.length} 个标签`, modes: ['认一认', '填标签'] }),
  process: (l) => ({ page: 'process.html', size: `${l.steps.length} 步`, modes: ['看过程', '排顺序'] }),
};
const card = (l) => {
  const k = (KINDS[l.type] || KINDS.scene)(l);
  return `<a class="panel lesson demo-card" href="${k.page}?id=${l.id}">
      <div class="thumb"><img src="lessons/${l.id}/${l.scene}" alt="" loading="lazy"></div>
      <p class="subject">${esc(l.subject)}</p>
      <h3>${esc(l.title)}</h3>
      <p class="hint">${esc(l.grade)} · ${k.size} · ${k.modes.join(' / ')}</p>
      ${l.sort ? `<p class="hint">分类任务：${esc(l.sort.categories.join(' / '))}</p>` : ''}
    </a>`;
};
// 纸艺版本：同一份互动场景数据的三维玩法。挑几份放在最前面展示。
const PAPER = ['mx1vzyh0dab3e3', 'mwyo7tbb3b595f', 'mwymzuu14b6856'];
const paperCard = (l) => `<div class="panel lesson">
      <div class="thumb"><img src="lessons/${l.id}/${l.scene}" alt="" loading="lazy"></div>
      <p class="subject">${esc(l.subject)}</p>
      <h3>${esc(l.title)}</h3>
      <p class="hint">${l.layers.filter((x) => x.isObject).length} 张纸片</p>
      <div class="pair">
        <a class="btn primary" href="film.html?id=${l.id}">纸火车旅行</a>
        <a class="btn" href="pop.html?id=${l.id}">立体书</a>
      </div>
    </div>`;
const of = (type) => lessons.filter((l) => (l.type || 'scene') === type);
const section = (type, title, text) =>
  of(type).length
    ? `<h2>${title}</h2>
  <p class="hint" style="margin-bottom:12px">${text}</p>
  <div class="grid">
    ${of(type).map(card).join('\n    ')}
  </div>`
    : '';

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>场景课件演示 · Seedream 5.5</title>
<meta name="description" content="用 Seedream 5.5 的图层拆分、富文本 OCR 和多轮编辑，把 AI 生成的插画变成可以互动的课件。">
<link rel="stylesheet" href="style.css">
<style>
  .demo-hero { padding: 28px 0 8px; }
  .demo-hero h1 { font-size: clamp(28px, 5vw, 40px); }
  .demo-hero p { color: var(--muted); max-width: 46em; margin-top: 8px; font-size: 17px; }
  .notice { margin-top: 16px; padding: 12px 16px; border-radius: var(--radius); background: #fff7e8; border: 1px solid #f1d9a8; color: #6b4a12; font-size: 14px; }
  .steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
  .steps .panel b { display: block; color: var(--brand); margin-bottom: 2px; }
  .steps .panel { font-size: 14px; color: var(--muted); }
  .demo-card { text-decoration: none; color: inherit; transition: transform .15s, border-color .15s; }
  .demo-card:hover { transform: translateY(-2px); border-color: var(--brand); }
  .subject { align-self: flex-start; font-size: 13px; font-weight: 600; color: var(--brand); background: color-mix(in srgb, var(--brand) 14%, #fff); padding: 1px 10px; border-radius: 999px; margin-top: 4px; }
  .pair { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
  .pair .btn { margin-top: 0; }
  .edits { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 12px; }
  .edits figure { margin: 0; }
  .edits img { width: 100%; display: block; border-radius: 10px; border: 1px solid var(--line); }
  .edits figcaption { font-size: 14px; color: var(--muted); margin-top: 6px; }
  .edits figcaption b { color: var(--ink); }
  footer { margin-top: 36px; color: var(--muted); font-size: 14px; }
  footer a { color: var(--brand); }
</style>
</head>
<body>
<main class="page">
  <header class="demo-hero">
    <h1>一张图，变成一节可以玩的课</h1>
    <p>老师输入学科和主题，Seedream 5.5 负责画图、拆图层、认文字、连续编辑，对话模型负责写知识卡。学生打开的是纯静态页面，不再调用任何模型。</p>
    <p class="notice">这里的图片、知识卡和分类全部由 AI 生成，<b>没有经过教师审核</b>，其中有已知的错误，仅用于演示技术效果，请勿直接用于教学。</p>
  </header>

  ${
    lessons.some((l) => PAPER.includes(l.id))
      ? `<h2>纸艺立体书：把拆出来的图层立成纸片</h2>
  <p class="hint" style="margin-bottom:12px">Seedream 5.5 拆出的透明图层直接当纸片，用 papercraft 和 three.js 立成一个纸做的世界。<b>纸火车旅行</b>是一段动画：小火车开过，地标和树丛在它前方一波波立起，从白天开到夜晚。<b>立体书</b>是玩法：按线索点对一张纸片，它就沿折痕立起来。火车本身也是 Seedream 5.5 直接生成的透明背景图。</p>
  <div class="grid">
    ${PAPER.map((id) => lessons.find((l) => l.id === id)).filter(Boolean).map(paperCard).join('\n    ')}
  </div>`
      : ''
  }

  ${section('label', '图解标签：图上的字能被认出来、拿下来', 'Seedream 5.5 先画出带文字标注的图解，拆分图层时再用富文本 OCR 认出每个标签的文字和位置。标签被抽走后，学生把名称放回正确的地方。这是 5.5 新增的能力。')}

  ${section('process', '过程时间轴：同一个画面，一步一步变', '第一张图画好后，后面每一步都是在上一张图上做修改。Seedream 5.5 的多轮编辑一致性让场景和视角保持不变，只有该变的在变。可以沿时间轴翻看，也可以给打乱的画面排序。')}

  ${section('scene', '互动场景：把画面里的事物一个个拆出来', '一张场景图里的每个事物都被拆成独立的透明图层，被遮住的部分和底图会自动补全。四种玩法：探索、找一找、分一分、拼一拼；每份课件里都有“纸艺立体书”的入口。')}

  ${
    edits.length
      ? `<h2>框选编辑：只改指定的地方</h2>
  <p class="hint" style="margin-bottom:12px">同一张“加热高锰酸钾制取氧气”的装置图，用带坐标的提示词做三次局部编辑。编辑区域以外的画面几乎不变，可以用来修正错误，也可以故意制造错误做“找错误”练习。</p>
  <div class="edits">
    ${edits.map((e) => `<figure><img src="lessons/${EDIT_LESSON}/${e.file}" alt="${esc(e.title)}" loading="lazy"><figcaption><b>${esc(e.title)}</b>　${esc(e.note)}</figcaption></figure>`).join('\n    ')}
  </div>`
      : ''
  }

  <h2>是怎么做出来的</h2>
  <div class="steps">
    <div class="panel"><b>1. 策划</b>对话模型按学科和年级，定下要学的内容，写出画面提示词。</div>
    <div class="panel"><b>2. 生图</b>Seedream 5.5 画出场景、带标注的图解，或过程的第一步。</div>
    <div class="panel"><b>3. 加工</b>拆成图层、识别文字，或在上一张图上连续编辑。</div>
    <div class="panel"><b>4. 写卡</b>对话模型看图写名称、知识点、线索和分类。</div>
    <div class="panel"><b>5. 压缩</b>图片转成 WebP，一份课件不到 1 MB。</div>
  </div>

  <footer>
    源码与说明：<a href="https://github.com/zhgarylu/seedream55">github.com/zhgarylu/seedream55</a>
  </footer>
</main>
</body>
</html>
`;
fs.writeFileSync(path.join(OUT, 'index.html'), html);

const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
console.log(`已生成 docs/：${lessons.length} 份课件，共 ${(size(OUT) / 1048576).toFixed(1)} MB`);
