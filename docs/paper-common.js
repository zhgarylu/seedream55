// 纸艺页面（立体书、纸火车旅行）共用的部分：读课件和图片、取纸面底色、镜头控制。
import * as THREE from 'three';

export const $ = (id) => document.getElementById(id);

export async function loadImage(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

// 读一份“互动场景”课件，并把底图和每个图层的图片都加载好（layer.img）。
export async function loadLesson(id) {
  if (!/^[a-z0-9]+$/.test(id)) throw new Error('缺少课件编号');
  const res = await fetch(`lessons/${id}/lesson.json`);
  if (!res.ok) throw new Error('没有找到这份课件');
  const lesson = await res.json();
  if (lesson.status !== 'ready' || !lesson.layers?.length || lesson.type === 'label' || lesson.type === 'process') throw new Error('这份课件没有可以立起来的图层');
  const base = await loadImage(`lessons/${id}/${lesson.base}`);
  await Promise.all(lesson.layers.map(async (l) => { l.img = await loadImage(`lessons/${id}/${l.file}`); }));
  return { lesson, base };
}

// 取图片下半部分（画里的“地面”）的平均颜色，当作纸面的底色
export function groundColour(img) {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 18;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, 32, 18);
  const d = g.getImageData(0, 11, 32, 7).data;
  let r = 0, gr = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
  const n = d.length / 4;
  return '#' + [r, gr, b].map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('');
}

// 缩小后的透明度图：点击时用来判断点到的是不是纸片上有图案的地方
export function alphaMap(img) {
  const w = 96, h = Math.max(1, Math.round((96 * img.naturalHeight) / img.naturalWidth));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  return { w, h, data: g.getImageData(0, 0, w, h).data };
}

// 各张纸片在画里的大小差别可能很大。按中位数把它们整体放大或缩小到合适的高度，再限制单张的上下限。
export function pieceHeights(layers, { median = 7, min = 3.6, max = 13 } = {}) {
  const raw = layers.map((l) => (l.box[3] - l.box[1]) / 1000);
  const sorted = [...raw].sort((a, b) => a - b);
  const k = median / (sorted[Math.floor(sorted.length / 2)] || 0.2);
  return raw.map((h) => Math.min(max, Math.max(min, h * k)));
}

// 给 createHarness() 的省开销设置：阴影贴图从 4096 降到 2048。课堂上的电脑和平板显卡不强，画面差别很小。
export const FAST = { light: { mapSize: 2048 } };

const clamp = (v, [a, b]) => Math.min(b, Math.max(a, v));

/**
 * 限制渲染分辨率。papercraft 的框架按屏幕像素比（最高 2）渲染，高分屏上要画四倍的像素。
 * 在 M4 上实测每帧 GPU 耗时：2 倍约 1.7 毫秒，1 倍约 0.5 毫秒，都很宽裕；这里取 1.5 倍，给弱一些的设备留余量。
 * 画面本身带移轴虚化，差别很难看出来。必须在 createHarness() 之前调用。网址加 ?dpr=2 可以指定别的值。
 */
export function capPixelRatio(max = 1.5) {
  const asked = Number(new URLSearchParams(location.search).get('dpr'));
  const value = Math.min(window.devicePixelRatio || 1, asked > 0 ? asked : max);
  Object.defineProperty(window, 'devicePixelRatio', { get: () => value, configurable: true });
}

/**
 * 接管镜头。papercraft 自带的拖动只允许左右转 ±12 度、俯仰 40–55 度，换个角度就会卡住，所以这里自己做：
 * 单指或鼠标拖动转动视角，滚轮或双指缩放，所有变化都带缓动。
 * 返回的对象里，want 是镜头要去的位置（yaw、pitch 用度，dist 是距离，tx/ty/tz 是注视点），
 * 动画可以直接改 want 来移动镜头；locked 为 true 时忽略用户的拖动；rate 越大跟得越紧。
 */
export function orbit(H, { yaw = 0, pitch = 26, dist = 90, target = [0, 8, -5], limits = {} } = {}) {
  // 纸片是平的，转到侧面只剩一条边，所以左右只让转到 32 度
  const lim = { yaw: [-32, 32], pitch: [14, 58], dist: [dist * 0.5, dist * 1.3], ...limits };
  const want = { yaw, pitch, dist, tx: target[0], ty: target[1], tz: target[2] };
  const cur = { ...want };
  const ctl = { want, cur, lim, locked: false, rate: 9 };
  const canvas = H.renderer.domElement;
  const pointers = new Map();
  let pinch = 0;

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId); // 拖出画布也继续跟手
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (ctl.locked) return;
    if (pointers.size === 1) {
      want.yaw = clamp(want.yaw - dx * 0.16, lim.yaw);
      want.pitch = clamp(want.pitch + dy * 0.14, lim.pitch);
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) want.dist = clamp((want.dist * pinch) / d, lim.dist);
      pinch = d;
    }
  });
  const release = (e) => { pointers.delete(e.pointerId); pinch = 0; };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!ctl.locked) want.dist = clamp(want.dist * Math.exp(e.deltaY * 0.0005), lim.dist);
  }, { passive: false });

  H.setCameraController((time, dt, { camera, target: t, lights, fitShadow, shadowAt }) => {
    const k = dt > 0 ? 1 - Math.exp(-dt * ctl.rate) : 1; // dt 为 0 是初始化或重启：直接到位
    for (const key of Object.keys(want)) cur[key] += (want[key] - cur[key]) * k;
    t.set(cur.tx, cur.ty, cur.tz);
    const yawR = THREE.MathUtils.degToRad(cur.yaw), pitchR = THREE.MathUtils.degToRad(cur.pitch);
    camera.position.set(
      t.x + cur.dist * Math.sin(yawR) * Math.cos(pitchR),
      t.y + cur.dist * Math.sin(pitchR),
      t.z + cur.dist * Math.cos(yawR) * Math.cos(pitchR),
    );
    camera.lookAt(t);
    // 注视点走远了，就把阴影贴图挪过去
    if (t.distanceTo(shadowAt) > 2) { shadowAt.copy(t); fitShadow(lights, shadowAt); }
  });
  return ctl;
}
