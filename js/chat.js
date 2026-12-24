// コメント欄。自前で描くので、スマホでも表示でき、上でのスワイプも効く
import { h, store } from './store.js?v=4';
import { getToken } from './auth.js?v=4';
import { yt, ytVideo, isQuota } from './api.js?v=4';

const MAX = 200;

export class ChatLog {
  constructor(el) {
    this.el = el;
    this.queue = [];
    this.stick = true;
    this.btn = h('button', { type: 'button', className: 'latest', textContent: '最新のコメントへ', hidden: true, onclick: () => this.bottom() });
    el.after(this.btn);
    el.addEventListener('scroll', () => {
      this.stick = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      if (this.stick) this.btn.hidden = true;
    }, { passive: true });
    new ResizeObserver(() => this.stick && this.bottom()).observe(el);
  }
  bottom() { this.stick = true; this.btn.hidden = true; this.el.scrollTop = this.el.scrollHeight; }
  clear() { this.queue = []; this.el.replaceChildren(); this.bottom(); }
  sys(text) { this.add({ sys: true, parts: [text] }); }
  // {id, uid, user, color, hl, sys, parts:[文字列 | {src, alt}]}
  add(m) {
    this.queue.push(m);
    if (this.queue.length > MAX) this.queue.shift();
    this.pending ||= setTimeout(() => this.flush(), 80);
  }
  flush() {
    this.pending = 0;
    const f = document.createDocumentFragment();
    for (const m of this.queue) {
      const p = h('p', { className: m.sys ? 'sys' : m.hl ? 'hl' : '' });
      if (m.id) p.dataset.id = m.id;
      if (m.uid) p.dataset.uid = m.uid;
      if (m.user) { const b = h('b', { textContent: m.user }); b.style.color = m.color; p.append(b); }
      for (const x of m.parts) p.append(typeof x === 'string' ? x : h('img', { src: x.src, alt: x.alt, title: x.alt }));
      f.append(p);
    }
    this.queue = [];
    this.el.append(f);
    // 過去のコメントを読んでいる間は消さずに、位置がずれるのを防ぐ
    const limit = this.stick ? MAX : MAX * 3;
    while (this.el.childElementCount > limit) this.el.firstChild.remove();
    if (this.stick) this.bottom(); else this.btn.hidden = false;
  }
  remove(attr, v) {
    this.queue = this.queue.filter(m => m[attr] !== v);
    for (const p of [...this.el.children]) if (p.dataset[attr] === v) p.remove();
  }
}

// 暗い背景で読めるように名前の色を明るくする
function readable(hex, seed = '') {
  if (!/^#[0-9a-f]{6}$/i.test(hex || '')) {
    let n = 0; for (const c of seed) n = (n * 31 + c.charCodeAt(0)) % 360;
    return `hsl(${n} 75% 72%)`;
  }
  let c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const lum = () => (c[0] * .299 + c[1] * .587 + c[2] * .114);
  for (let i = 0; i < 12 && lum() < 135; i++) c = c.map(v => v + (255 - v) * .15);
  return `rgb(${c.map(Math.round)})`;
}

/* ---------- Twitch (IRC over WebSocket)。見るだけならログイン不要 ---------- */
export class TwitchChat {
  constructor(channel, log) { this.ch = channel.toLowerCase(); this.log = log; this.retry = 0; this.connect(); }
  connect() {
    const t = getToken('tw');
    this.me = t?.login || null;
    this.joined = false;
    const ws = this.ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
    ws.onopen = () => {
      ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      if (this.me) ws.send('PASS oauth:' + t.token);
      ws.send('NICK ' + (this.me || 'justinfan' + (10000 + Math.floor(Math.random() * 80000))));
    };
    ws.onmessage = e => { for (const l of e.data.split('\r\n')) if (l) this.line(l); };
    ws.onclose = () => {
      if (this.dead || ws !== this.ws) return;
      this.joined = false;
      this.timer = setTimeout(() => this.connect(), Math.min(30000, 1000 * 2 ** this.retry++));
    };
  }
  line(l) {
    const m = /^(?:@(\S+) )?(?::(\S+) )?(\S+)(?: (.*))?$/.exec(l);
    if (!m) return;
    const [, rawTags, prefix, cmd, rest = ''] = m;
    const tags = {};
    for (const kv of (rawTags || '').split(';')) {
      const i = kv.indexOf('=');
      if (i > 0) tags[kv.slice(0, i)] = kv.slice(i + 1).replace(/\\(.)/g, (_, c) => ({ s: ' ', ':': ';', n: ' ', r: '' })[c] ?? c);
    }
    const at = rest.indexOf(' :'), text = rest.startsWith(':') ? rest.slice(1) : at >= 0 ? rest.slice(at + 2) : '';
    if (cmd === 'PING') this.ws.send('PONG :' + text);
    else if (cmd === '001') this.ws.send('JOIN #' + this.ch);
    else if (cmd === 'RECONNECT') this.ws.close();
    else if (cmd === 'ROOMSTATE' && !this.joined) {
      this.joined = true;
      if (!this.retry) this.log.sys('コメントに接続しました'); // 再接続のたびに出さない
      this.retry = 0;
    }
    else if (cmd === 'USERSTATE') this.self = { name: tags['display-name'], color: tags.color };
    else if (cmd === 'PRIVMSG') this.show(tags, prefix.split('!')[0], text);
    else if (cmd === 'USERNOTICE') {
      this.log.add({ hl: true, id: tags.id, uid: tags['user-id'], parts: [tags['system-msg'] || '', ...(text ? [' ', ...emotes(text, tags.emotes)] : [])] });
    }
    else if (cmd === 'CLEARMSG') this.log.remove('id', tags['target-msg-id']);
    else if (cmd === 'CLEARCHAT') tags['target-user-id'] ? this.log.remove('uid', tags['target-user-id']) : this.log.clear();
    else if (cmd === 'NOTICE') {
      if (/authentication failed|improperly formatted/i.test(text)) { this.me = null; this.dead = true; this.log.sys('Twitchへのログインが切れました。設定からログインし直してください'); }
      else this.log.sys(text);
    }
  }
  show(tags, login, text) {
    const act = /^\x01ACTION (.*)\x01$/.exec(text);
    this.log.add({
      id: tags.id, uid: tags['user-id'], user: tags['display-name'] || login, color: readable(tags.color, login),
      hl: tags['first-msg'] === '1' || !!tags.bits, parts: emotes(act ? act[1] : text, act ? '' : tags.emotes),
    });
  }
  get canSend() { return !!this.me; }
  async send(text) {
    if (!this.joined || this.ws.readyState !== 1) throw new Error('接続中です。少し待ってから送ってください');
    this.ws.send(`PRIVMSG #${this.ch} :${text.replace(/[\r\n]+/g, ' ')}`);
    // 自分の発言はサーバーから返ってこない
    this.log.add({ user: this.self?.name || this.me, color: readable(this.self?.color, this.me), parts: [text] });
  }
  stop() { this.dead = true; clearTimeout(this.timer); this.ws.close(); }
}
function emotes(text, tag) {
  if (!tag) return [text];
  const chars = [...text], cuts = []; // 位置は文字(コードポイント)単位
  for (const g of tag.split('/')) {
    const [id, pos] = g.split(':');
    for (const r of (pos || '').split(',')) { const [a, b] = r.split('-').map(Number); if (b >= a) cuts.push({ a, b, id }); }
  }
  cuts.sort((x, y) => x.a - y.a);
  const out = []; let i = 0;
  for (const c of cuts) {
    if (c.a > i) out.push(chars.slice(i, c.a).join(''));
    out.push({ src: `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(c.id)}/default/dark/2.0`, alt: chars.slice(c.a, c.b + 1).join('') });
    i = c.b + 1;
  }
  if (i < chars.length) out.push(chars.slice(i).join(''));
  return out;
}

/* ---------- YouTube (Data API)。公式のチャット埋め込みはスマホWeb非対応 ---------- */
export class YouTubeChat {
  constructor(videoId, log, isActive) { this.vid = videoId; this.log = log; this.isActive = isActive; this.timers = new Set(); this.start(); }
  async start() {
    try {
      const v = await ytVideo(this.vid);
      if (this.dead) return;
      this.chatId = v?.liveStreamingDetails?.activeLiveChatId;
      if (!this.chatId) return this.log.sys('この配信にはコメント欄がありません');
      this.log.sys('コメントに接続しました');
      this.poll();
    } catch (e) { this.fail(e); }
  }
  fail(e) {
    if (this.dead) return;
    const r = e.reason;
    if (r === 'noKey') return this.log.sys('YouTubeのコメントを見るには、APIキーの設定が必要です');
    if (e.status === 401) return this.log.sys('YouTubeのログインが切れました。設定からログインし直してください');
    if (isQuota(e)) return this.log.sys('YouTube APIの1日の上限に達しました。コメントは日本時間の夕方ごろに復帰します');
    if (r === 'liveChatEnded' || r === 'liveChatNotFound') return this.log.sys('コメント欄は終了しました');
    if (r === 'liveChatDisabled') return this.log.sys('この配信ではコメントが無効になっています');
    if (e.status >= 400 && e.status < 500 && r !== 'rateLimitExceeded') return this.log.sys('コメントを取得できませんでした（' + r + '）');
    this.later(() => this.poll(), 15000);
  }
  later(f, ms) { const t = setTimeout(() => { this.timers.delete(t); if (!this.dead) f(); }, ms); this.timers.add(t); }
  async poll() {
    // 画面を見ていない間はAPIを使わない
    if (document.hidden) return this.later(() => this.poll(), 2000);
    try {
      const r = await yt('liveChat/messages', { liveChatId: this.chatId, part: 'id,snippet,authorDetails', maxResults: 200, ...(this.page && { pageToken: this.page }) });
      if (this.dead) return;
      const first = !this.page;
      this.page = r.nextPageToken;
      const wait = Math.max(r.pollingIntervalMillis || 0, store.poll * 1000 * (this.isActive() ? 1 : 3));
      const items = first ? (r.items || []).slice(-60) : r.items || [];
      // まとめて届いた分を、次の取得までの間に少しずつ流す
      items.forEach((it, i) => first ? this.show(it) : this.later(() => this.show(it), i * wait / items.length));
      if (r.offlineAt) return this.log.sys('配信は終了しました');
      this.later(() => this.poll(), wait);
    } catch (e) { this.fail(e); }
  }
  show(it) {
    const s = it.snippet, a = it.authorDetails || {};
    if (s.type === 'messageDeletedEvent') return this.log.remove('id', s.messageDeletedDetails?.deletedMessageId);
    if (s.type === 'userBannedEvent') return this.log.remove('uid', s.userBannedDetails?.bannedUserDetails?.channelId);
    if (it.id === this.sent || !s.displayMessage) return;
    this.log.add({
      id: it.id, uid: a.channelId, user: a.displayName, hl: s.type !== 'textMessageEvent', parts: [s.displayMessage],
      color: a.isChatOwner ? '#ffd23f' : a.isChatModerator ? '#7ea6ff' : a.isChatSponsor ? '#5fd38a' : '#b4bac6',
    });
  }
  get canSend() { return !!getToken('yt'); }
  async send(text) {
    if (!this.chatId) throw new Error('この配信にはコメントできません');
    const r = await yt('liveChat/messages', { part: 'snippet,authorDetails' }, {
      method: 'POST', needUser: true,
      body: { snippet: { liveChatId: this.chatId, type: 'textMessageEvent', textMessageDetails: { messageText: text } } },
    });
    this.show(r);
    this.sent = r.id;
  }
  stop() { this.dead = true; this.timers.forEach(clearTimeout); }
}
