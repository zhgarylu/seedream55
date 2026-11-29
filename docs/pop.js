// 纸艺立体书：把“互动场景”课件里 Seedream 5.5 拆出来的透明图层，用 papercraft 立成一张张纸卡。
// 打开时所有纸片都平躺在纸面上；学生按线索点对一个，它就沿折痕立起来。
// 渲染（纸张、折痕、阴影、移轴镜头、纸的声音）全部来自 papercraft 的库，这里只负责把课件数据摆进去。
import * as THREE from 'three';
import { imageCard } from 'papercraft/lib/paperkit-3d.js';
import { createHarness } from './papercraft/harness.js';
import { $, loadLesson, groundColour, alphaMap, pieceHeights, orbit, capPixelRatio, FAST } from './paper-common.js';

const id = new URLSearchParams(location.search).get('id') || '';

// 场景图是一张“正面看”的画，这里把它摆成一个纸剧场：
// 去掉了对象的底图立在最后面当背景板，各个对象按它们在画面里的左右和上下位置，从远到近排在前面的纸面上。
const STAGE = { width: 58, far: -15, near: 17, backdropZ: -21, backdropHeight: 30 };
// 悬空的对象（飞鸟、太阳、风筝）不会落在地上：用一根纸杆把它们撑在半空。
// 新生成的课件里每个图层带有 inAir 标记；老课件没有，就按“底边高于这条线”来猜。
const HORIZON = 0.46;

main().catch((e) => {
  console.error(e);
  $('loading').textContent = '打不开：' + e.message;
});

async function main() {
  const { lesson, base } = await loadLesson(id);
  const ground = groundColour(base);

  capPixelRatio();
  const H = createHarness({
    ground,
    bounds: { x0: -70, x1: 70, z0: -55, z1: 40 },
    view: { pitch: 26, dist: 92, target: [0, 8, -5] },
    autoOpen: false, // 什么都不会自己立起来，点击也不会把整个世界折平：全由下面的玩法决定
    roam: true,
    ...FAST,
  });
  const P2 = H.P2;
  H.printGround(({ washes }) => washes([P2.shade(ground, 0.12), P2.shade(ground, -0.1), P2.shade(ground, 0.04)]));
  orbit(H, { pitch: 26, dist: 92, target: [0, 8, -5] });

  // 背景板：底图整张立在最后
  const backdrop = H.popup(null, null, {
    node: imageCard(base, { height: STAGE.backdropHeight, paper: H.paper, maxPx: 2048 }),
    height: STAGE.backdropHeight, x: 0, z: STAGE.backdropZ, yaw: 0, order: 0,
  });

  // 每个图层一张纸卡。左右位置照搬画面；画面里越靠下的越靠近观众。
  const heights = pieceHeights(lesson.layers);
  const stick = new THREE.MeshStandardMaterial({ color: P2.shade(ground, -0.35), roughness: 1 });
  const pieces = lesson.layers.map((layer, i) => {
    const [l, , r, b] = layer.box;
    const height = heights[i];
    const x = ((l + r) / 2000 - 0.5) * STAGE.width;
    const bottom = b / 1000;
    const lift = (layer.inAir ?? bottom < HORIZON) ? Math.max(0, HORIZON - bottom) * 26 + 3 : 0;
    // 地平线以下的部分铺满从远到近的整个纸面；悬空的对象排在最远一排
    const z = STAGE.far + ((Math.max(bottom, HORIZON) - HORIZON) / (1 - HORIZON)) * (STAGE.near - STAGE.far);

    let node = imageCard(layer.img, { height, paper: H.paper });
    if (lift) {
      // 悬空的对象：纸片抬高，下面接一根细纸杆，整体仍然沿地面上的折痕立起
      const card = node;
      card.position.y = lift;
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.22, lift + height * 0.35, 0.06), stick);
      pole.position.set(0, (lift + height * 0.35) / 2, -0.06);
      pole.castShadow = true;
      node = new THREE.Group();
      node.add(pole, card);
    }
    const handle = H.popup(null, null, { node, height: height + lift, x, z, sway: 0.12 });
    const piece = { layer, handle, up: false, alpha: alphaMap(layer.img) };
    handle.group.traverse((o) => { o.userData.piece = piece; });
    return piece;
  });
  const objects = pieces.filter((p) => p.layer.isObject);

  H.start();
  $('loading').hidden = true;
  $('panel').hidden = false;
  document.title = lesson.title + ' · 纸艺立体书';
  $('title').textContent = lesson.title;
  $('film').href = `film.html?id=${id}`;

  /* ---------- 玩法：按线索找，找对一个立起一个 ---------- */
  const state = { queue: [], index: 0, solved: false, misses: 0 };
  const raise = (piece, open = true, delay = 0) => { piece.up = open; H.fold(piece.handle, open, delay); };
  const target = () => state.queue[state.index];
  const say = (cls, text) => { $('feedback').className = 'feedback ' + cls; $('feedback').textContent = text; };

  function render() {
    const t = target();
    const done = objects.filter((p) => p.up).length;
    $('bar').style.width = (done / objects.length) * 100 + '%';
    $('next').hidden = !(t && state.solved);
    if (!t) {
      $('label').textContent = `全部立起来了 · ${objects.length} / ${objects.length}`;
      $('clue').textContent = '点任何一张纸片，可以再看看它的知识。试试切换到黄昏或夜晚。';
      return;
    }
    $('label').textContent = `第 ${state.index + 1} / ${state.queue.length} 个 · 根据线索，点纸面上对应的纸片`;
    $('clue').textContent = t.layer.clue || t.layer.fact || `找出：${t.layer.name}`;
  }

  function restart() {
    state.queue = [...objects].sort(() => Math.random() - 0.5);
    state.index = 0;
    state.solved = false;
    state.misses = 0;
    pieces.forEach((p, i) => raise(p, !p.layer.isObject, i * 0.03)); // 不参与玩法的图层一直立着
    H.fold(backdrop, true, 0.2);
    say('', '');
    render();
  }

  function pick(piece) {
    const t = target();
    if (!piece) return;
    if (piece.up || !t) return say('good', `${piece.layer.name}：${piece.layer.fact || ''}`);
    if (state.solved) return;
    // 画面里可能有两个同名的对象，点到任何一个都算对
    if (piece.layer.name === t.layer.name) {
      state.solved = true;
      raise(piece);
      say('good', `对了！${piece.layer.name}：${piece.layer.fact || ''}`);
    } else {
      state.misses++;
      say('bad', `这是${piece.layer.name}，再找找看。` + (state.misses >= 2 ? `提示：要找的是「${t.layer.name}」。` : ''));
    }
    render();
  }

  $('next').addEventListener('click', () => {
    state.index++;
    state.solved = false;
    state.misses = 0;
    say('', '');
    render();
  });
  $('all').addEventListener('click', () => {
    pieces.filter((p) => !p.up).forEach((p, i) => raise(p, true, i * 0.12));
    state.index = state.queue.length;
    state.solved = false;
    say('', '');
    render();
  });
  $('reset').addEventListener('click', restart);
  $('moods').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-mood]');
    if (!btn) return;
    for (const b of $('moods').querySelectorAll('button')) b.setAttribute('aria-pressed', b === btn);
    H.mixMood(btn.dataset.mood);
  });

  // 点击拾取：从镜头向点击处发一条射线，取最近的、且点在图案不透明处的那张纸片
  const ray = new THREE.Raycaster();
  const canvas = H.renderer.domElement;
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return; // 拖动是在转视角，不算点击
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), H.camera);
    for (const hit of ray.intersectObjects(pieces.map((p) => p.handle.group), true)) {
      const piece = hit.object.userData.piece;
      if (!piece) continue;
      if (hit.uv && hit.object.geometry?.type !== 'BoxGeometry') {
        const { w, h, data } = piece.alpha;
        const px = Math.min(w - 1, Math.floor(hit.uv.x * w)), py = Math.min(h - 1, Math.floor((1 - hit.uv.y) * h));
        if (data[(py * w + px) * 4 + 3] < 40) continue; // 点在纸片的透明处，继续看后面的
      }
      return pick(piece);
    }
  });

  // 给调试和自动化检查用
  window.__pop = { H, pieces, objects, state, pick, restart };
  restart();
}
