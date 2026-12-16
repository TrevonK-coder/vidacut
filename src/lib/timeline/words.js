/**
 * Editing by words. A transcript is stored per media file in source seconds:
 *   project.transcripts[mediaId] = { words: [{ w, s, e }], lang, model }
 * Everything here maps those words onto the timeline through the main clips (in, out, speed), so cutting,
 * trimming and reordering clips keeps the words, the captions and the cuts in step with no extra bookkeeping.
 */
import * as T from './timeline.js';

const r3 = n => Math.round(n * 1000) / 1000;
export const FILLERS = ['um', 'umm', 'uh', 'uhm', 'uhh', 'erm', 'er', 'ah', 'eh', 'hmm', 'mm', 'mhm'];
const bare = w => String(w).toLowerCase().replace(/[^a-z']/g, '');
export const isFiller = w => FILLERS.includes(bare(w));

/** Words heard on the main track, in play order, in timeline seconds. Each knows its clip and source time. */
export function timelineWords(p) {
  const out = [];
  const starts = T.clipStarts(p);
  p.clips.forEach((c, ci) => {
    const tr = p.transcripts?.[c.mediaId];
    if (!tr?.words?.length) return;
    const sp = c.speed || 1;
    for (const x of tr.words) {
      const mid = (x.s + x.e) / 2;
      if (mid < c.in || mid >= c.out) continue;
      const s = Math.max(x.s, c.in), e = Math.min(x.e, c.out);
      out.push({ w: x.w, t0: r3(starts[ci] + (s - c.in) / sp), t1: r3(starts[ci] + (e - c.in) / sp), clipId: c.id, s: x.s, e: x.e, filler: isFiller(x.w) });
    }
  });
  return out.map((x, i) => ({ ...x, i }));
}

/** Which main clips have no transcript yet (by media id, without repeats, photos left out). */
export function untranscribed(p) {
  const seen = new Set();
  return p.clips.map(c => c.mediaId).filter(id => {
    if (seen.has(id)) return false; seen.add(id);
    const m = p.media.find(x => x.id === id);
    return m && m.kind !== 'image' && !p.transcripts?.[id];
  });
}

/** Merges overlapping or touching [a, b] ranges. */
export function mergeRanges(list, join = 0.02) {
  const xs = list.filter(([a, b]) => b > a).map(([a, b]) => [a, b]).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const r of xs) {
    const last = out.at(-1);
    if (last && r[0] <= last[1] + join) last[1] = Math.max(last[1], r[1]);
    else out.push(r);
  }
  return out;
}

/** Cuts timeline ranges out of the main track (ripple), last first so earlier positions stay valid. */
export function cutRanges(p, ranges) {
  let q = p, cut = 0;
  for (const [a, b] of mergeRanges(ranges).reverse()) {
    const before = T.clipsLen(q);
    q = T.deleteRange(q, a, b);
    cut += before - T.clipsLen(q);
  }
  return { p: q, cut: r3(cut) };
}

/**
 * Deletes words by index (from timelineWords). The cut takes the word and the gap up to the next word, so the
 * sentence closes up the way a person would cut it by hand.
 */
export function cutWords(p, indexes) {
  const words = timelineWords(p);
  const pick = new Set(indexes);
  const ranges = [];
  words.forEach((x, i) => {
    if (!pick.has(i)) return;
    const prev = words[i - 1], next = words[i + 1];
    const a = prev && prev.clipId === x.clipId && !pick.has(i - 1) ? Math.max(prev.t1, x.t0 - 0.06) : x.t0 - 0.02;
    const b = next && next.clipId === x.clipId ? next.t0 - 0.02 : x.t1 + 0.04;
    ranges.push([Math.max(0, a), Math.max(a, b)]);
  });
  return cutRanges(p, ranges);
}

/**
 * Finds dead air and filler words on clips that have a transcript.
 * gap: pauses longer than this are cut down; keep: how much pause is left on each side of a cut.
 * Returns timeline ranges and the seconds they add up to.
 */
export function deadAir(p, { gap = 0.45, keep = 0.12, fillers = true } = {}) {
  const words = timelineWords(p);
  const starts = T.clipStarts(p);
  const ranges = [];
  p.clips.forEach((c, ci) => {
    const ws = words.filter(x => x.clipId === c.id && !(fillers && x.filler));
    if (!ws.length) return;
    const a0 = starts[ci], a1 = a0 + T.clipLen(c);
    const edges = [a0 - keep, ...ws.flatMap(x => [x.t0, x.t1]), a1 + keep];
    for (let k = 0; k < edges.length; k += 2) {
      const from = edges[k] + keep, to = edges[k + 1] - keep;
      if (to - from >= Math.max(0.2, gap - 2 * keep) && edges[k + 1] - edges[k] >= gap) ranges.push([r3(from), r3(to)]);
    }
  });
  const merged = mergeRanges(ranges);
  return { ranges: merged, seconds: r3(merged.reduce((s, [a, b]) => s + b - a, 0)), fillers: words.filter(x => x.filler).length };
}

/** Punch in on every other shot after jump cuts, the classic talking-head trick that hides the jump. */
export function punchAlternate(p, clipIds) {
  const want = new Set(clipIds);
  let k = 0;
  return { ...p, clips: p.clips.map(c => {
    if (!want.has(c.id)) return c;
    k++;
    return k % 2 === 0 ? { ...c, zoom: { from: { s: 1.12, x: 0, y: -0.1 }, to: { s: 1.12, x: 0, y: -0.1 } } } : c;
  }) };
}

// ── Captions from speech ────────────────────────────────────────────────────────
export const CAPTION_STYLES = ['karaoke', 'pop', 'box', 'reveal'];
export const CAPTION_DEFAULT = { on: true, style: 'karaoke', pos: 'lower', size: 'md', words: 3, caps: null };

/**
 * Groups the spoken words into short caption lines (cues), the way Reels captions read:
 * at most `words` per line, a new line after a pause or the end of a sentence.
 * Each cue: { t0, t1, words: [{ w, t0, t1 }] } in timeline seconds; a cue stays up until the next one (max +0.6s).
 */
export function captionCues(p, opts = {}) {
  const o = { ...CAPTION_DEFAULT, ...(p.captions || {}), ...opts };
  // after: no captions for words said before this time, while the hook title at the start already shows them.
  const after = o.after && p.texts?.some(t => t.hook && t.start < 0.05 && t.end >= o.after - 0.05) ? o.after : 0;
  const words = timelineWords(p).filter(x => !after || x.t0 >= after - 0.01);
  const cues = [];
  let cur = null;
  for (const x of words) {
    const gapBefore = cur ? x.t0 - cur.words.at(-1).t1 : 0;
    if (!cur || cur.words.length >= o.words || gapBefore > 0.5 || /[.!?]$/.test(cur.words.at(-1).w)) {
      cur = { words: [] }; cues.push(cur);
    }
    cur.words.push({ w: String(x.w).trim(), t0: x.t0, t1: x.t1 });
  }
  const end = T.clipsLen(p);
  cues.forEach((c, i) => {
    c.t0 = c.words[0].t0;
    const next = cues[i + 1]?.words[0].t0 ?? end;
    c.t1 = r3(Math.min(next, c.words.at(-1).t1 + 0.6, end));
  });
  return cues.filter(c => c.t1 - c.t0 > 0.05);
}

/** The cue on screen at time t, with the index of the word being said (-1 between words). */
export function cueAt(cues, t) {
  const c = cues.find(x => t >= x.t0 && t < x.t1);
  if (!c) return null;
  let k = -1;
  c.words.forEach((x, i) => { if (t >= x.t0) k = i; });
  return { cue: c, word: k };
}

/** Plain transcript of the edit, for Claude and the Code panel: "[3.20] words…" per line. */
export function transcriptText(p, { from = 0, to = Infinity } = {}) {
  const lines = [];
  for (const c of captionCues(p, { words: 12, after: 0 })) {
    if (c.t1 < from || c.t0 > to) continue;
    lines.push(`[${c.t0.toFixed(2)}–${c.t1.toFixed(2)}] ${c.words.map(x => x.w).join(' ')}`);
  }
  return lines.join('\n');
}

/** The words for Claude: "n:word@t" in play order, a line per spoken phrase; fillers marked with *. */
export function transcriptForAI(p, { from = -Infinity, to = Infinity } = {}) {
  const words = timelineWords(p);
  if (!words.length) return untranscribed(p).length ? 'No transcript yet. Ask the person to press "Write out the speech" in the Words tab.' : 'There is no speech in this edit.';
  const lines = [];
  let line = [];
  words.forEach((x, i) => {
    if (x.t1 < from || x.t0 > to) return;
    const prev = words[i - 1];
    if (line.length && (x.t0 - prev.t1 > 0.5 || /[.!?]$/.test(prev.w))) { lines.push(line.join(' ')); line = []; }
    line.push(`${i}:${x.filler ? '*' : ''}${x.w}@${x.t0.toFixed(2)}`);
  });
  if (line.length) lines.push(line.join(' '));
  const missing = untranscribed(p).length;
  return `${words.length} words, ${T.clipsLen(p).toFixed(2)}s on the main track.${missing ? ` ${missing} clip(s) are not transcribed.` : ''}\n${lines.join('\n')}`;
}
