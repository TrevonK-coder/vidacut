// The parts of the pro editor that think about the edit rather than change it:
// story lanes, the Retention lens, the beat grid, snapping, zoom keyframes and per-clip colour.
// Pure functions (no DOM), shared by the preview, the renderer, the command bar and Claude.
import { clipStarts, clipLen, clipsLen, totalLen, itemLen } from './timeline.js';

const r3 = n => Math.round(n * 1000) / 1000;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// ── Zoom keyframes (punch-ins, Ken Burns) ─────────────────────────────────────
// zoom = { from: { s, x, y }, to: { s, x, y } }: s ≥ 1 is how far in, x / y (-1 … 1) where it looks.

export const ZOOMS = [
  { id: 'none', label: 'None', zoom: null },
  { id: 'punch', label: 'Punch in', zoom: { from: { s: 1.25, x: 0, y: 0 }, to: { s: 1.25, x: 0, y: 0 } } },
  { id: 'push', label: 'Slow push', zoom: { from: { s: 1, x: 0, y: 0 }, to: { s: 1.18, x: 0, y: 0 } } },
  { id: 'pull', label: 'Pull out', zoom: { from: { s: 1.18, x: 0, y: 0 }, to: { s: 1, x: 0, y: 0 } } },
  { id: 'pan-r', label: 'Pan right', zoom: { from: { s: 1.2, x: -0.9, y: 0 }, to: { s: 1.2, x: 0.9, y: 0 } } },
  { id: 'pan-l', label: 'Pan left', zoom: { from: { s: 1.2, x: 0.9, y: 0 }, to: { s: 1.2, x: -0.9, y: 0 } } },
  { id: 'rise', label: 'Tilt up', zoom: { from: { s: 1.2, x: 0, y: 0.9 }, to: { s: 1.2, x: 0, y: -0.9 } } },
];

export const PUNCH = { amount: 0.16, dur: 0.3 }; // the 'punch' transition: starts 16% in, settles over 0.3 s

const ease = t => t * t * (3 - 2 * t);

/** Zoom at clip-local time tl: { s, x, y } where x / y is the crop's top-left as a share of the frame. */
export function zoomAt(zoom, tl, len, trans) {
  const a = zoom?.from || { s: 1, x: 0, y: 0 }, b = zoom?.to || a;
  const k = ease(clamp(len > 0 ? tl / len : 0, 0, 1));
  let s = a.s + (b.s - a.s) * k;
  const fx = a.x + (b.x - a.x) * k, fy = a.y + (b.y - a.y) * k;
  if (trans === 'punch') s *= 1 + PUNCH.amount * Math.max(0, 1 - tl / PUNCH.dur);
  s = Math.max(1, s);
  return { s, x: (1 - 1 / s) * (0.5 + fx / 2), y: (1 - 1 / s) * (0.5 + fy / 2) };
}

/** CSS transform that shows the same crop as the renderer (element with transform-origin 0 0). */
export function zoomCSS(z) {
  if (!z || z.s <= 1.0005) return 'none';
  return `translate(${(-z.x * z.s * 100).toFixed(3)}%, ${(-z.y * z.s * 100).toFixed(3)}%) scale(${z.s.toFixed(4)})`;
}

export const isAnimated = (zoom, trans) => trans === 'punch' || (zoom && (zoom.from.s !== zoom.to.s || zoom.from.x !== zoom.to.x || zoom.from.y !== zoom.to.y));

// ── Colour: a clip's own adjustments sit on top of the project look ──────────

export const CLIP_LOOK_KEYS = [
  ['brightness', 'Exposure', -60, 60], ['contrast', 'Contrast', -60, 60], ['saturation', 'Saturation', -100, 100],
  ['temperature', 'Warmth', -100, 100], ['highlights', 'Highlights', -60, 60], ['shadows', 'Shadows', -60, 60],
];

/** base: the full settings object for the project; adj: a clip's adjustments (added, then clamped). */
export function mergeLook(base, adj = {}) {
  const out = { ...base };
  for (const [k, , lo, hi] of CLIP_LOOK_KEYS) if (adj[k]) out[k] = clamp((out[k] || 0) + adj[k], Math.min(lo * 2, -100), Math.max(hi * 2, 100));
  if (adj.grayscale) out.grayscale = true;
  return out;
}

// ── Transitions (how a clip enters) ─────────────────────────────────────────

export const TRANSITION_INFO = {
  auto: { label: 'Kit' }, cut: { label: 'Cut' },
  fade: { label: 'Fade', color: '#000', dur: 0.3 }, flash: { label: 'Flash', color: '#fff', dur: 0.18 },
  dip: { label: 'Dip', color: '#000', dur: 0.5 }, punch: { label: 'Punch' },
};

/** The transition a clip really uses ('auto' follows the kit: cinematic kits fade). */
export const resolveTrans = (trans, kit, index) => (trans && trans !== 'auto' ? trans : index > 0 && kit?.transition === 'fade' ? 'fade' : 'cut');

/** Opacity of the transition's colour wash at clip-local time tl (0 when nothing shows). */
export function washAt(trans, tl) {
  const info = TRANSITION_INFO[trans];
  if (!info?.dur || tl >= info.dur) return 0;
  return 1 - tl / info.dur;
}

// ── Beat grid ───────────────────────────────────────────────────────────────

/** Beat times across the edit: the music's beats, repeated as the track loops under the video. */
export function beatTimes(beats, musicDur, total) {
  if (!beats?.length) return [];
  const out = [];
  const loop = musicDur > 1 ? musicDur : Infinity;
  for (let off = 0; off < total; off += loop) {
    for (const b of beats) { if (b + off > total) break; out.push(r3(b + off)); }
    if (loop === Infinity) break;
  }
  return out;
}

const nearest = (list, t) => list.reduce((best, x) => (Math.abs(x - t) < Math.abs(best - t) ? x : best), Infinity);

/** Retimes clips so each cut lands on the nearest beat (only clips in ids, or all). Never stretches past the footage. */
export function beatSync(p, beats, ids = null, maxShift = 0.6) {
  if (!beats.length) return p;
  let t = 0, changed = false;
  const clips = p.clips.map(c => {
    const len = clipLen(c);
    let next = c;
    if (!ids || ids.includes(c.id)) {
      const b = nearest(beats.filter(x => x > t + 0.25), t + len);
      if (isFinite(b) && Math.abs(b - (t + len)) <= Math.min(maxShift, len * 0.45)) {
        const out = r3(c.in + (b - t) * (c.speed || 1));
        const max = p.media.find(m => m.id === c.mediaId);
        const cap = max?.kind === 'image' ? Infinity : max?.duration || c.out;
        if (out <= cap + 1e-6 && Math.abs(out - c.out) > 1e-3) { next = { ...c, out }; changed = true; }
      }
    }
    t += clipLen(next);
    return next;
  });
  return changed ? { ...p, clips } : p;
}

/** Share of cuts within 80 ms of a beat. */
export function onBeatShare(p, beats) {
  if (!beats.length || p.clips.length < 2) return null;
  const starts = clipStarts(p).slice(1);
  const hits = starts.filter(s => Math.abs(nearest(beats, s) - s) <= 0.08).length;
  return { hits, cuts: starts.length };
}

// ── Snapping ────────────────────────────────────────────────────────────────

/** The closest snap point to t within tol seconds, or t itself. */
export function snap(t, points, tol) {
  let best = t, d = tol;
  for (const x of points) { const e = Math.abs(x - t); if (e <= d) { d = e; best = x; } }
  return best;
}

// ── Story lanes ─────────────────────────────────────────────────────────────

const BEAT_NAMES = { hook: 'Hook', build: 'Build', turn: 'Turn', payoff: 'Payoff', problem: 'Problem', step: 'Step', result: 'Result', world: 'World', moment: 'Moment', feeling: 'Feeling', benefit: 'Benefit', proof: 'Proof', offer: 'Offer', detail: 'Detail', end: 'End card' };
export const BEAT_COLORS = ['#ff3b5c', '#6366f1', '#0ea5e9', '#22c55e', '#f59e0b', '#a855f7', '#14b8a6'];

/** The kit's story beats laid over the edit, each edge snapped to the nearest cut. */
export function storyLanes(p, kit) {
  const body = clipsLen(p);
  if (body <= 0) return [];
  const beats = (kit?.timeline || ['hook', 'build', 'payoff', 'end']).filter(b => b !== 'end');
  const cuts = clipStarts(p).concat(body);
  const snapCut = t => { const c = nearest(cuts, t); return Math.abs(c - t) < body * 0.12 ? c : t; };
  const hookEnd = snapCut(clamp(Math.min(3, body * 0.25), Math.min(1.5, body), body));
  const lanes = [{ beat: beats[0], start: 0, end: hookEnd }];
  const rest = beats.slice(1), span = (body - hookEnd) / Math.max(1, rest.length);
  rest.forEach((b, i) => {
    const s = lanes[lanes.length - 1].end;
    const e = i === rest.length - 1 ? body : Math.max(s + 0.2, snapCut(hookEnd + span * (i + 1)));
    lanes.push({ beat: b, start: s, end: Math.min(body, e) });
  });
  if (p.endCard) lanes.push({ beat: 'end', start: body, end: totalLen(p) });
  const count = {};
  return lanes.filter(l => l.end - l.start > 0.05).map((l, i) => {
    count[l.beat] = (count[l.beat] || 0) + 1;
    const n = beats.filter(b => b === l.beat).length > 1 ? ` ${count[l.beat]}` : '';
    return { ...l, start: r3(l.start), end: r3(l.end), label: (BEAT_NAMES[l.beat] || l.beat) + n, color: l.beat === 'end' ? '#64748b' : BEAT_COLORS[i % BEAT_COLORS.length] };
  });
}

// ── Retention lens ──────────────────────────────────────────────────────────
// Short-form video lives or dies on the first seconds and on never giving the thumb a reason to move.
// Each check is a rule of thumb from how Reels and TikTok are edited; flags say what to do, not just what's wrong.

const words = s => String(s).trim().split(/\s+/).filter(Boolean).length;

/**
 * @returns {{ score:number, flags:{ t:number, level:'bad'|'warn'|'tip', title:string, fix:string, cmd?:string }[], stats:object }}
 */
export function retention(p, kit, { beats = [], hasVoice = false } = {}) {
  const flags = [];
  const body = clipsLen(p), total = totalLen(p);
  if (!p.clips.length) return { score: 0, flags: [{ t: 0, level: 'tip', title: 'Add clips to see how this edit will hold attention.', fix: '' }], stats: {} };
  const starts = clipStarts(p);
  const vertical = p.formatId === '9:16';
  let score = 100;
  const add = (pen, f) => { score -= pen; flags.push(f); };

  // 1. Words on screen early (most people watch muted).
  const firstText = p.texts.filter(t => t.text.trim()).reduce((m, t) => Math.min(m, t.start), Infinity);
  if (firstText > 1) add(18, { t: 0, level: 'bad', title: firstText === Infinity ? 'No words on screen' : `First words appear at ${firstText.toFixed(1)}s`, fix: 'Put the hook on screen in the first second. Most people scroll with the sound off.', cmd: 'text' });

  // 2. First cut (pattern interrupt) early.
  const firstCut = p.clips.length > 1 ? starts[1] : body;
  const firstMove = p.clips[0]?.zoom || p.clips[0]?.trans === 'punch';
  if (vertical && firstCut > 3 && !firstMove) add(14, { t: Math.min(firstCut, 3), level: 'bad', title: `First cut at ${firstCut.toFixed(1)}s`, fix: 'Cut, punch in or move the frame within 2 to 3 seconds to hold the first scroll.', cmd: 'zoom:punch' });

  // 3. Long stretches where nothing changes.
  const maxHold = Math.max(3.2, (kit?.cutS?.[1] || 2.5) * 1.6);
  const changes = new Set([...starts, body]);
  p.texts.forEach(t => { changes.add(t.start); changes.add(t.end); });
  (p.overlays || []).forEach(o => { changes.add(o.start); changes.add(o.start + itemLen(o)); });
  const ch = [...changes].filter(x => x <= body).sort((a, b) => a - b);
  let stale = 0;
  for (let i = 0; i < ch.length - 1; i++) {
    const gap = ch[i + 1] - ch[i];
    const ci = starts.findIndex((s, k) => ch[i] >= s && ch[i] < s + clipLen(p.clips[k]));
    const moving = ci >= 0 && p.clips[ci].zoom && isAnimated(p.clips[ci].zoom);
    if (gap > maxHold && !moving) {
      stale++;
      if (stale <= 3) add(8, { t: ch[i], level: 'warn', title: `${gap.toFixed(1)}s with nothing changing`, fix: 'Split it, add B-roll, a text beat or a slow push so the eye always has something new.', cmd: 'split' });
    }
  }

  // 4. Captions people can read in time (about 3 words a second on a phone).
  for (const t of p.texts) {
    const w = words(t.text), d = t.end - t.start;
    if (w && w / d > 3.4) add(5, { t: t.start, level: 'warn', title: `"${t.text.slice(0, 28)}${t.text.length > 28 ? '…' : ''}" is too fast to read`, fix: `${w} words in ${d.toFixed(1)}s. Show it for ${(w / 3).toFixed(1)}s or cut it to ${Math.max(1, Math.floor(d * 3))} words.` });
    if (kit?.maxWords && w > kit.maxWords + 3) add(3, { t: t.start, level: 'tip', title: `Long caption (${w} words)`, fix: `This kit reads best at ${kit.maxWords} words a card. Split it into two beats.` });
  }

  // 5. Length for the format.
  if (kit?.lengthS && vertical) {
    const [lo, hi] = kit.lengthS;
    if (total > hi * 1.35) add(8, { t: total, level: 'warn', title: `${total.toFixed(0)}s is long for this style`, fix: `${kit.name} works best at ${lo} to ${hi}s. Trim the middle: keep the hook and the payoff.` });
  }

  // 6. Sound: something should always be heard.
  const hasMusic = !!p.music;
  const clipSound = p.clips.some(c => c.volume > 0);
  if (!hasMusic && !clipSound && !hasVoice) add(10, { t: 0, level: 'warn', title: 'The edit is silent', fix: 'Add music, record a voice-over or turn a clip\'s sound back on.', cmd: 'music' });

  // 7. On the beat.
  const share = hasMusic ? onBeatShare(p, beats) : null;
  if (share && share.cuts >= 3 && share.hits / share.cuts < 0.5) add(6, { t: 0, level: 'tip', title: `${share.hits} of ${share.cuts} cuts land on the beat`, fix: 'Beat-sync the cuts so the edit feels intentional.', cmd: 'beatsync' });

  // 8. A reason to act at the end.
  if (!p.endCard) {
    const lastText = p.texts.some(t => t.end >= body - 0.5);
    if (!lastText) add(5, { t: body, level: 'tip', title: 'No call to action at the end', fix: 'End with what to do next: follow, comment a word, tap the link.', cmd: 'endcard' });
  }

  // 9. Text in the Reels UI zone (bottom sixth, right edge buttons).
  if (vertical && p.texts.some(t => t.pos === 'lower' && t.size === 'lg')) flags.push({ t: 0, level: 'tip', title: 'Big lower captions sit near the Reels buttons', fix: 'Keep large text in the top two thirds of a 9:16 frame.' });

  const cuts = Math.max(0, p.clips.length - 1);
  const stats = { length: r3(total), cuts, cutsPerMin: body > 0 ? Math.round((cuts / body) * 60) : 0, avgShot: p.clips.length ? r3(body / p.clips.length) : 0, onBeat: share, textCover: body > 0 ? Math.round((p.texts.reduce((a, t) => a + Math.max(0, Math.min(t.end, body) - t.start), 0) / body) * 100) : 0 };
  return { score: Math.max(0, Math.round(score)), flags: flags.sort((a, b) => ({ bad: 0, warn: 1, tip: 2 }[a.level] - { bad: 0, warn: 1, tip: 2 }[b.level]) || a.t - b.t), stats };
}
