// The edit itself, as data. Both ways of editing in Vidacut share it:
// the AI plan opens as a timeline, the timeline editor changes it, and the renderer turns it into an MP4.
// Everything here is pure (no DOM, no React), so it can be tested on its own.
//
// project = {
//   version: 1, name, formatId: '9:16' | '1:1' | '16:9', kitId,      // kitId picks the caption font and colours
//   look: { ...effectsProcessor settings },                             // colour grade for the whole edit
//   media: [{ id, name, duration, thumb, kind: 'video' | 'audio' }],   // the bin; Files are kept beside it, by id
//   clips: [{ id, mediaId, in, out, speed, volume }],                   // the main track, in play order
//   texts: [{ id, text, start, end, pos, style, size, hook }],          // on the timeline, in seconds
//   music: { mediaId, volume, fadeOut } | null,
//   endCard: { title, sub, dur } | null,
// }

export const MIN_CLIP = 0.2;      // shortest clip the editor allows, in seconds of output
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
export const TEXT_POS = ['auto', 'top', 'center', 'lower'];   // 'auto' follows the kit
export const TEXT_STYLES = ['auto', 'box', 'outline'];
export const TEXT_SIZES = ['sm', 'md', 'lg'];

let seq = 0;
export const newId = (p = 'x') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
const r3 = n => Math.round(n * 1000) / 1000;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export function emptyProject({ name = 'Untitled edit', formatId = '9:16', kitId = 'punchy', look = {} } = {}) {
  return { version: 1, id: newId('p'), name, formatId, kitId, look, media: [], clips: [], texts: [], music: null, endCard: null };
}

/** Older saved edits have no id; give them one so they can be saved to the account. */
export const withId = p => (p.id ? p : { ...p, id: newId('p') });

/** Bin items the edit uses (clips and music) that have no file on this device. */
export function missingMedia(p, hasFile) {
  const used = new Set([...p.clips.map(c => c.mediaId), p.music?.mediaId].filter(Boolean));
  return p.media.filter(m => used.has(m.id) && !hasFile(m.id));
}

/**
 * Matches files the person adds to bin items that lost their file (an edit opened on another device).
 * A file matches by name and kind, and for video by length too (within half a second).
 * Returns { p, files, rest }: the project with thumbnails filled in, files keyed by the old ids, and the unmatched items.
 */
export function relink(p, items, itemFiles, hasFile) {
  const open = missingMedia(p, hasFile);
  const files = {}, rest = [];
  let media = p.media;
  for (const it of items) {
    const m = open.find(x => !files[x.id] && x.kind === it.kind && x.name === it.name
      && (it.kind === 'audio' || !(x.duration > 0) || Math.abs(x.duration - it.duration) < 0.5));
    if (!m) { rest.push(it); continue; }
    files[m.id] = itemFiles[it.id];
    media = media.map(x => (x.id === m.id ? { ...x, thumb: it.thumb || x.thumb, duration: x.duration || it.duration } : x));
  }
  return { p: media === p.media ? p : { ...p, media }, files, rest };
}

/** Seconds a clip lasts on the timeline (after speed). */
export const clipLen = c => (c.out - c.in) / (c.speed || 1);

/** Start time of each clip on the timeline. */
export function clipStarts(p) {
  const out = []; let t = 0;
  for (const c of p.clips) { out.push(t); t += clipLen(c); }
  return out;
}

export const clipsLen = p => p.clips.reduce((a, c) => a + clipLen(c), 0);
export const totalLen = p => r3(clipsLen(p) + (p.endCard?.dur || 0));

/** Which clip plays at time t, and where in its source file. Past the clips: { endCard: true } or null. */
export function locate(p, t) {
  let at = 0;
  for (let i = 0; i < p.clips.length; i++) {
    const c = p.clips[i], len = clipLen(c);
    if (t < at + len - 1e-6) {
      const offset = Math.max(0, t - at);
      return { index: i, clip: c, at, offset, source: c.in + offset * (c.speed || 1) };
    }
    at += len;
  }
  if (p.endCard && t < at + p.endCard.dur) return { endCard: true, at };
  return null;
}

const mediaOf = (p, id) => p.media.find(m => m.id === id);

// ── Media ─────────────────────────────────────────────────────────────────────

/** Adds files' info to the bin. Video goes on the end of the main track; one audio file becomes the music. */
export function addMedia(p, items) {
  const media = [...p.media], clips = [...p.clips];
  let music = p.music;
  for (const m of items) {
    media.push(m);
    if (m.kind === 'audio') music = { mediaId: m.id, volume: 0.8, fadeOut: 1.2 };
    else if (m.duration > MIN_CLIP) clips.push({ id: newId('c'), mediaId: m.id, in: 0, out: r3(m.duration), speed: 1, volume: 1 });
  }
  return { ...p, media, clips, music };
}

/** Puts a clip of a bin item on the main track (at the end, or after index). */
export function insertFromBin(p, mediaId, afterIndex = p.clips.length - 1) {
  const m = mediaOf(p, mediaId);
  if (!m || m.kind === 'audio' || !(m.duration > MIN_CLIP)) return p;
  const clips = [...p.clips];
  clips.splice(afterIndex + 1, 0, { id: newId('c'), mediaId, in: 0, out: r3(m.duration), speed: 1, volume: p.music ? 0 : 1 });
  return { ...p, clips };
}

// ── Clip edits ───────────────────────────────────────────────────────────────

/** Cuts the clip under time t in two. Returns the project unchanged if t is too close to an edge. */
export function splitAt(p, t) {
  const hit = locate(p, t);
  if (!hit || hit.endCard) return p;
  const { index, clip, offset } = hit;
  if (offset < MIN_CLIP || clipLen(clip) - offset < MIN_CLIP) return p;
  const cut = r3(hit.source);
  const a = { ...clip, out: cut };
  const b = { ...clip, id: newId('c'), in: cut };
  const clips = [...p.clips]; clips.splice(index, 1, a, b);
  return { ...p, clips };
}

/** Removes a clip; later clips move up to close the gap (ripple delete), and text moves with them. */
export function removeClip(p, id) {
  const i = p.clips.findIndex(c => c.id === id);
  if (i < 0) return p;
  const start = clipStarts(p)[i], len = clipLen(p.clips[i]);
  const texts = shiftTexts(p.texts, start, len);
  return { ...p, clips: p.clips.filter(c => c.id !== id), texts };
}

// Text fully inside the removed span goes; text after it moves earlier; text across it is shortened.
function shiftTexts(texts, start, len) {
  const end = start + len;
  return texts.flatMap(t => {
    if (t.start >= start && t.end <= end) return [];
    if (t.start >= end) return [{ ...t, start: r3(t.start - len), end: r3(t.end - len) }];
    if (t.end <= start) return [t];
    const s = t.start < start ? t.start : start;
    const e = t.end > end ? t.end - len : start;
    return e - s >= MIN_CLIP ? [{ ...t, start: r3(s), end: r3(e) }] : [];
  });
}

export function duplicateClip(p, id) {
  const i = p.clips.findIndex(c => c.id === id);
  if (i < 0) return p;
  const clips = [...p.clips]; clips.splice(i + 1, 0, { ...p.clips[i], id: newId('c') });
  return { ...p, clips };
}

export function moveClip(p, from, to) {
  if (from === to || from < 0 || to < 0 || from >= p.clips.length || to >= p.clips.length) return p;
  const clips = [...p.clips]; const [c] = clips.splice(from, 1); clips.splice(to, 0, c);
  return { ...p, clips };
}

export function updateClip(p, id, patch) {
  return { ...p, clips: p.clips.map(c => (c.id === id ? normaliseClip({ ...c, ...patch }, mediaOf(p, c.mediaId)) : c)) };
}

function normaliseClip(c, m) {
  const max = m?.duration || Math.max(c.out, c.in);  // 0 or missing means the length is unknown
  const speed = SPEEDS.includes(c.speed) ? c.speed : 1;
  let inn = clamp(c.in, 0, max), out = clamp(c.out, 0, max);
  if (out - inn < MIN_CLIP * speed) out = Math.min(max, inn + MIN_CLIP * speed);
  if (out - inn < MIN_CLIP * speed) inn = Math.max(0, out - MIN_CLIP * speed);
  return { ...c, in: r3(inn), out: r3(out), speed, volume: clamp(Number(c.volume) || 0, 0, 2) };
}

/** Drag a clip's left edge: delta in timeline seconds (positive trims footage off the start). */
export function trimStart(p, id, delta) {
  const c = p.clips.find(x => x.id === id);
  return c ? updateClip(p, id, { in: c.in + delta * (c.speed || 1) }) : p;
}

/** Drag a clip's right edge: delta in timeline seconds (negative trims footage off the end). */
export function trimEnd(p, id, delta) {
  const c = p.clips.find(x => x.id === id);
  return c ? updateClip(p, id, { out: c.out + delta * (c.speed || 1) }) : p;
}

// ── Text ─────────────────────────────────────────────────────────────────────

export function addText(p, { text = 'Your text', start = 0, dur = 2.5, pos = 'auto', style = 'auto', size = 'md' } = {}) {
  const total = Math.max(totalLen(p), MIN_CLIP);
  const s = clamp(start, 0, Math.max(0, total - MIN_CLIP));
  const t = { id: newId('t'), text, start: r3(s), end: r3(Math.min(total, s + dur)), pos, style, size };
  return { p: { ...p, texts: [...p.texts, t] }, id: t.id };
}

export function updateText(p, id, patch) {
  const total = totalLen(p);
  return {
    ...p,
    texts: p.texts.map(t => {
      if (t.id !== id) return t;
      const n = { ...t, ...patch };
      n.start = r3(clamp(n.start, 0, Math.max(0, total - MIN_CLIP)));
      n.end = r3(clamp(n.end, n.start + MIN_CLIP, Math.max(n.start + MIN_CLIP, total)));
      if (!TEXT_POS.includes(n.pos)) n.pos = 'auto';
      if (!TEXT_STYLES.includes(n.style)) n.style = 'auto';
      if (!TEXT_SIZES.includes(n.size)) n.size = 'md';
      n.text = String(n.text ?? '').slice(0, 200);
      return n;
    }),
  };
}

/** Moves a text block along the timeline, keeping its length. */
export function moveText(p, id, delta) {
  const t = p.texts.find(x => x.id === id);
  if (!t) return p;
  const len = t.end - t.start, total = totalLen(p);
  const start = clamp(t.start + delta, 0, Math.max(0, total - len));
  return updateText(p, id, { start, end: start + len });
}

export const removeText = (p, id) => ({ ...p, texts: p.texts.filter(t => t.id !== id) });
export const textsAt = (p, t) => p.texts.filter(x => t >= x.start && t < x.end);

// ── AI plan ⇄ timeline ───────────────────────────────────────────────────────

/**
 * Opens an AI edit plan (from planner.makePlan) as a timeline.
 * files: the same File list the plan indexes by seg.clip; infos: inspectClip results for them.
 * Captions become text blocks (consecutive shots with the same words become one block).
 */
export function fromPlan(plan, { files, infos = [], kitId, formatId, look = {}, music = null, musicInfo = null }) {
  let p = emptyProject({ name: plan.hook || 'AI edit', formatId, kitId, look });
  p.media = files.map((f, i) => ({ id: `m${i}`, name: f.name, duration: r3(infos[i]?.duration || 0), thumb: infos[i]?.thumb || null, kind: 'video' }));
  const hasMusic = !!music;
  p.clips = plan.segments.map(s => ({ id: newId('c'), mediaId: `m${s.clip}`, in: r3(s.start), out: r3(s.start + s.dur), speed: 1, volume: hasMusic ? 0 : 1 }));
  const starts = clipStarts(p), texts = [];
  plan.segments.forEach((s, i) => {
    if (!s.caption) return;
    const last = texts[texts.length - 1];
    const end = starts[i] + plan.segments[i].dur;
    if (last && last.text === s.caption && Math.abs(last.end - starts[i]) < 0.01) last.end = r3(end);
    else texts.push({ id: newId('t'), text: s.caption, start: r3(starts[i]), end: r3(end), pos: 'auto', style: 'auto', size: s.hook ? 'lg' : 'md', hook: !!s.hook });
  });
  p.texts = texts;
  if (music) {
    p.media.push({ id: 'music', name: music.name, duration: r3(musicInfo?.duration || 0), thumb: null, kind: 'audio' });
    p.music = { mediaId: 'music', volume: 1, fadeOut: 1.2 };
  }
  if (plan.endS) p.endCard = { title: plan.endTitle || '', sub: plan.endSub || '', dur: plan.endS };
  return p;
}

/**
 * What the renderer needs: shots with source times, the text that falls in each shot (in shot time),
 * the music and the end card. fileIndex maps a mediaId to its index in the files list passed to the renderer.
 */
export function toRenderPlan(p, fileIndex) {
  const starts = clipStarts(p);
  const segments = p.clips.map((c, i) => {
    const at = starts[i], len = clipLen(c);
    const texts = p.texts
      .filter(t => t.text.trim() && t.end > at + 1e-3 && t.start < at + len - 1e-3)
      .map(t => ({ ...t, from: r3(Math.max(0, t.start - at)), to: r3(Math.min(len, t.end - at)) }));
    return { clip: fileIndex(c.mediaId), start: c.in, dur: r3(len), speed: c.speed || 1, volume: c.volume ?? 1, at: r3(at), texts };
  });
  return {
    segments,
    endS: p.endCard?.dur || 0, endTitle: p.endCard?.title || '', endSub: p.endCard?.sub || '',
    total: totalLen(p),
    musicVolume: p.music?.volume ?? 1, musicFadeOut: p.music?.fadeOut ?? 1.2,
  };
}

/** Problems that would stop or spoil a render, in plain words. */
export function problems(p) {
  const out = [];
  if (!p.clips.length) out.push('Add at least one clip to the timeline.');
  const missing = p.clips.filter(c => !mediaOf(p, c.mediaId));
  if (missing.length) out.push(`${missing.length} clip${missing.length > 1 ? 's are' : ' is'} missing its file.`);
  if (totalLen(p) > 180) out.push('Edits over 3 minutes are slow to render in the browser. Try a shorter cut.');
  return out;
}

/** The project without anything that can't be saved as JSON (Files live beside it). */
export const serialise = p => JSON.parse(JSON.stringify(p));
