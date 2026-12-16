/**
 * Smart edits from the speech: Tighten (retakes, doubled words, ums and long pauses in one pass),
 * auto punch-ins on the lines that are stressed, and finding the best part for a Short.
 * Pure functions over the project (see words.js for how words map onto the timeline).
 *
 * The rules follow how editors cut talking video:
 *  - a retake keeps the LAST take; when unsure, keep it (over-cutting is worse than under-cutting);
 *  - a cut never splits a word and leaves a little air (0.12 s) next to the words on each side;
 *  - pauses are measured AFTER the word cuts, so two short pauses joined by a cut can't become one long gap;
 *  - a punch-in lasts 2 to 6 s, about one every 20 s at most, and holds (no drifting).
 */
import * as T from './timeline.js';
import * as W from './words.js';

const r3 = n => Math.round(n * 1000) / 1000;
const bare = w => String(w).toLowerCase().replace(/[^a-z0-9']/g, '');
const ends = w => /[.!?]["')\]]?$/.test(String(w).trim());

export const PACES = { natural: 0.8, fast: 0.5, faster: 0.3 };
export const AIR = 0.12;
// Doubles that are real English ("had had", "that that") are left alone.
const OK_DOUBLES = new Set(['had', 'that', 'very', 'so', 'no', 'yeah', 'ha', 'bye', 'really', 'go', 'knock', 'tut', 'bla', 'blah', 'well', 'hey', 'yes', 'now', 'one', 'pa', 'ma', 'na']);
// Spoken asks for another take. The cut runs from the start of that sentence to the end of the ask.
const RETAKE_CUES = [
  ['let', 'me', 'start', 'over'], ['let', 'me', 'start', 'again'], ['let', 'me', 'do', 'that', 'again'], ['let', 'me', 'try', 'that', 'again'],
  ['let', 'me', 'redo', 'that'], ['start', 'over'], ['one', 'more', 'time'], ['take', 'two'], ['from', 'the', 'top'], ['let', 'me', 'say', 'that', 'again'],
];

/** Spoken sentences in play order: { i0, i1 (word indexes, inclusive), t0, t1, text }. */
export function sentences(words) {
  const out = [];
  let cur = null;
  words.forEach((x, i) => {
    const prev = words[i - 1];
    if (!cur || x.t0 - prev.t1 > 0.6 || ends(prev.w)) { cur = { i0: i, i1: i }; out.push(cur); }
    cur.i1 = i;
  });
  return out.map(s => ({ ...s, t0: words[s.i0].t0, t1: words[s.i1].t1, text: words.slice(s.i0, s.i1 + 1).map(x => x.w).join(' ') }));
}

const same = (words, a, b, n) => {
  for (let k = 0; k < n; k++) if (!words[a + k] || !words[b + k] || bare(words[a + k].w) !== bare(words[b + k].w) || !bare(words[a + k].w)) return false;
  return true;
};
const sentenceEndInside = (words, a, b) => { for (let k = a; k < b; k++) if (ends(words[k].w)) return true; return false; };

/**
 * Recording mistakes, found from the words alone (no AI): each { a, b, reason } is an inclusive word range to cut.
 *  - Doubled word: "the the" (also across an um: "the, uh, the").
 *  - Restart / retake: the same opening words said again a moment later; the first try goes.
 *  - Asked for a retake: "let me start over" and the sentence it was said in.
 */
export function findMistakes(p, words = W.timelineWords(p)) {
  const found = [];
  const taken = new Set();
  const add = (a, b, reason) => {
    if (b < a) return;
    for (let k = a; k <= b; k++) if (taken.has(k)) return;
    if (words[b].t1 - words[a].t0 < 0.1) return;
    for (let k = a; k <= b; k++) taken.add(k);
    found.push({ a, b, reason });
  };

  // 1. Asked for a retake.
  words.forEach((x, i) => {
    for (const cue of RETAKE_CUES) {
      if (!cue.every((c, k) => words[i + k] && bare(words[i + k].w) === c)) continue;
      let a = i;
      while (a > 0 && words[a - 1].clipId === x.clipId && !ends(words[a - 1].w) && words[a].t0 - words[a - 1].t1 < 0.8 && i - a < 25) a--;
      add(a, i + cue.length - 1, 'Asked for a retake');
      break;
    }
  });

  // 2. Restarts and retakes: the same run of words again soon after; keep the last take.
  for (let i = 0; i < words.length; i++) {
    if (taken.has(i) || words[i].filler) continue;
    let best = null;
    for (let j = i + 1; j < words.length && words[j].t0 - words[i].t0 <= 25; j++) {
      if (words[j].clipId !== words[i].clipId) break;
      let n = 0;
      while (same(words, i + n, j + n, 1) && i + n < j) n++;
      if (!n) continue;
      const between = j - i - n;          // words of the first take that were not repeated (the abandoned part)
      const quick = words[j].t0 - words[i].t0 <= 6;
      const hasUm = words.slice(i, j).some(x => x.filler);
      let ok = false;
      if (n === 1) ok = quick && hasUm && j - i <= 4;                                       // "to just, uh, to get"
      else if (n >= 5) ok = between <= 40;                                                   // a whole line said again
      else ok = quick && between <= 5 && !sentenceEndInside(words, i, j - 1) && (n >= 3 || hasUm || words[j].t0 - words[j - 1].t1 > 0.25);
      if (ok && (!best || n > best.n)) best = { j, n };
    }
    if (best) {
      // "Here is a … here is a video": the first take goes, the full second take stays.
      add(i, best.j - 1, best.n >= 5 ? 'Said the line again' : 'False start');
      i = best.j - 1;
    }
  }

  // 3. Doubled words, ignoring ums in between ("the the", "I, um, I").
  const spoken = words.map((x, i) => i).filter(i => !words[i].filler);
  for (let k = 1; k < spoken.length; k++) {
    const i = spoken[k - 1], j = spoken[k];
    const w = bare(words[i].w);
    if (!w || w !== bare(words[j].w) || OK_DOUBLES.has(w) || words[i].clipId !== words[j].clipId) continue;
    if (words[j].t0 - words[i].t1 > 1.2 || ends(words[i].w)) continue;
    add(i, j - 1, 'Doubled word');
  }
  return found.sort((x, y) => x.a - y.a);
}

/**
 * Plans a Tighten pass. Returns the findings (each can be skipped by id) and the timeline ranges to cut.
 *   opts: { pace: natural|fast|faster, mistakes, fillers, pauses (booleans), skip: [ids] }
 *   items: [{ id, kind: mistake|filler|pause, reason, t0, t1, words: [indexes], text }]
 */
export function tightenPlan(p, { pace = 'natural', mistakes = true, fillers = true, pauses = true, skip = [] } = {}) {
  const words = W.timelineWords(p);
  const off = new Set(skip);
  const items = [];
  const drop = new Set();
  if (mistakes) for (const m of findMistakes(p, words)) {
    const id = `m${m.a}-${m.b}`;
    const ids = []; for (let k = m.a; k <= m.b; k++) ids.push(k);
    items.push({ id, kind: 'mistake', reason: m.reason, t0: words[m.a].t0, t1: words[m.b].t1, words: ids, text: ids.map(k => words[k].w).join(' ') });
    if (!off.has(id)) ids.forEach(k => drop.add(k));
  }
  if (fillers) words.forEach((x, i) => {
    if (!x.filler || drop.has(i)) return;
    const id = `f${i}`;
    items.push({ id, kind: 'filler', reason: 'Um / uh', t0: x.t0, t1: x.t1, words: [i], text: x.w });
    if (!off.has(id)) drop.add(i);
  });

  const gap = PACES[pace] ?? PACES.natural;
  const usePauses = pauses && !off.has('pauses');
  const starts = T.clipStarts(p);
  const ranges = [];
  let pauseSecs = 0, pauseCount = 0;
  p.clips.forEach((c, ci) => {
    const all = words.filter(x => x.clipId === c.id);
    if (!all.length) return;
    const a0 = starts[ci], a1 = a0 + T.clipLen(c);
    const kept = all.filter(x => !drop.has(x.i));
    // Edges: everything between kept words that is a dropped word, or a pause over the pace.
    const edges = [{ t1: a0, edge: true }, ...kept, { t0: a1, edge: true }];
    for (let k = 1; k < edges.length; k++) {
      const L = edges[k - 1], R = edges[k];
      const from = L.t1, to = R.t0;
      const inside = all.filter(x => drop.has(x.i) && x.t0 >= from - 1e-3 && x.t1 <= to + 1e-3);
      const long = to - from > gap;
      if (inside.length) {
        let a, b;
        if (usePauses) {
          a = L.edge ? from : from + Math.min(AIR, Math.max(0, inside[0].t0 - from));
          b = R.edge ? to : to - Math.min(AIR, Math.max(0, to - inside.at(-1).t1));
        } else {
          a = L.edge ? inside[0].t0 - 0.02 : Math.max(from, inside[0].t0 - 0.06);
          b = R.edge ? inside.at(-1).t1 + 0.04 : to - 0.02;
        }
        if (b - a > 0.05) ranges.push([r3(Math.max(a0, a)), r3(Math.min(a1, b))]);
      } else if (usePauses && long) {
        const a = L.edge ? from : from + AIR, b = R.edge ? to : to - AIR;
        if (b - a >= 0.2) { ranges.push([r3(a), r3(b)]); pauseSecs += b - a; pauseCount++; }
      }
    }
  });
  if (pauses) items.push({ id: 'pauses', kind: 'pause', reason: `Pauses over ${gap}s`, t0: 0, t1: 0, words: [], text: `${pauseCount} pause${pauseCount === 1 ? '' : 's'}`, seconds: r3(pauseSecs), count: pauseCount });
  const merged = W.mergeRanges(ranges);
  // deleteRange ignores slivers under the shortest clip; count only what will really go.
  const real = merged.filter(([a, b]) => b - a >= T.MIN_CLIP);
  return { items: items.sort((x, y) => x.t0 - y.t0), ranges: real, seconds: r3(real.reduce((s, [a, b]) => s + b - a, 0)), drop: [...drop] };
}

/** Applies a Tighten plan. Returns { p, cut, plan }. */
export function tighten(p, opts) {
  const plan = tightenPlan(p, opts);
  if (!plan.ranges.length) return { p, cut: 0, plan };
  const { p: q, cut } = W.cutRanges(p, plan.ranges);
  return { p: q, cut, plan };
}

// ── Stress: how loud a stretch of speech is next to the speaker's usual level ─────────────────────────────

/** Average level of the source sound between s and e (seconds), from the waveform peaks. null without sound. */
function level(sound, s, e) {
  if (!sound?.peaks?.length) return null;
  const a = Math.max(0, Math.floor(s * sound.rate)), b = Math.min(sound.peaks.length, Math.ceil(e * sound.rate));
  if (b <= a) return null;
  let sum = 0; for (let k = a; k < b; k++) sum += sound.peaks[k];
  return sum / (b - a);
}

/** Each sentence with a stress score: louder than usual, an exclamation, a number, or a short punchy line. */
export function stressedLines(p, sound = {}) {
  const words = W.timelineWords(p);
  const lines = sentences(words);
  const clipById = Object.fromEntries(p.clips.map(c => [c.id, c]));
  const lv = lines.map(s => {
    const c = clipById[words[s.i0].clipId];
    return level(sound[c?.mediaId], words[s.i0].s, words[s.i1].e);
  });
  const known = lv.filter(x => x != null).sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : null;
  return lines.map((s, k) => {
    const n = s.i1 - s.i0 + 1;
    let score = 0;
    const why = [];
    if (median && lv[k] != null) { const r = lv[k] / median; score += (r - 1) * 3; if (r > 1.12) why.push('said louder'); }
    if (/!/.test(s.text)) { score += 1.2; why.push('exclaimed'); }
    if (/\d/.test(s.text)) { score += 0.8; why.push('a number'); }
    if (n >= 3 && n <= 10) score += 0.4;
    if (/\b(never|always|stop|best|worst|only|most|secret|mistake|nobody|everyone|free|why|how)\b/i.test(s.text)) score += 0.5;
    return { ...s, score: r3(score), why };
  });
}

/**
 * Auto punch-ins: zooms in on the most stressed lines (2 … 6 s each, at most about one every `every` seconds),
 * by splitting the main track around each line. Photos get one slow push-in across the shot instead.
 */
export function punchPlan(p, { every = 20, sound = {} } = {}) {
  const lines = stressedLines(p, sound).filter(s => s.t1 - s.t0 >= 1.2 && s.t1 - s.t0 <= 6.5);
  const picked = [];
  for (const s of [...lines].sort((a, b) => b.score - a.score)) {
    if (picked.length && s.score <= 0 && picked.length >= Math.floor(T.clipsLen(p) / every)) break;
    if (picked.some(x => Math.abs(x.t0 - s.t0) < every)) continue;
    picked.push(s);
  }
  return picked.sort((a, b) => a.t0 - b.t0).map(s => {
    const t1 = Math.min(s.t1 + 0.15, s.t0 + 6);
    return { t0: r3(Math.max(0, s.t0 - 0.05)), t1: r3(Math.max(t1, s.t0 + 2)), text: s.text, why: s.why };
  });
}

export const PUNCH_ZOOM = { from: { s: 1.18, x: 0, y: -0.12 }, to: { s: 1.18, x: 0, y: -0.12 } };
export const PUSH_ZOOM = { from: { s: 1, x: 0, y: 0 }, to: { s: 1.08, x: 0, y: 0 } };

/** Applies punch-ins. Clips that already have a zoom (yours) are left alone. Marks what it made with auto: 'punch'. */
export function autoPunch(p, opts = {}) {
  const plan = punchPlan(p, opts);
  let q = p, made = 0;
  for (const r of plan) {
    // A line that starts or ends right next to a cut uses that cut (a split closer than the shortest clip can't happen).
    const cuts = [...T.clipStarts(q), T.clipsLen(q)];
    const near = t => cuts.find(c => Math.abs(c - t) < T.MIN_CLIP + 0.1) ?? t;
    const t0 = near(r.t0), t1 = near(r.t1);
    q = T.splitAt(T.splitAt(q, t1), t0);
    const starts = T.clipStarts(q);
    const inside = q.clips.filter((c, i) => starts[i] >= t0 - 0.02 && starts[i] + T.clipLen(c) <= t1 + 0.02);
    if (!inside.length || inside.some(c => c.zoom)) continue;
    const ids = new Set(inside.map(c => c.id));
    q = { ...q, clips: q.clips.map(c => (ids.has(c.id) ? { ...c, zoom: PUNCH_ZOOM, auto: 'punch', trans: 'cut' } : c)) };
    made++;
  }
  let stills = 0;
  q = { ...q, clips: q.clips.map(c => {
    const m = q.media.find(x => x.id === c.mediaId);
    if (m?.kind !== 'image' || c.zoom) return c;
    stills++;
    return { ...c, zoom: PUSH_ZOOM, auto: 'push' };
  }) };
  return { p: q, made, stills, plan };
}

/** Takes off the zooms that auto punch-in made (the splits stay; they play the same). */
export function removeAutoPunch(p) {
  let n = 0;
  const clips = p.clips.map(c => { if (!c.auto) return c; n++; const { auto: _a, ...rest } = c; return { ...rest, zoom: null }; });
  return { p: n ? { ...p, clips } : p, removed: n };
}

// ── Shorts ────────────────────────────────────────────────────────────────────────────────────────────────

const HOOK_WORDS = /\b(you|your|how|why|what|never|stop|nobody|secret|mistake|best|worst|most|only|truth|actually|nobody|here's|this is)\b/i;

/**
 * The best parts of a long edit for a Short: whole sentences, `min`…`max` seconds, a strong first line
 * (a question, a number, talks to "you"), dense speech, few ums and pauses, and louder than usual.
 * Returns up to `count` parts that don't overlap: { t0, t1, hook, score, why: [] }.
 */
export function shortCandidates(p, { min = 30, max = 45, count = 3, sound = {} } = {}) {
  const words = W.timelineWords(p);
  if (!words.length) return [];
  const lines = stressedLines(p, sound);
  const total = T.clipsLen(p);
  if (total <= max + 2) {
    const first = lines[0];
    return [{ t0: 0, t1: r3(total), hook: hookLine(first?.text || ''), score: 1, why: ['the whole edit already fits'] }];
  }
  const cands = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i; j < lines.length; j++) {
      const len = lines[j].t1 - lines[i].t0;
      if (len > max + 1) break;
      if (len < min) continue;
      const span = words.slice(lines[i].i0, lines[j].i1 + 1);
      const spoken = span.reduce((s, x) => s + (x.t1 - x.t0), 0);
      const um = span.filter(x => x.filler).length;
      const first = lines[i];
      let score = (spoken / len) * 2 + (span.length / len) * 0.4 - um * 0.15;
      const why = [];
      if (/\?/.test(first.text)) { score += 1.2; why.push('opens on a question'); }
      if (/\d/.test(first.text)) { score += 0.8; why.push('opens on a number'); }
      if (HOOK_WORDS.test(first.text)) { score += 0.6; why.push('opens by talking to the viewer'); }
      const n = first.i1 - first.i0 + 1;
      if (n <= 12) { score += 0.5; why.push('short first line'); }
      const stress = lines.slice(i, j + 1).reduce((s, l) => s + Math.max(0, l.score), 0) / (j - i + 1);
      score += stress * 0.5;
      if (spoken / len > 0.8) why.push('tight, little dead air');
      cands.push({ t0: r3(Math.max(0, first.t0 - 0.1)), t1: r3(Math.min(total, lines[j].t1 + 0.25)), hook: hookLine(first.text), score: r3(score), why });
    }
  }
  const out = [];
  for (const c of cands.sort((a, b) => b.score - a.score)) {
    if (out.some(o => c.t0 < o.t1 && c.t1 > o.t0)) continue;
    out.push(c);
    if (out.length >= count) break;
  }
  return out;
}

/** A hook title from a spoken line: sentence case, at most 8 words, no trailing filler. */
export function hookLine(text) {
  const ws = String(text).split(/\s+/).filter(w => w && !W.isFiller(w));
  let s = ws.slice(0, 8).join(' ').replace(/[,;:]$/, '');
  if (ws.length > 8) s = s.replace(/[.!?]$/, '') + '…';
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

/**
 * Turns the edit into a Short of [t0, t1]: everything outside goes, the shape becomes 9:16, word captions
 * go on, and the hook line sits on the first frame (the frame people decide on, and the thumbnail).
 */
export function makeShort(p, { t0, t1, hook = '', format = '9:16', captions = true } = {}) {
  let q = p;
  const total = T.clipsLen(q);
  if (t1 < total - 0.05) q = T.deleteRange(q, t1, total);
  if (t0 > 0.05) q = T.deleteRange(q, 0, t0);
  q = { ...q, formatId: format, texts: q.texts.filter(t => t.end > 0 && t.start < T.totalLen(q)) };
  if (captions) q = { ...q, captions: { ...W.CAPTION_DEFAULT, ...(q.captions || {}), on: true } };
  if (hook) {
    const lines = sentences(W.timelineWords(q));
    const firstEnd = lines[0]?.t1 ?? 2.5, nextStart = lines[1]?.t0 ?? Infinity;
    const dur = Math.max(2.5, Math.min(4, firstEnd + 0.4, nextStart));
    const r = T.addText(q, { text: hook, start: 0, dur, pos: 'top', style: 'box', size: 'lg' });
    q = T.updateText(r.p, r.id, { hook: true });
    // A hook made of the opening line is already the words on screen: captions start after it, not under it.
    const said = bare(lines[0]?.text.split(/\s+/).filter(w => !W.isFiller(w)).join(' ') || '').replace(/\s+/g, '');
    if (q.captions?.on && lines[0] && said.startsWith(bare(hook.replace(/…$/, '')).replace(/\s+/g, ''))) {
      const ws = W.timelineWords(q).slice(lines[0].i0, lines[0].i1 + 1).filter(x => !x.filler);
      const n = Math.min(ws.length, hook.split(/\s+/).length);
      const until = ws[n]?.t0 ?? ws[n - 1]?.t1 ?? firstEnd;   // the first word the hook doesn't show
      q = { ...q, captions: { ...q.captions, after: r3(Math.min(until, dur)) } };
    }
    // Captions under a top hook stay at the bottom, so two texts never touch.
    if (q.captions?.on && q.captions.pos === 'top') q = { ...q, captions: { ...q.captions, pos: 'lower' } };
  }
  return q;
}
