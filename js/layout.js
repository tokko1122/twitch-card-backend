// 画面の配置とスワイプ。
// iframeは一度も作り直さず、位置と倍率(transform)だけを変えるので、切り替えても再読み込みは起きない。
import { store, save } from './store.js?v=4';

const app = document.getElementById('app');
const stage = document.getElementById('stage');
const chats = document.getElementById('chats');
const slotEls = [...document.querySelectorAll('.slot')];
const panels = [...document.querySelectorAll('.panel')];

export const view = { cur: store.cur === 1 ? 1 : 0, land: false };
let p = view.cur;          // 0 = 1画面がメイン, 1 = 2画面がメイン。途中の値はスワイプ中
let geo = null;
let raf = 0;
let filled = () => false;  // その画面に配信が入っているか
let onSwitch = () => {};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

function measure() {
  const W = stage.clientWidth, H = stage.clientHeight;
  const fit = (x, y, w, h) => { // 16:9を枠に収めて中央に置く
    const ww = Math.min(w, h * 16 / 9), hh = ww * 9 / 16;
    return { x: x + (w - ww) / 2, y: y + (h - hh) / 2, w: ww, h: hh };
  };
  if (!view.land) {
    const main = fit(0, 0, W, Math.min(W * 9 / 16, H * 0.55));
    main.y = 0;
    const top = main.h;
    const pw = Math.min(W * 0.5, 300), ph = pw * 9 / 16;
    const free = Math.max(0, H - top - 44 - ph - 74);
    const y = top + 54 + free * store.pipY;
    return {
      W, H, main, free, chat: { x: 0, y: top, w: W, h: H - top },
      pip: [{ x: 10, y, w: pw, h: ph }, { x: W - pw - 10, y, w: pw, h: ph }],
    };
  }
  if (store.landView === 'dual') {
    const a = fit(0, 0, W / 2, H), b = fit(W / 2, 0, W / 2, H);
    return { W, H, dual: [a, b], main: a, free: 0, chat: null, pip: [a, b] };
  }
  if (store.landView === 'full') {
    const main = fit(0, 0, W, H), pw = W * 0.27, ph = pw * 9 / 16;
    const y = H - ph - 12;
    return { W, H, main, free: 0, chat: null, pip: [{ x: 12, y, w: pw, h: ph }, { x: W - pw - 12, y, w: pw, h: ph }] };
  }
  const cw = clamp(W - H * 16 / 9, Math.min(230, W * 0.4), W * 0.36);
  const main = fit(0, 0, W - cw, H);
  let pw = cw - 16, ph = pw * 9 / 16;
  if (ph > H * 0.42) { ph = H * 0.42; pw = ph * 16 / 9; }
  const pip = { x: W - cw + (cw - pw) / 2, y: H - ph - 8, w: pw, h: ph };
  const other = filled(1 - view.cur) || p % 1 !== 0;
  return { W, H, main, free: 0, chat: { x: W - cw, y: 0, w: cw, h: other ? H - ph - 16 : H }, pip: [pip, pip] };
}

function paint() {
  const g = geo;
  slotEls.forEach((el, i) => {
    const a = i === 0 ? 1 - p : p; // メインらしさ
    const to = g.dual ? g.dual[i] : g.main, from = g.pip[i], t = clamp(a, 0, 1);
    const x = lerp(from.x, to.x, t), y = lerp(from.y, to.y, t), s = lerp(from.w, to.w, t) / g.main.w;
    el.style.width = g.main.w + 'px';
    el.style.height = g.main.h + 'px';
    el.style.transform = `translate(${x}px,${y}px) scale(${s})`;
    el.style.zIndex = a >= 0.5 ? 1 : 2;
    el.classList.toggle('pip', !g.dual && a < 0.5);
    el.classList.toggle('dualActive', !!g.dual && a >= 0.5);
    // 横画面では、空の小窓に場所を取らせない
    el.style.visibility = view.land && !g.dual && a < 0.01 && !filled(i) ? 'hidden' : '';
  });
  chats.style.visibility = g.chat ? '' : 'hidden';
  if (g.chat) {
    Object.assign(chats.style, { left: g.chat.x + 'px', top: g.chat.y + 'px', width: g.chat.w + 'px', height: g.chat.h + 'px' });
    panels.forEach((el, i) => {
      el.style.transform = `translateX(${(i - p) * g.chat.w}px)`;
      el.inert = i !== view.cur;
    });
  }
}

export function relayout() {
  const vv = window.visualViewport;
  const w = innerWidth, h = vv ? vv.height * vv.scale : innerHeight;
  // キーボードで縦が縮んでも横画面とは見なさない
  if (!app.classList.contains('typing')) view.land = w > h;
  app.classList.toggle('land', view.land);
  app.classList.toggle('bar', view.land ? store.barLand : store.bar);
  app.style.height = h + 'px';
  app.style.top = (vv ? vv.offsetTop : 0) + 'px';
  geo = measure();
  paint();
}

export function go(i) {
  const from = p, changed = i !== view.cur;
  view.cur = i;
  if (changed) { store.cur = i; save(); onSwitch(i); }
  cancelAnimationFrame(raf);
  const done = () => { p = i; relayout(); };
  const dur = 260 * Math.min(1, Math.abs(i - from) + 0.25);
  if (from === i || matchMedia('(prefers-reduced-motion: reduce)').matches) return done();
  const t0 = performance.now();
  const step = now => {
    const t = clamp((now - t0) / dur, 0, 1);
    if (t >= 1) return done();
    p = lerp(from, i, 1 - Math.pow(1 - t, 3));
    paint();
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

// el上の横スワイプで画面切り替え。小窓の縦ドラッグは位置の移動
function gesture(el, { slot = -1, onTap } = {}) {
  let g = null;
  el.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button) return;
    g = { x: e.clientX, y: e.clientY, p0: view.cur, y0: store.pipY, axis: '', lx: e.clientX, lt: e.timeStamp, v: 0 };
    if (slot >= 0) try { el.setPointerCapture(e.pointerId); } catch {}
  });
  el.addEventListener('pointermove', e => {
    if (!g || !e.isPrimary) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.axis) {
      if (Math.hypot(dx, dy) < 9) return;
      g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      cancelAnimationFrame(raf);
      try { el.setPointerCapture(e.pointerId); } catch {}
    }
    if (g.axis === 'x') {
      if (e.timeStamp > g.lt) g.v = lerp(g.v, (e.clientX - g.lx) / (e.timeStamp - g.lt), 0.6);
      g.lx = e.clientX; g.lt = e.timeStamp;
      const raw = g.p0 - dx / (geo.W * 0.8);
      p = clamp(raw, 0, 1);
      paint();
    } else if (slot >= 0 && slot !== view.cur && geo.free) {
      store.pipY = clamp(g.y0 + dy / geo.free, 0, 1);
      geo = measure();
      paint();
    }
  });
  const end = e => {
    if (!g || !e.isPrimary) return;
    const s = g; g = null;
    if (!s.axis) { if (e.type === 'pointerup') onTap?.(e); return; }
    if (s.axis === 'y') { if (slot >= 0) save(); return; }
    // ドラッグ後に下のボタンが押されないようにする
    const kill = ev => { ev.stopPropagation(); ev.preventDefault(); };
    addEventListener('click', kill, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', kill, true), 50);
    if (e.type === 'pointercancel') return go(s.p0);
    const fast = Math.abs(s.v) > 0.35 && e.timeStamp - s.lt < 80;
    const moved = p - s.p0;
    let to = s.p0;
    if (fast) to = s.v < 0 ? 1 : 0;
    else if (Math.abs(moved) > 0.28) to = moved > 0 ? 1 : 0;
    go(to);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

export function initLayout(opts) {
  filled = opts.filled;
  onSwitch = opts.onSwitch;
  gesture(chats);
  slotEls.forEach((el, i) => gesture(el.querySelector('.shield'), { slot: i, onTap: () => opts.onTapSlot(i) }));
  new ResizeObserver(() => { geo = measure(); paint(); }).observe(stage);
  addEventListener('resize', relayout);
  visualViewport?.addEventListener('resize', relayout);
  visualViewport?.addEventListener('scroll', relayout);
  document.addEventListener('focusin', e => { if (e.target.matches?.('.send input')) { app.classList.add('typing'); relayout(); } });
  document.addEventListener('focusout', e => { if (e.target.matches?.('.send input')) setTimeout(() => {
    if (!document.activeElement?.matches?.('.send input')) { app.classList.remove('typing'); relayout(); }
  }, 150); });
  relayout();
}
