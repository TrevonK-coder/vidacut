// Moving an edit between Vidacut and other software.
//  - OpenTimelineIO (.otio): every track (main, B-roll, voice, music). DaVinci Resolve imports it
//    (File > Import > Timeline), and Premiere Pro / Final Cut can through OTIO's adapters.
//  - CMX3600 EDL (.edl): the main track, the oldest format every editor reads.
//  - Vidacut project JSON (.vidacut.json): the whole edit, to hand to a script, another person or Claude.
// The files hold the edit only; the media is matched by file name when the other app relinks it.
import * as T from './timeline.js';

const FPS = 30;
const frames = s => Math.round(s * FPS);
const tc = s => {
  let f = frames(s);
  const h = Math.floor(f / (3600 * FPS)); f -= h * 3600 * FPS;
  const m = Math.floor(f / (60 * FPS)); f -= m * 60 * FPS;
  const sec = Math.floor(f / FPS); f -= sec * FPS;
  return [h, m, sec, f].map(n => String(n).padStart(2, '0')).join(':');
};
const reel = name => (String(name).replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8) || 'AX');

/** CMX3600 EDL of the main track (speed changes as M2 lines, file names as comments). */
export function toEDL(p) {
  p = T.upgrade(p);
  const name = id => p.media.find(m => m.id === id)?.name || 'missing';
  const out = [`TITLE: ${String(p.name).replace(/[^\w .-]/g, '').slice(0, 60) || 'Vidacut edit'}`, 'FCM: NON-DROP FRAME', ''];
  const starts = T.clipStarts(p);
  p.clips.forEach((c, i) => {
    const n = String(i + 1).padStart(3, '0'), len = T.clipLen(c);
    const srcOut = c.in + len * (c.speed || 1);
    out.push(`${n}  ${reel(name(c.mediaId)).padEnd(8)} ${c.volume > 0 ? 'AA/V' : 'V   '}  C        ${tc(c.in)} ${tc(srcOut)} ${tc(starts[i])} ${tc(starts[i] + len)}`);
    if ((c.speed || 1) !== 1) out.push(`M2   ${reel(name(c.mediaId)).padEnd(8)} ${(FPS * c.speed).toFixed(1).padStart(5)}                ${tc(c.in)}`);
    out.push(`* FROM CLIP NAME: ${name(c.mediaId)}`, '');
  });
  return out.join('\n');
}

const rt = s => ({ OTIO_SCHEMA: 'RationalTime.1', rate: FPS, value: frames(s) });
const range = (start, dur) => ({ OTIO_SCHEMA: 'TimeRange.1', start_time: rt(start), duration: rt(dur) });
const gap = dur => ({ OTIO_SCHEMA: 'Gap.1', name: '', source_range: range(0, dur), effects: [], markers: [], metadata: {} });
const clip = (label, file, start, dur, extra = {}) => ({
  OTIO_SCHEMA: 'Clip.1', name: label, source_range: range(start, dur), effects: extra.effects || [], markers: [], metadata: { vidacut: extra.meta || {} },
  media_reference: { OTIO_SCHEMA: 'ExternalReference.1', target_url: file, available_range: null, metadata: {} },
});
const track = (name, kind, children) => ({ OTIO_SCHEMA: 'Track.1', name, kind, children, effects: [], markers: [], metadata: {}, source_range: null });

// Items placed at absolute times become clips with gaps between them.
function placed(items, nameOf) {
  const kids = []; let t = 0;
  for (const x of [...items].sort((a, b) => a.start - b.start)) {
    if (x.start < t - 1e-3) continue; // overlapping items can't share one OTIO track; the first wins
    if (x.start - t > 1 / FPS) kids.push(gap(x.start - t));
    kids.push(clip(nameOf(x.mediaId), nameOf(x.mediaId), x.in, T.itemLen(x), { meta: { id: x.id, volume: x.volume, mode: x.mode } }));
    t = x.start + T.itemLen(x);
  }
  return kids;
}

/** OpenTimelineIO JSON: main video, B-roll, voice / sound and music as separate tracks, markers on the timeline. */
export function toOTIO(p) {
  p = T.upgrade(p);
  const nameOf = id => p.media.find(m => m.id === id)?.name || 'missing';
  const main = p.clips.map(c => clip(nameOf(c.mediaId), nameOf(c.mediaId), c.in, T.clipLen(c) * (c.speed || 1), {
    effects: (c.speed || 1) !== 1 ? [{ OTIO_SCHEMA: 'LinearTimeWarp.1', name: 'speed', effect_name: 'LinearTimeWarp', time_scalar: c.speed, metadata: {} }] : [],
    meta: { id: c.id, volume: c.volume, zoom: c.zoom, look: c.look, transition: c.trans },
  }));
  const tracks = [track('Main', 'Video', main)];
  if (p.overlays.length) tracks.push(track('B-roll', 'Video', placed(p.overlays, nameOf)));
  if (p.audios.length) tracks.push(track('Voice', 'Audio', placed(p.audios, nameOf)));
  if (p.music) {
    const total = T.totalLen(p), m = p.media.find(x => x.id === p.music.mediaId);
    tracks.push(track('Music', 'Audio', [clip(nameOf(p.music.mediaId), nameOf(p.music.mediaId), 0, Math.min(total, m?.duration || total), { meta: { volume: p.music.volume } })]));
  }
  return JSON.stringify({
    OTIO_SCHEMA: 'Timeline.1', name: p.name, global_start_time: null,
    metadata: { vidacut: { formatId: p.formatId, kitId: p.kitId, texts: p.texts, endCard: p.endCard } },
    tracks: {
      OTIO_SCHEMA: 'Stack.1', name: 'tracks', children: tracks, effects: [], metadata: {}, source_range: null,
      markers: p.markers.map(k => ({ OTIO_SCHEMA: 'Marker.2', name: k.label || 'Marker', color: 'RED', marked_range: range(k.t, 0), comment: k.label || '', metadata: {} })),
    },
  }, null, 2);
}

/** The whole edit as JSON (no video inside; media is listed by name). */
export const toJSON = p => JSON.stringify({ vidacut: 2, project: T.serialise(T.upgrade(p)) }, null, 2);

/** Reads a .vidacut.json (or a bare project object). Throws with a plain reason if it isn't one. */
export function fromJSON(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('That file is not JSON.'); }
  const p = data?.project || data;
  if (!p || !Array.isArray(p.clips) || !Array.isArray(p.media)) throw new Error('That JSON is not a Vidacut edit (it needs media and clips).');
  return T.withId({ ...T.emptyProject(), ...p, id: T.newId('p') });
}

/** Saves text as a file download. */
export function download(text, filename, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
