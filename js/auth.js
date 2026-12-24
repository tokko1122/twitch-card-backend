// サーバー無しで動くOAuthログイン。トークンはこの端末のlocalStorageだけに置く
import { cfg, toast } from './store.js?v=4';

export const redirectUri = new URL('oauth.html', location.href.split(/[?#]/)[0]).href;
const NAME = { tw: 'Twitch', yt: 'YouTube' };
const key = p => 'futamado.token.' + p;
const listeners = [];
export const onAuth = f => listeners.push(f);
const emit = p => listeners.forEach(f => f(p));

export function getToken(p) {
  try {
    const t = JSON.parse(localStorage.getItem(key(p)));
    return t && t.expires > Date.now() + 30000 ? t : null;
  } catch { return null; }
}
export const hadToken = p => !!localStorage.getItem(key(p)); // 期限切れも含む
export function dropToken(p) { localStorage.removeItem(key(p)); emit(p); }
export function expireToken(p) {
  try {
    const t = JSON.parse(localStorage.getItem(key(p)));
    if (t) { t.expires = 0; localStorage.setItem(key(p), JSON.stringify(t)); emit(p); }
  } catch {}
}
export function patchToken(p, extra) {
  const t = getToken(p);
  if (t) localStorage.setItem(key(p), JSON.stringify({ ...t, ...extra }));
}

export function login(p) {
  const clientId = cfg(p === 'tw' ? 'twitchClientId' : 'googleClientId');
  if (!clientId) {
    document.getElementById('advanced').open = true;
    const d = document.getElementById('dlgSettings');
    if (!d.open) d.showModal();
    document.getElementById(p === 'tw' ? 'cfgTw' : 'cfgGo').focus();
    toast(`先に${NAME[p]}のクライアントIDを設定してください`);
    return;
  }
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const state = p + '.' + [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'token', state });
  if (p === 'tw') q.set('scope', 'user:read:follows chat:read chat:edit');
  else q.set('scope', 'https://www.googleapis.com/auth/youtube.force-ssl');
  const url = (p === 'tw' ? 'https://id.twitch.tv/oauth2/authorize?' : 'https://accounts.google.com/o/oauth2/v2/auth?') + q;
  const start = popup => localStorage.setItem('futamado.oauth', JSON.stringify({ state, popup, at: Date.now() }));
  // 別タブで開けば、見ている配信は止まらない。ホーム画面アプリでは同じ画面で遷移する
  start(!standalone);
  if (standalone || !window.open(url, '_blank')) { start(false); location.href = url; }
}

export function logout(p) {
  const t = getToken(p);
  if (t) {
    const body = p === 'tw'
      ? new URLSearchParams({ client_id: cfg('twitchClientId'), token: t.token })
      : new URLSearchParams({ token: t.token });
    fetch(p === 'tw' ? 'https://id.twitch.tv/oauth2/revoke' : 'https://oauth2.googleapis.com/revoke', { method: 'POST', mode: 'no-cors', body }).catch(() => {});
  }
  dropToken(p);
}

addEventListener('storage', e => {
  const m = /^futamado\.token\.(tw|yt)$/.exec(e.key || '');
  if (m) emit(m[1]);
});
