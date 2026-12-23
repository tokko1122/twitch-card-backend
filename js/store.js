// 端末内(localStorage)に保存する設定と登録チャンネル
const KEY = 'futamado';
const defaults = {
  channels: [],            // {key, platform:'tw'|'yt', id, name, icon}
  slots: [null, null],
  cur: 0,
  pipY: 0.3,
  bar: true, barLand: false,
  landView: 'chat',        // chat | dual | full
  sound: true,
  swipeVideo: true, pipMute: true,
  font: 15, poll: 10,
  cfg: {},
  hinted: false,
};
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
export const store = { ...defaults, ...saved };
export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {}
}
const file = window.FUTAMADO_CONFIG || {};
export const cfg = name => (store.cfg[name] || file[name] || '').trim();

let timer;
export function toast(text, ms = 3200) {
  const el = document.getElementById('toast');
  el.textContent = text;
  // シート(dialog)より手前に出す
  if (el.showPopover) { el.popover = 'manual'; try { el.hidePopover(); el.showPopover(); } catch {} }
  el.classList.add('show');
  clearTimeout(timer);
  timer = setTimeout(() => { el.classList.remove('show'); try { el.hidePopover?.(); } catch {} }, ms);
}
export function h(tag, props = {}, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter(k => k != null));
  return el;
}
