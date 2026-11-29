// 学生端：把拆好的图层叠回底图，提供「探索 / 找一找 / 拼一拼」三种玩法。
// 这里不调用任何模型，只读取老师端已经生成好的 lesson.json 和图片。
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const id = new URLSearchParams(location.search).get('id') || '';
const stage = $('stage');
const side = $('side');
let lesson;
let objects = []; // 可学习的对象图层
let mode = 'explore';
const state = {};

init().catch((e) => {
  $('loading').textContent = '课件打不开：' + e.message;
});

async function init() {
  if (!/^[a-z0-9]+$/.test(id)) throw new Error('缺少课件编号');
  const res = await fetch(`lessons/${id}/lesson.json`);
  if (!res.ok) throw new Error('没有找到这份课件');
  lesson = await res.json();
  if (lesson.status !== 'ready') throw new Error('课件还没有生成完成');

  document.title = lesson.title;
  $('title').textContent = lesson.title;
  $('popLink').href = `pop.html?id=${id}`; // 同一份图层数据的三维纸艺版
  $('intro').textContent = lesson.intro || '';
  stage.style.aspectRatio = `${lesson.width} / ${lesson.height}`;

  const base = new Image();
  base.className = 'base';
  base.src = `lessons/${id}/${lesson.base}`;
  base.alt = '';
  stage.prepend(base);

  await Promise.all(lesson.layers.map(addLayer));
  objects = lesson.layers.filter((l) => l.isObject);

  // 老课件可能没有分类数据，没有就不显示这个玩法
  const canSort = !!lesson.sort && objects.every((o) => lesson.sort.categories.includes(o.category));
  $('modes').querySelector('[data-mode="sort"]').hidden = !canSort;

  stage.addEventListener('click', onStageClick);
  stage.addEventListener('pointerdown', sortPointerDown);
  $('modes').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-mode]');
    if (btn) setMode(btn.dataset.mode);
  });
  $('loading').hidden = true;
  $('app').hidden = false;
  setMode('explore');
}

function addLayer(layer) {
  return new Promise((resolve) => {
    const [l, t, r, b] = layer.box;
    const img = new Image();
    img.className = 'layer';
    img.alt = '';
    img.style.left = l / 10 + '%';
    img.style.top = t / 10 + '%';
    img.style.width = (r - l) / 10 + '%';
    img.style.height = (b - t) / 10 + '%';
    img.onload = () => {
      layer.alpha = alphaMap(img);
      resolve();
    };
    img.onerror = resolve;
    img.src = `lessons/${id}/${layer.file}`;
    layer.el = img;
    stage.append(img);
  });
}

// 缩小后的透明度图，用来判断点到的是不是图层的不透明部分。
function alphaMap(img) {
  try {
    const w = 96;
    const h = Math.max(1, Math.round((w * img.naturalHeight) / img.naturalWidth));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    return { w, h, data: ctx.getImageData(0, 0, w, h).data };
  } catch {
    return null;
  }
}

// 把页面坐标换成底图上的 0–1000 归一化坐标。
function toStage(clientX, clientY) {
  const rect = stage.getBoundingClientRect();
  return { x: ((clientX - rect.left) / rect.width) * 1000, y: ((clientY - rect.top) / rect.height) * 1000 };
}

function hitTest(x, y) {
  let boxHit = null;
  for (const layer of [...objects].sort((a, b) => b.id - a.id)) {
    const [l, t, r, b] = layer.box;
    if (x < l || x > r || y < t || y > b) continue;
    if (layer.el.classList.contains('hidden')) continue;
    if (!layer.alpha) return layer;
    const { w, h, data } = layer.alpha;
    const px = Math.min(w - 1, Math.floor(((x - l) / (r - l)) * w));
    const py = Math.min(h - 1, Math.floor(((y - t) / (b - t)) * h));
    if (data[(py * w + px) * 4 + 3] > 40) return layer;
    boxHit ||= layer; // 点在透明边缘时，退而取最上层的包围框，手指点小物体更容易命中
  }
  return boxHit;
}

function flash(layer, cls) {
  layer.el.classList.remove(cls);
  void layer.el.offsetWidth;
  layer.el.classList.add(cls);
  setTimeout(() => layer.el.classList.remove(cls), 450);
}

// 每种玩法分成 reset（清空进度）和 show（按当前进度画出来）两步。
// 切换玩法只调用 show，所以玩到一半去别的玩法看看，再回来进度还在；只有“再玩一次”才会 reset。
const started = new Set();
const GAMES = {
  explore: { reset: resetExplore, show: showExplore },
  find: { reset: resetFind, show: showFind },
  sort: { reset: resetSort, show: showSort },
  puzzle: { reset: resetPuzzle, show: showPuzzle },
};

function setMode(next, restart = false) {
  mode = next;
  for (const btn of $('modes').querySelectorAll('button')) btn.setAttribute('aria-pressed', btn.dataset.mode === mode);
  for (const l of lesson.layers) {
    l.el.className = 'layer';
    l.el.style.opacity = '';
  }
  stage.style.cursor = { puzzle: 'default', sort: 'grab' }[mode] || 'pointer';
  stage.style.touchAction = mode === 'sort' ? 'none' : ''; // 分类时要在画面上拖拽，不能让页面跟着滚动
  const game = GAMES[mode];
  if (restart || !started.has(mode)) game.reset();
  started.add(mode);
  game.show();
}

function onStageClick(e) {
  const { x, y } = toStage(e.clientX, e.clientY);
  const layer = hitTest(x, y);
  if (mode === 'explore') exploreClick(layer);
  if (mode === 'find') findClick(layer);
}

/* ---------- 探索 ---------- */
function resetExplore() {
  state.seen = new Set();
  state.current = null;
}

function showExplore() {
  state.current?.el.classList.add('active');
  renderExplore();
}

function exploreClick(layer) {
  if (!layer) return;
  for (const l of objects) l.el.classList.remove('active');
  layer.el.classList.add('active');
  state.seen.add(layer.id);
  state.current = layer;
  renderExplore();
}

function renderExplore() {
  const cur = state.current;
  const done = state.seen.size;
  const all = done === objects.length;
  side.innerHTML = `
    <section class="panel card">
      ${
        cur
          ? `<p class="label">你发现了</p><h3>${esc(cur.name)}</h3><p>${esc(cur.fact)}</p>`
          : `<p class="label">探索</p><p class="big">点一点画面里的东西，看看它们是什么。</p>`
      }
    </section>
    <section class="panel card">
      <p class="label">已发现 ${done} / ${objects.length}${all ? '，全部找到啦！' : ''}</p>
      <div class="progress"><i style="width:${(done / objects.length) * 100}%"></i></div>
      <div class="chips">${objects
        .map((o) => `<span class="chip ${state.seen.has(o.id) ? 'on' : ''}">${state.seen.has(o.id) ? esc(o.name) : '？'}</span>`)
        .join('')}</div>
      ${all ? '<button class="btn primary" data-go="find">去玩「找一找」</button>' : ''}
    </section>`;
  side.querySelector('[data-go]')?.addEventListener('click', () => setMode('find'));
}

/* ---------- 找一找 ---------- */
function resetFind() {
  state.queue = shuffle(objects);
  state.index = 0;
  state.score = 0;
  state.misses = 0;
  state.solved = false;
  state.found = new Set(); // 已经找到的图层
  state.findFeedback = null;
}

function showFind() {
  for (const l of objects) if (state.found.has(l.id)) l.el.classList.add('found');
  renderFind();
}

function findClick(layer) {
  const target = state.queue[state.index];
  if (!target || state.solved) return;
  // 画面里可能有两个同名的对象（比如两只蜻蜓），点到任何一个都算对
  if (layer && layer.name === target.name) {
    state.solved = true;
    if (state.misses === 0) state.score++;
    state.found.add(layer.id);
    layer.el.classList.add('found');
    flash(layer, 'pop');
    state.findFeedback = { cls: 'good', text: `答对了！这是${target.name}。` };
    renderFind();
  } else {
    state.misses++;
    if (layer) flash(layer, 'wrong');
    state.findFeedback = { cls: 'bad', text: layer ? `这是${layer.name}，再找找看。` : '这里没有，再找找看。' };
    renderFind();
  }
}

function renderFind() {
  const feedback = state.findFeedback;
  const total = state.queue.length;
  const target = state.queue[state.index];
  if (!target) {
    side.innerHTML = `
      <section class="panel card">
        <p class="label">找一找 · 完成</p>
        <p class="big">一次就找对了 ${state.score} / ${total} 个。</p>
        <button class="btn primary" data-act="again">再玩一次</button>
      </section>`;
    side.querySelector('[data-act]').addEventListener('click', () => setMode('find', true));
    return;
  }
  const clue = target.clue || target.fact || `找出：${target.name}`;
  side.innerHTML = `
    <section class="panel card">
      <p class="label">第 ${state.index + 1} / ${total} 题 · 根据线索在画面里找到它</p>
      <p class="big">${esc(clue)}</p>
      ${!state.solved && state.misses >= 2 ? `<p class="hint">提示：它叫「${esc(target.name)}」</p>` : ''}
      <p class="feedback ${feedback?.cls || ''}" role="status">${esc(feedback?.text || '')}</p>
      ${state.solved ? `<p>${esc(target.fact)}</p><button class="btn primary" data-act="next">${state.index + 1 < total ? '下一题' : '看成绩'}</button>` : ''}
    </section>
    <section class="panel card">
      <p class="label">一次找对 ${state.score} 个</p>
      <div class="progress"><i style="width:${((state.index + (state.solved ? 1 : 0)) / total) * 100}%"></i></div>
    </section>`;
  side.querySelector('[data-act="next"]')?.addEventListener('click', () => {
    state.index++;
    state.misses = 0;
    state.solved = false;
    state.findFeedback = null;
    renderFind();
  });
}

/* ---------- 拼一拼 ---------- */
function resetPuzzle() {
  state.placed = new Set();
  state.trayOrder = shuffle(objects);
  state.puzzleMsg = '它们都从画面里跑出来了！把每一个拖回原来的位置。';
}

function showPuzzle() {
  const done = state.placed.size === objects.length;
  for (const l of objects) if (!state.placed.has(l.id)) l.el.classList.add('hidden');
  side.innerHTML = `
    <section class="panel card">
      <p class="label">拼一拼</p>
      <p class="big" id="puzzleMsg">${esc(state.puzzleMsg)}</p>
      <div class="progress"><i id="puzzleBar" style="width:${(state.placed.size / objects.length) * 100}%"></i></div>
      <div class="tray" id="tray">${state.trayOrder
        .map((o) => `<div class="piece ${state.placed.has(o.id) ? 'done' : ''}" data-id="${o.id}" title="${esc(o.name)}"><img src="lessons/${id}/${o.file}" alt="${esc(o.name)}"></div>`)
        .join('')}</div>
      <button class="btn" data-act="again" ${done ? '' : 'hidden'}>再玩一次</button>
    </section>`;
  $('tray').addEventListener('pointerdown', startDrag);
  side.querySelector('[data-act]').addEventListener('click', () => setMode('puzzle', true));
}

function startDrag(e) {
  const piece = e.target.closest('.piece');
  if (!piece) return;
  const layer = objects.find((o) => o.id === Number(piece.dataset.id));
  dragLayer(e, layer, piece, (x, y) => dropPiece(layer, piece, x, y));
}

// 拖着一个图层的“影子”跟随指针移动，松手时把落点交给 onDrop。source 是拖动期间要变淡的元素。
function dragLayer(e, layer, source, onDrop) {
  e.preventDefault();
  const rect = stage.getBoundingClientRect();
  const [l, t, r, b] = layer.box;
  const w = ((r - l) / 1000) * rect.width;
  const h = ((b - t) / 1000) * rect.height;

  const ghost = new Image();
  ghost.src = layer.el.src;
  ghost.className = 'ghost';
  ghost.style.width = w + 'px';
  ghost.style.height = h + 'px';
  document.body.append(ghost);
  source.style.opacity = '0.3';

  const move = (ev) => {
    ghost.style.left = ev.clientX - w / 2 + 'px';
    ghost.style.top = ev.clientY - h / 2 + 'px';
  };
  const end = (ev) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    ghost.remove();
    source.style.opacity = '';
    if (ev.type === 'pointerup') onDrop(ev.clientX, ev.clientY);
  };
  move(e);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

function dropPiece(layer, piece, clientX, clientY) {
  const { x, y } = toStage(clientX, clientY);
  const [l, t, r, b] = layer.box;
  // 距离按画面宽度折算，避免横竖方向容差不一致
  const dx = x - (l + r) / 2;
  const dy = ((y - (t + b) / 2) * lesson.height) / lesson.width;
  const tolerance = Math.max(60, (r - l) * 0.45);
  const say = (text) => {
    state.puzzleMsg = text;
    $('puzzleMsg').textContent = text;
  };
  if (Math.hypot(dx, dy) > tolerance) {
    say(x < 0 || x > 1000 || y < 0 || y > 1000 ? '把它拖到画面里原来的位置。' : `${layer.name}不在这儿，再想想它原来在哪里。`);
    return;
  }
  state.placed.add(layer.id);
  piece.classList.add('done');
  layer.el.classList.remove('hidden');
  flash(layer, 'pop');
  $('puzzleBar').style.width = (state.placed.size / objects.length) * 100 + '%';
  if (state.placed.size === objects.length) {
    say('全部拼好了，画面恢复原样啦！');
    side.querySelector('[data-act]').hidden = false;
  } else {
    say(`${layer.name}回家了！还剩 ${objects.length - state.placed.size} 个。`);
  }
}

/* ---------- 分一分 ---------- */
function resetSort() {
  state.sorted = new Set();
  state.sortScore = 0;
  state.sortMissed = new Set(); // 放错过的对象，不计入“一次分对”
  state.sortMsg = { cls: '', text: '' };
}

function showSort() {
  const { question, categories } = lesson.sort;
  const sorted = objects.filter((o) => state.sorted.has(o.id));
  for (const l of sorted) l.el.classList.add('hidden');
  const thumb = (o) => `<img src="${o.el.src}" alt="${esc(o.name)}" title="${esc(o.name)}">`;
  side.innerHTML = `
    <section class="panel card">
      <p class="label">分一分 · 把画面里的东西拖进对应的篮子</p>
      <p class="big">${esc(question)}</p>
      <p class="feedback ${state.sortMsg.cls}" id="sortMsg" role="status">${esc(state.sortMsg.text)}</p>
      <div class="progress"><i id="sortBar" style="width:${(sorted.length / objects.length) * 100}%"></i></div>
      <button class="btn primary" data-act="again" ${sorted.length === objects.length ? '' : 'hidden'}>再玩一次</button>
    </section>
    ${categories
      .map(
        (c) => `<section class="panel bin" data-cat="${esc(c)}">
          <h3>${esc(c)}</h3>
          <div class="bin-items">${sorted.filter((o) => o.category === c).map(thumb).join('')}</div>
        </section>`,
      )
      .join('')}`;
  side.querySelector('[data-act]').addEventListener('click', () => setMode('sort', true));
}

function sortPointerDown(e) {
  if (mode !== 'sort') return;
  const { x, y } = toStage(e.clientX, e.clientY);
  const layer = hitTest(x, y);
  if (layer) dragLayer(e, layer, layer.el, (cx, cy) => dropInBin(layer, cx, cy));
}

function dropInBin(layer, clientX, clientY) {
  const bin = [...side.querySelectorAll('.bin')].find((el) => {
    const r = el.getBoundingClientRect();
    return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
  });
  if (!bin) return; // 没放进任何篮子，物体留在原处
  const say = (cls, text) => {
    state.sortMsg = { cls, text };
    const msg = $('sortMsg');
    msg.className = 'feedback ' + cls;
    msg.textContent = text;
  };
  if (bin.dataset.cat !== layer.category) {
    state.sortMissed.add(layer.id);
    flash(layer, 'wrong');
    bin.classList.remove('nope');
    void bin.offsetWidth;
    bin.classList.add('nope');
    say('bad', `${layer.name}不属于「${bin.dataset.cat}」，再想一想。`);
    return;
  }
  state.sorted.add(layer.id);
  if (!state.sortMissed.has(layer.id)) state.sortScore++;
  layer.el.classList.add('hidden');
  const thumb = new Image();
  thumb.src = layer.el.src;
  thumb.alt = layer.name;
  thumb.title = layer.name;
  bin.querySelector('.bin-items').append(thumb);
  $('sortBar').style.width = (state.sorted.size / objects.length) * 100 + '%';
  if (state.sorted.size === objects.length) {
    say('good', `全部分好了！一次就分对了 ${state.sortScore} / ${objects.length} 个。`);
    side.querySelector('[data-act]').hidden = false;
  } else {
    say('good', `对了！${layer.reason || `${layer.name}属于「${layer.category}」`}`);
  }
}
