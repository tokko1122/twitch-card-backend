// YouTube / Twitch プレーヤーを同じ操作で扱うための薄い包み
import { h } from './store.js?v=4';

const scripts = {};
function load(src, ready) {
  return scripts[src] ||= new Promise((ok, ng) => {
    const s = h('script', { src, onerror: () => { delete scripts[src]; s.remove(); ng(new Error('load')); } });
    ready(ok, s);
    document.head.append(s);
  });
}
const loadYT = () => load('https://www.youtube.com/iframe_api', ok => { window.onYouTubeIframeAPIReady = ok; });
const loadTW = () => load('https://player.twitch.tv/js/embed/v1.js', (ok, s) => { s.onload = ok; });

// 不具合を調べるための記録。端末の中だけに残り、設定の「不具合の記録をコピー」で取り出せる
export const log = [];
export function record(...a) {
  log.push([new Date().toTimeString().slice(0, 8), ...a].join(' '));
  if (log.length > 300) log.shift();
}
const seen = new WeakMap();
addEventListener('message', e => {
  if (e.origin !== 'https://player.twitch.tv' || !e.data?.eventName || !e.source) return;
  const { eventName, params = {} } = e.data, i = [...document.querySelectorAll('.slot')].findIndex(s => s.querySelector('iframe')?.contentWindow === e.source) + 1;
  if (eventName !== 'UPDATE_STATE') return record(i, 'tw', eventName, params.code || '', params.message || '');
  const k = [params.playback, params.muted ? '消音' : '音あり', params.stats?.videoStats?.videoResolution].join(' ');
  if (seen.get(e.source) !== k) { seen.set(e.source, k); record(i, 'tw', k); }
});

// 戻り値: {setMuted, isMuted, isPlaying, play, destroy}
// cb: onPlaying(), onVideo(videoId), onError(文章)
export async function createPlayer(host, slot, cb) {
  let dead = false;
  const box = h('div');
  host.replaceChildren(box);
  const base = { destroy() { dead = true; host.replaceChildren(); }, get dead() { return dead; } };

  if (slot.platform === 'tw') {
    await loadTW();
    if (host.firstChild !== box) return null; // 読み込み中に別の配信へ変わった
    const p = new Twitch.Player(box, {
      channel: slot.id, parent: [location.hostname], width: '100%', height: '100%', muted: true, autoplay: true, playsinline: true,
    });
    p.addEventListener(Twitch.Player.PLAYING, () => dead || cb.onPlaying());
    return Object.assign(base, {
      setMuted: m => { record('命令', slot.id, m ? '消音' : '音声オン'); p.setMuted(m); },
      isMuted: () => p.getMuted(), isPlaying: () => ['Playing', 'Buffering'].includes(p.getPlayerState().playback),
      play: () => { record('命令', slot.id, '再生'); p.play(); },
    });
  }

  await loadYT();
  if (host.firstChild !== box) return null;
  const q = new URLSearchParams({ autoplay: 1, mute: 1, playsinline: 1, rel: 0, enablejsapi: 1, origin: location.origin });
  if (!slot.videoId) q.set('channel', slot.id);
  const frame = h('iframe', {
    src: `https://www.youtube.com/embed/${slot.videoId ? encodeURIComponent(slot.videoId) : 'live_stream'}?${q}`,
    allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowFullscreen: true, title: 'YouTubeの配信',
    referrerPolicy: 'strict-origin-when-cross-origin',
  });
  box.append(frame);
  let ready = false, known = slot.videoId;
  const learn = () => {
    const d = p.getVideoData?.();
    if (d?.video_id && d.video_id !== known) { known = d.video_id; cb.onVideo(known); }
    if (d?.author || d?.title) cb.onInfo?.(d);
  };
  const p = new YT.Player(frame, {
    events: {
      onReady: () => { if (dead) return; ready = true; learn(); p.mute(); p.playVideo(); },
      onStateChange: e => { if (dead) return; record('yt', '状態', e.data, p.isMuted() ? '消音' : '音あり'); learn(); if (e.data === 1) cb.onPlaying(); },
      onError: e => {
        if (dead) return;
        cb.onError([101, 150].includes(e.data) ? 'この配信は埋め込み再生が許可されていません' : '再生できませんでした。配信が終わっているかもしれません');
      },
    },
  });
  return Object.assign(base, {
    setMuted: m => { if (ready) m ? p.mute() : (p.unMute(), p.getVolume() === 0 && p.setVolume(100)); },
    isMuted: () => !ready || p.isMuted(),
    isPlaying: () => ready && [1, 3].includes(p.getPlayerState()),
    play: () => ready && p.playVideo(),
  });
}
