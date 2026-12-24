// YouTube Data API / Twitch Helix の呼び出し
import { cfg } from './store.js?v=4';
import { getToken, expireToken, patchToken } from './auth.js?v=4';

export class ApiError extends Error {
  constructor(status, reason, message) { super(message || reason); this.status = status; this.reason = reason; }
}
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/* ---------- YouTube ---------- */
export const ytReady = () => !!(getToken('yt') || cfg('youtubeApiKey'));

// 読むだけなら自分のAPIキーを優先し、送信など本人の操作が必要なときだけログインを使う
export async function yt(path, params, { method = 'GET', body, needUser = false } = {}) {
  const key = needUser ? '' : cfg('youtubeApiKey'), t = key ? null : getToken('yt');
  if (!t && !key) throw needUser ? new ApiError(401, 'noAuth', 'YouTubeにログインしてください') : new ApiError(401, 'noKey', 'YouTubeのAPIキーを設定してください');
  const q = new URLSearchParams(params);
  if (!t) q.set('key', key);
  const r = await fetch(`https://www.googleapis.com/youtube/v3/${path}?${q}`, {
    method,
    headers: { ...(t && { Authorization: 'Bearer ' + t.token }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  if (r.status === 401 && t) expireToken('yt');
  // キーが無効なときの理由は details 側にしか入らない
  const detail = j.error?.details?.find(d => d.reason)?.reason;
  throw new ApiError(r.status, detail || j.error?.errors?.[0]?.reason || 'error', j.error?.message);
}
export const isQuota = e => /quota|dailyLimit/i.test(e.reason);
// 保存する前にキーを試す。問題がなければ '' を返す
export async function ytCheckKey(key) {
  let r, j;
  try {
    r = await fetch('https://www.googleapis.com/youtube/v3/videos?' + new URLSearchParams({ part: 'id', id: 'jNQXAC9IVRw', key }));
    j = await r.json();
  } catch { return '通信できませんでした。電波の良いところでもう一度お試しください'; }
  if (r.ok) return '';
  const why = [j.error?.message, ...(j.error?.errors || []).map(e => e.reason), ...(j.error?.details || []).map(d => d.reason)].join(' ');
  if (/quota|dailyLimit/i.test(why)) return ''; // 使い切っただけで、キー自体は正しい
  if (/API_KEY_INVALID|API key not valid/i.test(why)) return 'キーが正しくありません。もう一度コピーしてください';
  if (/REFERRER_BLOCKED|referer|referrer/i.test(why)) return 'ウェブサイトの制限で止められました。手順4の値を確認してください';
  if (/SERVICE_DISABLED|accessNotConfigured/i.test(why)) return 'YouTube Data API v3 が有効になっていません。手順2を確認し、数分待ってください';
  if (/SERVICE_BLOCKED/i.test(why)) return 'APIの制限で止められました。「YouTube Data API v3」を許可してください';
  return 'キーを確認できませんでした（' + r.status + '）';
}

const toYtChannel = c => ({ key: 'yt:' + c.id, platform: 'yt', id: c.id, name: c.snippet.title, icon: c.snippet.thumbnails?.default?.url || '' });

export async function ytFindChannel({ id, handle }) {
  const r = await yt('channels', { part: 'snippet', ...(id ? { id } : { forHandle: handle }) });
  return r.items?.[0] ? toYtChannel(r.items[0]) : null;
}
export async function ytSubscriptions() {
  const out = [];
  let pageToken = '';
  do {
    const r = await yt('subscriptions', { part: 'snippet', mine: true, maxResults: 50, order: 'alphabetical', ...(pageToken && { pageToken }) }, { needUser: true });
    for (const s of r.items || []) {
      const id = s.snippet.resourceId.channelId;
      out.push({ key: 'yt:' + id, platform: 'yt', id, name: s.snippet.title, icon: s.snippet.thumbnails?.default?.url || '' });
    }
    pageToken = r.nextPageToken;
  } while (pageToken);
  return out;
}

// search.listは1日100回までなので使わず、アップロード一覧から配信中の動画を探す(1チャンネル1ユニット)
const finished = new Set();
export async function ytLive(channels) {
  const live = new Map(), ids = [], failed = new Set();
  for (const group of chunk(channels, 6)) {
    await Promise.all(group.map(async c => {
      try {
        const r = await yt('playlistItems', { part: 'contentDetails', playlistId: 'UU' + c.id.slice(2), maxResults: 15, fields: 'items/contentDetails/videoId' });
        for (const it of r.items || []) if (!finished.has(it.contentDetails.videoId)) ids.push(it.contentDetails.videoId);
      } catch (e) {
        if (e.status === 404) return; // 動画が1本も無いチャンネル
        if (e.status === 401 || e.status === 403) throw e;
        failed.add('yt:' + c.id);
      }
    }));
  }
  for (const group of chunk(ids, 50)) {
    const r = await yt('videos', { part: 'snippet,liveStreamingDetails', id: group.join(',') });
    for (const v of r.items || []) {
      const s = v.snippet.liveBroadcastContent;
      if (s === 'none') finished.add(v.id);
      if (s !== 'live') continue;
      const key = 'yt:' + v.snippet.channelId, viewers = Number(v.liveStreamingDetails?.concurrentViewers || 0);
      if (!live.has(key) || live.get(key).viewers < viewers) live.set(key, { live: true, title: v.snippet.title, viewers, videoId: v.id });
    }
  }
  return { live, failed };
}
export async function ytVideo(id) {
  return (await yt('videos', { part: 'snippet,liveStreamingDetails', id })).items?.[0] || null;
}

/* ---------- Twitch ---------- */
export const twReady = () => !!(getToken('tw') && cfg('twitchClientId'));

async function helix(path, params) {
  const t = getToken('tw');
  if (!t) throw new ApiError(401, 'noAuth', 'Twitchにログインしてください');
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) for (const x of [].concat(v)) q.append(k, x);
  const r = await fetch(`https://api.twitch.tv/helix/${path}?${q}`, { headers: { Authorization: 'Bearer ' + t.token, 'Client-Id': cfg('twitchClientId') } });
  if (r.status === 401) expireToken('tw');
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error || 'error', j.message);
  return j;
}
// 期限の確認と、ログイン中のユーザー名の取得
export async function twValidate() {
  const t = getToken('tw');
  if (!t) return null;
  const r = await fetch('https://id.twitch.tv/oauth2/validate', { headers: { Authorization: 'OAuth ' + t.token } });
  if (r.status === 401) { expireToken('tw'); return null; }
  if (!r.ok) return t;
  const j = await r.json();
  // expires_in が0のトークンは無期限
  patchToken('tw', { login: j.login, userId: j.user_id, expires: Date.now() + (j.expires_in || 86400 * 365) * 1000 });
  return getToken('tw');
}
export async function twUsers(logins) {
  const out = [];
  for (const g of chunk(logins, 100)) {
    for (const u of (await helix('users', { login: g })).data) out.push({ key: 'tw:' + u.login, platform: 'tw', id: u.login, name: u.display_name, icon: u.profile_image_url });
  }
  return out;
}
export async function twFollows() {
  const me = await twValidate();
  if (!me?.userId) throw new ApiError(401, 'noAuth', 'Twitchにログインしてください');
  const logins = [];
  let after = '';
  do {
    const r = await helix('channels/followed', { user_id: me.userId, first: 100, ...(after && { after }) });
    logins.push(...r.data.map(c => c.broadcaster_login));
    after = r.pagination?.cursor;
  } while (after);
  return twUsers(logins);
}
export async function twLive(channels) {
  const live = new Map();
  for (const g of chunk(channels, 100)) {
    for (const s of (await helix('streams', { user_login: g.map(c => c.id), first: 100 })).data) {
      if (s.type === 'live') live.set('tw:' + s.user_login, { live: true, title: s.title, viewers: s.viewer_count });
    }
  }
  return { live, failed: new Set() };
}
