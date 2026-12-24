import { store, save, cfg, toast, h } from './store.js?v=4';
import { login, logout, getToken, hadToken, onAuth, redirectUri } from './auth.js?v=4';
import * as api from './api.js?v=4';
import { createPlayer, log as playerLog, record } from './player.js?v=4';
import { ChatLog, TwitchChat, YouTubeChat } from './chat.js?v=4';
import { initLayout, relayout, go, view } from './layout.js?v=4';

const $ = id => document.getElementById(id);
const LABEL = { tw: 'Twitch', yt: 'YouTube' };
const live = new Map(); // key -> {live, title, viewers, videoId}
const known = { tw: false, yt: false }; // 配信状況を一度でも取得できたか

/* ================= 2つの画面 ================= */
const X = '<svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg>';
const R = '<svg viewBox="0 0 24 24"><path d="M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4"/></svg>';

export const screens = [0, 1].map(i => {
  const el = document.querySelector(`.slot[data-i="${i}"]`), panel = document.querySelector(`.panel[data-i="${i}"]`);
  const empty = h('div', { className: 'empty' }, h('b', { textContent: i + 1 }), h('span', { textContent: '下のチャンネルを押すと、ここで開きます' }));
  const host = h('div', { className: 'host' }), shield = h('div', { className: 'shield' });
  el.append(empty, host, shield);
  const dot = h('i', { className: 'dot' }), title = h('b'), sub = h('small');
  const reload = h('button', { type: 'button', className: 'ic', innerHTML: R, ariaLabel: 'この配信を読み込み直す', onclick: () => open(i, store.slots[i]) });
  const close = h('button', { type: 'button', className: 'ic', innerHTML: X, ariaLabel: 'この配信を閉じる', onclick: () => open(i, null) });
  const log = h('div', { className: 'log' });
  const input = h('input', { type: 'text', maxLength: 500, placeholder: 'コメントする', ariaLabel: 'コメント', autocomplete: 'off', enterKeyHint: 'send' });
  const sendBtn = h('button', { className: 'btn', textContent: '送信', onmousedown: e => e.preventDefault() }); // 押しても入力欄のフォーカスとキーボードを保つ
  const form = h('form', { className: 'send' }, input, sendBtn);
  const loginBtn = h('button', { type: 'button', className: 'btn', onclick: () => canLogin(store.slots[i].platform) ? login(store.slots[i].platform) : openKeySetup() });
  loginBtn.style.flex = '1';
  const loginRow = h('div', { className: 'send' }, loginBtn);
  panel.append(h('div', { className: 'phead' }, dot, h('div', { className: 'meta' }, title, sub), reload, close), log, form, loginRow);
  const s = { i, el, empty, host, shield, dot, title, sub, reload, close, form, loginRow, loginBtn, log: new ChatLog(log), player: null, chat: null, playing: false, gen: 0 };
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || sendBtn.disabled) return;
    sendBtn.disabled = true;
    try { await s.chat.send(text); input.value = ''; s.log.bottom(); }
    catch (err) { toast(err.message || '送信できませんでした'); }
    sendBtn.disabled = false;
  });
  return s;
});

function open(i, slot) {
  const s = screens[i], gen = ++s.gen;
  s.player?.destroy(); s.chat?.stop();
  s.player = s.chat = null;
  s.playing = s.heard = s.noAuto = s.run = false;
  if (slot) record(i + 1, '開く', slot.platform, slot.id || slot.videoId);
  s.host.replaceChildren();
  s.el.querySelector('.err')?.remove();
  s.log.clear();
  store.slots[i] = slot;
  save();
  if (slot) {
    if (slot.platform === 'tw') s.chat = new TwitchChat(slot.id, s.log);
    else if (slot.videoId) startYtChat(i);
    createPlayer(s.host, slot, {
      onPlaying: () => {
        if (s.playing || gen !== s.gen) return;
        s.playing = s.run = true;
        shields();
        applySound();
      },
      onVideo: id => { if (gen === s.gen) { slot.foundId = id; startYtChat(i); } },
      onInfo: d => {
        if (gen !== s.gen) return;
        if (d.title) slot.title = d.title;
        if (d.author && !slot.name) slot.name = d.author;
        heads();
      },
      onError: t => {
        if (gen === s.gen) showError(s, slot, slot.videoId ? t : '配信中の動画を特定できませんでした。YouTubeのAPIキーを設定すると開けます');
      },
    }).then(p => {
        if (!p) return;
        if (gen !== s.gen) return p.destroy();
        s.player = p;
        // スマホのTwitchは、最初の1回だけ本人のタップが無いと再生が始まらない
        if (slot.platform === 'tw') setTimeout(() => { if (gen === s.gen && !s.playing && view.cur === i) toast('動画の▶を押すと再生が始まります'); }, 5000);
      })
      .catch(() => { if (gen === s.gen) showError(s, slot, 'プレーヤーを読み込めませんでした。通信環境を確認してください'); });
  }
  heads(); shields(); renderBar(); relayout();
}
function startYtChat(i) {
  const s = screens[i], slot = store.slots[i];
  s.chat?.stop();
  s.log.clear();
  s.chat = new YouTubeChat(slot.videoId || slot.foundId, s.log, () => view.cur === i);
}
function showError(s, slot, text) {
  s.el.querySelector('.err')?.remove();
  const vid = slot.videoId || slot.foundId;
  const url = slot.platform === 'tw' ? 'https://www.twitch.tv/' + slot.id : vid ? 'https://www.youtube.com/watch?v=' + vid : 'https://www.youtube.com/channel/' + slot.id;
  s.el.append(h('div', { className: 'err' }, h('p', { textContent: text }), h('a', { href: url, target: '_blank', rel: 'noopener', textContent: LABEL[slot.platform] + 'で開く' })));
  shields();
}

function heads() {
  screens.forEach((s, i) => {
    const slot = store.slots[i], tab = document.querySelector(`.tab[data-i="${i}"]`), st = slot && live.get(slot.key);
    s.empty.hidden = !!slot;
    s.dot.className = 'dot ' + (slot?.platform || '');
    s.title.textContent = slot ? slot.name || slot.title || '配信' : `${i + 1}画面`;
    s.sub.textContent = slot ? [st?.live && st.viewers ? st.viewers.toLocaleString() + '人' : '', st?.title || slot.title || ''].filter(Boolean).join('・') : 'まだ何も開いていません';
    s.reload.hidden = s.close.hidden = !slot;
    const ok = slot && !!getToken(slot.platform);
    s.form.hidden = !ok;
    // YouTubeは、キーが無ければ設定へ案内し、キーだけなら閲覧専用にする
    const setup = slot?.platform === 'yt' && !api.ytReady(), can = slot && canLogin(slot.platform);
    s.loginRow.hidden = !slot || ok || !(setup || can);
    if (slot) s.loginBtn.textContent = can ? LABEL[slot.platform] + 'にログインしてコメントする' : 'APIキーを設定してコメントを見る';
    tab.classList.toggle('active', view.cur === i);
    tab.setAttribute('aria-pressed', view.cur === i);
    tab.setAttribute('aria-label', `${i + 1}画面 ${slot?.name || '未選択'}`);
    tab.querySelector('span').textContent = slot?.name || slot?.title || '未選択';
  });
}

/* 映像の上の透明な板。ここでスワイプを受け取り、タップされたら一時的にどいてプレーヤーを操作できるようにする */
function shields() {
  screens.forEach((s, i) => {
    clearTimeout(s.lift);
    const main = view.cur === i, broken = !!s.el.querySelector('.err');
    s.shield.classList.toggle('lift', main && !!store.slots[i] && (!store.swipeVideo || !s.playing || !s.run || broken));
    if (!main) s.shield.classList.remove('lift');
  });
}
function tapSlot(i) {
  if (view.cur !== i) return go(i);
  const s = screens[i];
  if (!store.slots[i]) return;
  s.shield.classList.add('lift');
  s.lift = setTimeout(shields, 5000);
  if (!store.hinted) { store.hinted = true; save(); toast('5秒間、プレーヤーを直接操作できます'); }
}

/* ---------- 音声: メインだけ鳴らす ---------- */
// iPhone/iPadでは、本人が動画に触れる前に外から音声をオンにすると再生が止められる。
// Twitchは再生し直すたびに広告が入るので、本人が一度音を出すまでは触らない。
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const canUnmute = (s, i) => !s.noAuto && (!IOS || store.slots[i]?.platform !== 'tw' || s.heard);
let soundAt = 0, soundTimer = 0;
function askTap(s, text) {
  clearTimeout(s.lift);
  s.shield.classList.add('lift');
  s.lift = setTimeout(shields, 8000);
  toast(text, 5000);
}
function applySound() {
  soundAt = Date.now();
  clearTimeout(soundTimer);
  const on = [];
  let quieted = false;
  // 2つ同時に音が出るとiPhoneが片方を止めるので、必ず消音を先に済ませる
  screens.forEach((s, i) => {
    if (!s.player || !s.playing) return;
    if (store.sound && (view.cur === i || !store.pipMute)) { if (s.player.isMuted()) on.push(i); }
    else if (!s.player.isMuted()) { s.player.setMuted(true); quieted = true; }
  });
  if (on.length) soundTimer = setTimeout(() => { soundAt = Date.now(); on.forEach(unmute); }, quieted ? 300 : 0);
  paintSound();
}
function unmute(i) {
  const s = screens[i], pl = s.player;
  if (!pl) return;
  if (!canUnmute(s, i)) { if (view.cur === i) askTap(s, '動画をタップして、動画の中の消音マークを押すと音が出ます'); return; }
  const was = pl.isPlaying();
  pl.setMuted(false);
  setTimeout(() => {
    if (s.player !== pl || !was || pl.isPlaying()) return;
    // 音声オンが拒否されて止まった。消音で1度だけ再開し、以後この配信では自動で触らない
    record('音声オンで停止したため消音で再開');
    s.noAuto = true;
    pl.setMuted(true); pl.play();
    soundAt = Date.now();
    if (view.cur === i) askTap(s, '動画をタップして音声をオンにしてください');
  }, 900);
}
function paintSound() {
  const pl = screens[view.cur].player;
  $('btnSound').classList.toggle('muted', pl && screens[view.cur].playing ? !!pl.isMuted() : !store.sound);
}
setInterval(() => {
  const s = screens[view.cur];
  paintSound();
  // 止まったり動き出したりしたら、プレーヤーを直接押せる状態を切り替える
  screens.forEach(x => {
    const run = !!x.player?.isPlaying();
    if (x.run !== run) { x.run = run; shields(); }
  });
  // プレーヤー側のボタンで音を変えたときも、次の切り替えに引き継ぐ
  if (s.player && s.playing && Date.now() - soundAt > 2500) {
    const on = !s.player.isMuted();
    if (on) { s.heard = true; s.noAuto = false; }
    if (on !== store.sound && (on || s.heard)) { store.sound = on; save(); }
  }
}, 1000);
$('btnSound').onclick = () => {
  const s = screens[view.cur];
  store.sound = s.player && s.playing ? s.player.isMuted() : !store.sound;
  save(); applySound();
};

/* ================= チャンネル列 ================= */
function avatar(c) {
  const el = h('span', { className: 'av', textContent: c.icon ? '' : (c.name || '?').slice(0, 1).toUpperCase() });
  if (c.icon) el.append(h('img', { src: c.icon, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror: () => { el.textContent = (c.name || '?').slice(0, 1).toUpperCase(); } }));
  return el;
}
function sorted() {
  const rank = c => live.get(c.key)?.live ? 0 : known[c.platform] ? 2 : 1;
  return store.channels.map((c, n) => ({ c, n })).sort((a, b) =>
    rank(a.c) - rank(b.c) || (live.get(b.c.key)?.viewers || 0) - (live.get(a.c.key)?.viewers || 0) || a.n - b.n).map(x => x.c);
}
function renderBar() {
  const bar = $('bar'), x = bar.scrollLeft;
  bar.replaceChildren(...sorted().map(c => {
    const isLive = live.get(c.key)?.live, at = store.slots.findIndex(s => s?.key === c.key);
    const b = h('button', { type: 'button', className: `ch ${c.platform} ${isLive ? 'live' : known[c.platform] ? 'off' : ''}`, onclick: () => tapChannel(c) },
      avatar(c), h('small', { textContent: c.name }), at >= 0 ? h('i', { className: 'open', textContent: at + 1 }) : null);
    b.setAttribute('aria-label', `${c.name}（${LABEL[c.platform]}${isLive ? '・配信中' : known[c.platform] ? '・オフライン' : ''}）`);
    return b;
  }), h('button', { type: 'button', className: 'ch', onclick: openChannels, ariaLabel: 'IDやURLで開く・チャンネルを追加' }, h('span', { className: 'av', textContent: '＋' }), h('small', { textContent: '開く・追加' })));
  bar.scrollLeft = x;
}
function tapChannel(c) {
  const st = live.get(c.key), i = view.cur;
  if (store.slots[i]?.key === c.key) return toast(`${c.name}はこの画面で開いています`);
  if (store.slots[1 - i]?.key === c.key) { go(1 - i); return toast(`${c.name}は${2 - i}画面で開いています`); }
  if (known[c.platform] && !st?.live) return toast(`${c.name}は今、配信していません`);
  open(i, { key: c.key, platform: c.platform, id: c.id, name: c.name, icon: c.icon, title: st?.title || '', videoId: st?.videoId });
}

/* ---------- 配信状況の更新 ---------- */
const last = { tw: 0, yt: 0 }, busy = {}, warned = {};
async function refresh(p, force) {
  const list = store.channels.filter(c => c.platform === p);
  const ready = p === 'tw' ? api.twReady() : api.ytReady();
  if (!ready) { if (known[p]) { known[p] = false; list.forEach(c => live.delete(c.key)); renderBar(); } return; }
  // YouTubeは登録数に応じて間隔を空け、1時間あたり約400ユニットに抑える
  const every = p === 'tw' ? 60e3 : Math.max(5, list.length * 60 / 400) * 60e3;
  if (!list.length || busy[p] || (!force && Date.now() - last[p] < every)) return;
  busy[p] = true;
  last[p] = Date.now();
  try {
    const r = await (p === 'tw' ? api.twLive : api.ytLive)(list);
    for (const c of list) if (!r.failed.has(c.key)) r.live.has(c.key) ? live.set(c.key, r.live.get(c.key)) : live.delete(c.key);
    known[p] = true;
    warned[p] = false;
    renderBar(); heads();
  } catch (e) {
    if (!warned[p]) { warned[p] = true; toast(p === 'yt' && api.isQuota(e) ? 'YouTube APIの1日の上限に達しました' : `${LABEL[p]}の配信状況を取得できませんでした`); }
  }
  busy[p] = false;
}
const refreshAll = force => { if (!document.hidden) { refresh('tw', force); refresh('yt', force); } };
setInterval(() => refreshAll(false), 15000);
document.addEventListener('visibilitychange', () => refreshAll(false));
setInterval(() => api.twValidate().catch(() => {}), 3600e3);

/* ================= チャンネル管理 ================= */
function addChannels(list) {
  const have = new Set(store.channels.map(c => c.key));
  const add = list.filter(c => c && !have.has(c.key));
  store.channels.push(...add);
  save(); renderBar(); renderList();
  for (const p of new Set(add.map(c => c.platform))) refresh(p, true);
  return add.length;
}
function renderList() {
  $('chCount').textContent = store.channels.length ? store.channels.length + '件' : '';
  $('chList').replaceChildren(...(store.channels.length ? store.channels.map(c => h('li', {},
    h('i', { className: 'dot ' + c.platform }), avatar(c), h('span', { textContent: c.name }),
    h('button', { type: 'button', className: 'btn', textContent: '外す', ariaLabel: c.name + 'を外す', onclick: () => {
      store.channels = store.channels.filter(x => x.key !== c.key); live.delete(c.key); save(); renderList(); renderBar();
    } }))) : [h('li', { className: 'hint', textContent: 'まだありません。上の欄にIDかURLを入れて「登録する」を押すか、フォロー中のチャンネルから選んでください。' })]));
}
function openChannels() { $('dlgSettings').close(); renderAccounts(); if ($('openNow')) $('openNow').textContent = `${view.cur + 1}画面で開く`; $('importBox').hidden = true; renderList(); if (!$('dlgChannels').open) $('dlgChannels').showModal(); }

function parse(text) {
  const t = text.trim();
  let m;
  if ((m = /(?:youtu\.be\/|youtube\.com\/(?:live|embed|shorts)\/|youtube\.com\/watch\?(?:\S*&)?v=)([\w-]{11})/i.exec(t))) return { video: m[1] };
  if ((m = /(?:youtube\.com\/channel\/|^)(UC[\w-]{22})/i.exec(t))) return { yt: { id: m[1] } };
  if ((m = /(?:youtube\.com\/|^)@([^\s/?#]+)/i.exec(t))) { let v = m[1]; try { v = decodeURIComponent(v); } catch {} return { yt: { handle: '@' + v } }; }
  if (/clips\.twitch\.tv\/|twitch\.tv\/(?:videos\/|\w+\/(?:clip|v|video)\/)/i.test(t)) return { vod: true };
  if ((m = /[?&]channel=(\w{3,25})/i.exec(t)) && /twitch\.tv/i.test(t)) return { tw: m[1].toLowerCase() };
  if ((m = /(?:twitch\.tv\/(?:popout\/|moderator\/|embed\/)?|^)(\w{3,25})(?:[/?#]|$)/i.exec(t)) && !/^(directory|videos|settings|subscriptions|downloads|https?)$/i.test(m[1])) return { tw: m[1].toLowerCase() };
  return null;
}
// 入力からチャンネルを調べる。見つからなければ null
async function resolve(r) {
  if (r.tw) return api.twReady() ? (await api.twUsers([r.tw]))[0] || null : { key: 'tw:' + r.tw, platform: 'tw', id: r.tw, name: r.tw, icon: '' };
  if (api.ytReady()) {
    const id = r.video && (await api.ytVideo(r.video))?.snippet.channelId;
    return r.video && !id ? null : api.ytFindChannel(id ? { id } : r.yt);
  }
  if (r.yt?.id) return { key: 'yt:' + r.yt.id, platform: 'yt', id: r.yt.id, name: 'YouTube', icon: '' };
  throw new api.ApiError(401, 'noKey');
}
// 登録せずに、今の画面で開く
async function openDirect(r) {
  const i = view.cur;
  if (r.video) {
    $('dlgChannels').close();
    return open(i, { key: 'v:' + r.video, platform: 'yt', id: '', name: '', title: '', videoId: r.video });
  }
  const c = await resolve(r);
  if (!c) return toast('チャンネルが見つかりませんでした'), false;
  const at = store.slots.findIndex(s => s?.key === c.key);
  if (at >= 0) { $('dlgChannels').close(); go(at); return toast(`${c.name}は${at + 1}画面で開いています`); }
  let st = null;
  if (c.platform === 'yt' ? api.ytReady() : api.twReady()) {
    st = (await (c.platform === 'yt' ? api.ytLive : api.twLive)([c])).live.get(c.key);
    if (!st && c.platform === 'yt') return toast(`${c.name}は今、配信していません`), false;
    if (!st) toast(`${c.name}は今、配信していないようです`);
  }
  $('dlgChannels').close();
  open(i, { key: c.key, platform: c.platform, id: c.id, name: c.name, icon: c.icon, title: st?.title || '', videoId: st?.videoId });
}
let adding = false;
$('addForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (adding) return;
  const input = $('addInput'), r = parse(input.value);
  if (!r) return toast('IDかURLを確認してください');
  if (r.vod) return toast('Twitchの過去の配信やクリップには対応していません');
  adding = true;
  try {
    if ((e.submitter?.value || (r.video ? 'open' : 'add')) === 'open') {
      if (await openDirect(r) !== false) input.value = '';
    } else {
      const c = await resolve(r);
      if (!c) toast('チャンネルが見つかりませんでした');
      else { input.value = ''; toast(addChannels([c]) ? `${c.name}を登録しました` : `${c.name}は登録済みです`); }
    }
  } catch (err) {
    if (err.reason === 'noKey') { openKeySetup(); toast('この方法で開く・登録するには、YouTubeのAPIキーが必要です', 4500); }
    else toast('できませんでした：' + err.message);
  }
  adding = false;
});

async function importFrom(p) {
  if (!getToken(p)) return login(p);
  const box = $('importBox');
  box.hidden = false;
  box.replaceChildren(h('p', { textContent: '読み込んでいます…' }));
  try {
    const have = new Set(store.channels.map(c => c.key));
    const list = (await (p === 'tw' ? api.twFollows() : api.ytSubscriptions())).filter(c => !have.has(c.key));
    if (!list.length) return box.replaceChildren(h('p', { textContent: '追加できるチャンネルはありません' }));
    const rows = list.map(c => { const cb = h('input', { type: 'checkbox' }); return { c, cb, el: h('li', {}, h('label', { style: 'flex:1;min-width:0' }, cb, avatar(c), h('span', { textContent: c.name }))) }; });
    const all = h('button', { type: 'button', className: 'btn', textContent: 'すべて選ぶ', onclick: () => { const on = rows.some(r => !r.cb.checked); rows.forEach(r => r.cb.checked = on); all.textContent = on ? 'すべて外す' : 'すべて選ぶ'; } });
    const add = h('button', { type: 'button', className: 'btn primary', textContent: '選んだものを追加', onclick: () => {
      const n = addChannels(rows.filter(r => r.cb.checked).map(r => r.c));
      if (!n) return toast('チャンネルを選んでください');
      box.hidden = true; toast(n + '件追加しました');
    } });
    box.replaceChildren(h('b', { textContent: `${LABEL[p]}から選ぶ（${list.length}件）` }), h('ul', { className: 'list' }, ...rows.map(r => r.el)), h('div', { className: 'row' }, all, add));
  } catch (e) { box.replaceChildren(h('p', { textContent: '読み込めませんでした：' + e.message })); }
}
$('impTw').onclick = () => importFrom('tw');
$('impYt').onclick = () => importFrom('yt');

/* ================= 設定 ================= */
// Googleのログインは、自分でクライアントIDを入れた人だけが使える
function canLogin(p) { return p === 'tw' || !!cfg('googleClientId'); }
function openKeySetup() {
  $('dlgChannels').close();
  renderAccounts();
  $('keyGuide').open = true;
  if (!$('dlgSettings').open) $('dlgSettings').showModal();
  $('keyHead').scrollIntoView();
}
function renderAccounts() {
  $('ytAcct').hidden = $('impYt').hidden = !canLogin('yt');
  $('keyState').textContent = cfg('youtubeApiKey') ? '設定済みです。配信状況とコメントを表示できます。' : '未設定です。設定すると、配信中のチャンネルが左に並び、YouTubeのコメントも見られます。';
  $('saveKey').textContent = cfg('youtubeApiKey') ? '更新' : '保存';
  for (const p of ['tw', 'yt']) {
    const t = getToken(p);
    $(p + 'State').textContent = t ? (t.login ? t.login + 'でログイン中' : 'ログイン中') : hadToken(p) ? '期限が切れました' : '未ログイン';
    const b = $(p + 'Login');
    b.textContent = t ? 'ログアウト' : hadToken(p) ? '再ログイン' : 'ログイン';
    b.className = 'btn' + (t ? '' : ' primary');
    b.onclick = () => t ? logout(p) : login(p);
  }
}
const bind = (id, key, after) => {
  const el = $(id), box = el.type === 'checkbox';
  box ? el.checked = store[key] : el.value = store[key];
  el.onchange = () => { store[key] = box ? el.checked : Number(el.value); save(); after?.(); };
};
const font = () => document.documentElement.style.setProperty('--chat-size', store.font + 'px');
bind('optSwipe', 'swipeVideo', shields);
bind('optPipMute', 'pipMute', applySound);
bind('optFont', 'font', font);
bind('optPoll', 'poll');
font();
const CFG = { cfgTw: 'twitchClientId', cfgGo: 'googleClientId' };
for (const [id, k] of Object.entries(CFG)) $(id).value = cfg(k);
$('cfgRedirect').value = redirectUri;
$('copyRedirect').onclick = () => navigator.clipboard.writeText(redirectUri).then(() => toast('コピーしました'), () => $('cfgRedirect').select());
$('saveCfg').onclick = () => {
  const file = window.FUTAMADO_CONFIG || {};
  // config.jsと同じ値は端末に固定しない(あとでconfig.jsを変えたときに反映されるように)
  for (const [id, k] of Object.entries(CFG)) { const v = $(id).value.trim(); store.cfg[k] = v === (file[k] || '') ? '' : v; }
  save(); toast('保存しました'); renderAccounts(); heads(); refreshAll(true);
};
$('cfgKey').value = store.cfg.youtubeApiKey || '';
$('keySite').value = location.origin + '/*';
$('copySite').onclick = () => navigator.clipboard.writeText($('keySite').value).then(() => toast('コピーしました'), () => $('keySite').select());
$('keyForm').addEventListener('submit', async e => {
  e.preventDefault();
  const key = $('cfgKey').value.trim(), btn = $('saveKey');
  if (key === (store.cfg.youtubeApiKey || '')) return toast(key ? 'このキーは設定済みです' : 'キーを貼り付けてください');
  if (key) {
    btn.disabled = true;
    const ng = await api.ytCheckKey(key);
    btn.disabled = false;
    if (ng) return toast(ng, 6000);
  }
  store.cfg.youtubeApiKey = key;
  save();
  toast(key ? 'APIキーを保存しました' : 'APIキーを削除しました');
  if (key) $('keyGuide').open = false;
  warned.yt = false;
  renderAccounts(); heads(); fillInfo('yt'); refresh('yt', true);
  store.slots.forEach((s, i) => { if (s?.platform === 'yt' && (s.videoId || s.foundId)) startYtChat(i); });
});
$('copyLog')?.addEventListener('click', () => {
  const text = [navigator.userAgent, `画面${view.cur + 1} 音声${store.sound ? 'オン' : 'オフ'}`, ...playerLog].join('\n');
  navigator.clipboard.writeText(text).then(() => toast('記録をコピーしました'), () => toast('コピーできませんでした'));
});
$('btnSettings').onclick = () => { renderAccounts(); $('dlgSettings').showModal(); };
$('openChannels').onclick = openChannels;
document.querySelectorAll('dialog').forEach(d => {
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
});

/* ================= 操作列 ================= */
document.querySelectorAll('.tab').forEach(t => t.onclick = () => go(Number(t.dataset.i)));
$('btnBar').onclick = () => {
  const k = view.land ? 'barLand' : 'bar';
  store[k] = !store[k]; save(); relayout(); barState();
};
const barState = () => $('btnBar').setAttribute('aria-expanded', view.land ? store.barLand : store.bar);
$('btnView').onclick = () => {
  const order = ['chat', 'dual', 'full'], n = order[(order.indexOf(store.landView) + 1) % 3];
  store.landView = n; save(); relayout();
  toast({ chat: '映像とコメント', dual: '2画面を並べる', full: '映像を大きく' }[n], 1400);
};

onAuth(async p => {
  if (p === 'tw' && getToken('tw')) await api.twValidate().catch(() => {});
  renderAccounts(); heads();
  // ログイン状態が変わったらコメントだけつなぎ直す(映像はそのまま)
  store.slots.forEach((s, i) => {
    if (s?.platform !== p) return;
    if (p === 'tw') { screens[i].chat?.stop(); screens[i].log.clear(); screens[i].chat = new TwitchChat(s.id, screens[i].log); }
    else if (s.videoId || s.foundId) { if (getToken('yt') || !api.ytReady()) startYtChat(i); }
  });
  // 名前やアイコンが無いまま登録したものを補う
  if (getToken(p)) fillInfo(p);
  refresh(p, true);
});
async function fillInfo(p) {
  if (!(p === 'tw' ? api.twReady() : api.ytReady())) return;
  const bare = store.channels.filter(c => c.platform === p && !c.icon);
  if (!bare.length) return;
  try {
    const got = p === 'tw' ? await api.twUsers(bare.map(c => c.id)) : await Promise.all(bare.map(c => api.ytFindChannel({ id: c.id })));
    for (const g of got) if (g) Object.assign(store.channels.find(c => c.key === g.key) || {}, g);
    save(); renderBar(); renderList();
  } catch {}
}

/* ================= 起動 ================= */
initLayout({
  filled: i => !!store.slots[i],
  onSwitch: () => { heads(); shields(); applySound(); },
  onTapSlot: tapSlot,
});
renderAccounts(); renderBar(); barState();
(async () => {
  if (getToken('tw')) { await api.twValidate().catch(() => {}); renderAccounts(); }
  [0, 1].forEach(i => { if (store.slots[i]) { delete store.slots[i].foundId; open(i, store.slots[i]); } });
  heads(); shields();
  refreshAll(true);
})();
