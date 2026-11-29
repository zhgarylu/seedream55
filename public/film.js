// 纸火车旅行：一列纸火车沿铁轨开过，世界在它前方一波一波从纸面上立起来；
// 一路从白天开到夜晚，最后镜头拉远看整个世界。
// 课件对象的纸片是 Seedream 5.5 图层拆分的结果，火车是 Seedream 5.5 直接生成的透明背景图（assets/train.webp）。
// 纸张、折痕、光影、声音，以及铺满沿线的树、灌木、花丛，来自 papercraft 的库和它的示例画法。
//
// 布局按 papercraft 的要求来：“密、块大、可读”，是一个摆满的模型世界，而不是空地上的几个道具。
// 课件对象分三排紧挨着铁轨成簇，四周用一百多棵程序化画出的植被填满，地面印成一块块拼布。
import { imageCard } from 'papercraft/lib/paperkit-3d.js';
import * as EX from 'papercraft/examples/countryside.js';
import { createHarness } from './papercraft/harness.js';
import { $, loadLesson, loadImage, groundColour, pieceHeights, orbit, capPixelRatio, FAST } from './paper-common.js';

const id = new URLSearchParams(location.search).get('id') || '';

const SPACING = 4.3;             // 相邻两个课件对象沿铁轨的间距：纸片宽 5–9，分三排后正好一簇挨一簇
const SECONDS_PER_PIECE = 1.15;  // 火车开过一个对象的时间
const LEAD = 15;                 // 纸片在车头前方多远时开始立起
const TRAIN_HEIGHT = 6.2;
const FILLERS = 150;             // 植被数量的上限
// 铁轨从左到右横穿纸面，带一点起伏；trackZ(x) 是铁轨在 x 处的前后位置
const trackZ = (x) => Math.sin(x * 0.06) * 3.6 + Math.sin(x * 0.023 + 1) * 2.2;

const smooth = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

main().catch((e) => {
  console.error(e);
  $('loading').textContent = '打不开：' + e.message;
});

async function main() {
  const [{ lesson, base }, trainImg] = await Promise.all([loadLesson(id), loadImage('assets/train.webp')]);
  const ground = groundColour(base);
  const layers = lesson.layers.filter((l) => l.isObject).sort((a, b) => a.box[0] + a.box[2] - (b.box[0] + b.box[2]));

  // 世界的长度跟着对象数量走：对象越多铁轨越长，但密度不变
  const half = Math.max(26, (layers.length * SPACING) / 2);
  const LINE = { x0: -half, x1: half, from: -half - 34, to: half + 40 };
  const overview = { yaw: 0, pitch: 42, dist: clamp(half * 2.6, 96, 170), tx: 0, ty: 3, tz: -3 };

  capPixelRatio();
  const H = createHarness({
    ground,
    bounds: { x0: LINE.from - 40, x1: LINE.to + 40, z0: -64, z1: 52 },
    view: { pitch: overview.pitch, dist: overview.dist, target: [0, 3, -3] },
    autoOpen: false,
    roam: true,
    ...FAST,
  });
  const P2 = H.P2;
  const rnd = P2.rng(11);
  const between = (a, b) => a + rnd() * (b - a);

  // 纸面：水彩底色上印一块块深浅不同的拼布，再印上铁轨（路基、枕木、两条钢轨）
  H.printGround(({ g, ppu, X, Z, washes }) => {
    washes([P2.shade(ground, 0.12), P2.shade(ground, -0.1), P2.shade(ground, 0.04)]);
    const cell = 7.5;
    for (let x = LINE.from - 36; x < LINE.to + 36; x += cell) {
      for (let z = -58; z < 46; z += cell) {
        const jx = between(-0.6, 0.6), jz = between(-0.6, 0.6), w = cell - between(0.5, 1.1), d = cell - between(0.5, 1.1);
        g.fillStyle = P2.rgba(P2.shade(ground, between(-0.16, 0.2)), 0.55);
        g.beginPath();
        g.roundRect(X(x + jx), Z(z + jz), w * ppu, d * ppu, 0.5 * ppu);
        g.fill();
      }
    }
    const path = (dz) => {
      g.beginPath();
      for (let x = LINE.from - 30; x <= LINE.to + 30; x += 0.5) g.lineTo(X(x), Z(trackZ(x) + dz));
    };
    g.lineCap = 'round';
    g.strokeStyle = P2.shade(ground, -0.34); g.lineWidth = 3.4 * ppu; path(0); g.stroke();
    g.strokeStyle = '#5a4030'; g.lineWidth = 0.42 * ppu;
    for (let x = LINE.from - 30; x <= LINE.to + 30; x += 1.25) {
      const z = trackZ(x);
      g.beginPath(); g.moveTo(X(x), Z(z - 1.15)); g.lineTo(X(x), Z(z + 1.15)); g.stroke();
    }
    g.strokeStyle = '#2e2620'; g.lineWidth = 0.16 * ppu;
    path(-0.7); g.stroke();
    path(0.7); g.stroke();
  });

  /* ---------- 课件对象：分三排紧挨铁轨 ---------- */
  // 最矮的三分之一站在铁轨前面（不挡火车），其余的在后面分近、远两排，最高的（塔、楼）在最远一排
  const heights = pieceHeights(layers, { median: 8, min: 4.6, max: 16 });
  const rank = [...heights].sort((a, b) => a - b);
  const low = rank[Math.floor(rank.length / 3)], high = rank[Math.floor((rank.length * 2) / 3)];
  const lanes = { front: { last: -1e9 }, near: { last: -1e9 }, far: { last: -1e9 } };
  const all = [];       // 沿线所有会立起来的纸件：{ handle, x, up }
  const keepOut = [];   // 已经被占的位置，植被要避开
  const pieces = layers.map((layer, i) => {
    const x = lerp(LINE.x0, LINE.x1, layers.length > 1 ? i / (layers.length - 1) : 0.5);
    const aspect = layer.img.naturalWidth / layer.img.naturalHeight;
    const prefer = heights[i] <= low ? ['front', 'near', 'far'] : heights[i] >= high ? ['far', 'near', 'front'] : ['near', 'far', 'front'];
    // 同一排里别挤在一起：按偏好找一排有空位的。高的绝不去前排（会被压矮，广州塔就不像塔了），实在没空位就去后两排里更空的那排
    const roomy = (k) => x - lanes[k].last > Math.min(heights[i], 9) * aspect * 0.5 + 1.2;
    const allowed = heights[i] >= high ? ['far', 'near'] : prefer;
    const lane = allowed.find(roomy) || [...allowed].sort((p, q) => lanes[p].last - lanes[q].last)[0];
    const height = lane === 'front' ? Math.min(heights[i], 5.4) : heights[i]; // 前排压矮，免得挡住火车
    const width = height * aspect;
    lanes[lane].last = x + width / 2;
    const z = trackZ(x) + { front: between(7.2, 8.6), near: -(4.4 + height * 0.14), far: -(10.5 + height * 0.14) }[lane];
    const handle = H.popup(null, null, { node: imageCard(layer.img, { height, paper: H.paper }), height, x, z, sway: 0.14 });
    keepOut.push([x, z, width / 2 + 0.8]);
    // 黄昏和夜晚时对象脚下的暖光。每盏灯都是一个实时光源，对象多的课件不必每个都点一盏：
    // 最多 10 盏，沿线均匀分布，灯少时每盏照得远一些。
    const every = Math.ceil(layers.length / 10);
    if (i % every === 0) H.lamp(x, 3.4, z + 1.6, every > 1 ? 1.5 : 1, every > 1 ? 18 : 13);
    const piece = { layer, handle, x, up: false };
    all.push(piece);
    return piece;
  });

  /* ---------- 植被：把沿线铺满 ---------- */
  // 颜色从纸面底色推出来，所以池塘、农场、城市各有各的色调。每种先“印”几个样子，再盖到很多张纸卡上。
  const leaf = [P2.mix(ground, '#4f9a3f', 0.6), P2.mix(ground, '#8fbf4a', 0.6), P2.mix(ground, '#2f7d5a', 0.65)];
  const C = { trunk: '#6b4630', ink: '#2a2018', pine: P2.mix(ground, '#1f5f4a', 0.75) };
  const mound = (w, h, lobes, depth) => P2.shape.mound(rnd, { w, h, lobes, depth });
  const KINDS = {
    tree: (k) => { const h = between(7.5, 10); return [P2.roughen(EX.shape.tree(rnd, { w: h * between(0.76, 0.86), h, lobes: 7 + (k % 3), canopy: 0.76, trunk: 0.26 }), rnd), EX.paintTree({ leaf: leaf[k % 3], trunk: C.trunk, ink: C.ink }, { trunkTop: 0.24 }), true]; },
    pine: () => { const h = between(8, 10.5); return [P2.roughen(EX.shape.pine(rnd, { w: h * 0.6, h }), rnd), EX.paintPine({ leaf: C.pine, trunk: C.trunk, ink: C.ink }), true]; },
    shrub: (k) => { const w = between(4, 5.2); return [P2.roughen(mound(w, w * 0.62, 9, 0.12), rnd), EX.paintBush({ leaf: leaf[(k + 1) % 3] }, { bands: 2 }), false]; },
    flowers: () => [P2.roughen(mound(6, 2.1, 11, 0.25), rnd), EX.paintBush({ leaf: leaf[0] }, { bands: 0, flowers: true, motifs: false }), false],
    tuft: () => [P2.roughen(mound(3.4, 2.2, 7, 0.4), rnd), EX.paintBush({ leaf: leaf[1] }, { bands: 2, flowers: false, motifs: false }), false],
  };
  const stamps = {};
  for (const [kind, make] of Object.entries(KINDS)) {
    stamps[kind] = [0, 1, 2].map((k) => {
      const [pts, paint, cross] = make(k);
      return { pts, cross, materials: H.printed(pts, paint, { res: 0.7, cross }) };
    });
  }
  // 离铁轨近的地方放矮的（花丛、草丛、灌木），不挡火车和课件对象；远一些放树，一排排当作这个世界的天际线
  let placed = 0;
  for (let tries = 0; tries < FILLERS * 12 && placed < FILLERS; tries++) {
    const x = between(LINE.from + 6, LINE.to - 6);
    const back = rnd() < 0.62;
    const d = 3.3 + Math.pow(rnd(), 1.5) * (back ? 30 : 15);     // 越靠近铁轨越密
    const z = trackZ(x) + (back ? -d : d);
    const kind = d < 6 ? ['tuft', 'flowers', 'tuft', 'shrub'][Math.floor(rnd() * 4)]
      : d < 12 ? ['shrub', 'flowers', back ? 'tree' : 'shrub', 'tuft'][Math.floor(rnd() * 4)]
        : back ? ['tree', 'tree', 'pine', 'shrub'][Math.floor(rnd() * 4)] : ['shrub', 'flowers', 'tuft'][Math.floor(rnd() * 3)]; // 铁轨前面不放树，镜头前不能有高的东西
    const r = { tree: 2.6, pine: 2.2, shrub: 2.1, flowers: 2.5, tuft: 1.5 }[kind];
    if (keepOut.some(([kx, kz, kr]) => Math.hypot(x - kx, z - kz) < kr + r)) continue;
    const stamp = stamps[kind][Math.floor(rnd() * 3)];
    const handle = H.popup(stamp.pts, null, { materials: stamp.materials, cross: stamp.cross, x, z, scale: between(0.8, 1.15), sway: 0.35 });
    keepOut.push([x, z, r]);
    all.push({ handle, x: x + between(-3, 3), up: false }); // 立起的时机错开一点，像一波浪而不是一堵墙
    placed++;
  }

  /* ---------- 火车 ---------- */
  const train = H.popup(null, null, {
    node: imageCard(trainImg, { height: TRAIN_HEIGHT, paper: H.paper, maxPx: 2048 }),
    height: TRAIN_HEIGHT, x: LINE.from, z: trackZ(LINE.from), yaw: 0, order: 0,
  });
  const trainLength = TRAIN_HEIGHT * (trainImg.naturalWidth / trainImg.naturalHeight);

  const cam = orbit(H, { ...overview, target: [overview.tx, overview.ty, overview.tz], limits: { dist: [30, overview.dist * 1.15], yaw: [-40, 40] } });

  H.start();
  $('loading').hidden = true;
  $('panel').hidden = false;
  document.title = lesson.title + ' · 纸火车旅行';
  $('title').textContent = lesson.title;
  $('game').href = `pop.html?id=${id}`;

  /* ---------- 时间线 ---------- */
  const T = { intro: 2.4, ride: clamp(pieces.length * SECONDS_PER_PIECE, 13, 32), outro: 6 };
  const startX = LINE.x0 - 14, endX = LINE.x1 + 14;
  let t0 = null;        // 这一遍开始时 harness 的时钟
  let finished = false;
  let outroShown = false;

  function caption(name, fact = '') {
    $('caption').classList.toggle('off', !name);
    $('capName').textContent = name || '';
    $('capFact').textContent = fact;
  }

  function play() {
    t0 = null;
    finished = false;
    outroShown = false;
    cam.locked = true;
    cam.rate = 3; // 动画里镜头跟得松一些，像摇臂
    for (const p of all) { p.up = false; H.fold(p.handle, false); }
    H.fold(train, true);
    H.mixMood('day');
    Object.assign(cam.want, overview);
    caption(lesson.title);
  }

  H.onStep((time) => {
    if (t0 === null) t0 = time;
    const t = time - t0;

    // 火车：开场停在画面外，行驶阶段匀速（两头缓起缓停），结尾继续开出画面
    const ride = smooth((t - T.intro) / T.ride);
    const leaving = Math.max(0, t - T.intro - T.ride);
    const head = lerp(startX, endX, ride) + leaving * 9;   // 车头的位置
    const mid = head - trainLength / 2;
    train.group.position.x = mid;
    train.group.position.z = trackZ(mid);
    train.group.rotation.y = -Math.atan((trackZ(mid + 1) - trackZ(mid - 1)) / 2);  // 顺着铁轨的走向
    train.group.position.y = 0.05 + Math.abs(Math.sin(time * 11)) * 0.05;         // 轻微的颠簸

    if (finished) return;

    // 世界在车头前方立起；字幕报出刚立起的课件对象
    if (t > T.intro * 0.5) {
      for (const p of all) {
        if (p.up || head + LEAD < p.x) continue;
        p.up = true;
        H.fold(p.handle, true);
        if (p.layer) caption(p.layer.name);
      }
    }

    // 光线：前 40% 白天，之后渐渐到黄昏，最后进入夜晚
    if (ride < 0.4) H.mixMood('day');
    else if (ride < 0.72) H.mixMood('day', 'dusk', smooth((ride - 0.4) / 0.32));
    else H.mixMood('dusk', 'night', smooth((ride - 0.72) / 0.24));

    if (t < T.intro) {
      // 开场：俯瞰整张纸面，快速推近到火车出发的地方
      const k = smooth(t / T.intro);
      Object.assign(cam.want, {
        yaw: lerp(0, -18, k), pitch: lerp(overview.pitch, 30, k), dist: lerp(overview.dist, 50, k),
        tx: lerp(0, startX + 6, k), ty: 3.4, tz: trackZ(startX),
      });
    } else if (t < T.intro + T.ride) {
      // 行驶：镜头贴着车头走，看向它前方一点；视角从左前方慢慢摆到右前方，中段再压低拉近
      const look = head + 2;
      Object.assign(cam.want, {
        yaw: lerp(-18, 16, ride), pitch: 30 - Math.sin(ride * Math.PI) * 4,
        dist: 50 - Math.sin(ride * Math.PI) * 10, tx: look, ty: 3.6, tz: trackZ(look) - 1,
      });
    } else if (t < T.intro + T.ride + T.outro) {
      // 结尾：拉远升高，看整个世界的夜景
      if (!outroShown) { outroShown = true; caption(`旅程结束 · 一路经过了 ${pieces.length} 处`); }
      cam.rate = 1.4;
      Object.assign(cam.want, overview);
    } else {
      finished = true;
      cam.locked = false; // 播完后可以自己拖动看
      cam.rate = 9;
      caption('拖动可以转动视角，滚轮或双指可以拉近');
    }
  });

  $('replay').addEventListener('click', play);
  window.__film = { H, pieces, all, train, cam, T, play };
  play();
}
