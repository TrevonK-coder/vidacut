// Every edit Vidacut can make, as a named action with typed arguments.
// One list drives the command bar, keyboard, Claude (as tools), JSON edit scripts and window.vidacut,
// so a person, an AI and another program all edit the same way and every change can be undone.
//
// run(project, name, args, ctx) → { p, select?, note }   (throws Error with a plain-words reason)
// ctx = { time, sel, kit, beats, sound }  (the playhead, the selection, the music's beat grid, waveform peaks by media id)
import * as T from './timeline.js';
import * as W from './words.js';
import * as AC from './autocut.js';
import { ZOOMS, beatSync, mergeLook, CLIP_LOOK_KEYS } from './pro.js';
import { PRESETS } from '../editing/effectsProcessor.js';
import { KITS, FORMATS } from '../autoedit/kits.js';

const fail = msg => { throw new Error(msg); };
const num = (v, name) => { const n = Number(v); if (!isFinite(n)) fail(`${name} must be a number.`); return n; };
const fmt = s => `${(+s).toFixed(2)}s`;

/** A clip by id, or by 1-based position ("3"), or the selected clip, or the one under the playhead. */
function clipRef(p, ref, ctx) {
  if (ref != null && ref !== '') {
    const byId = p.clips.find(c => c.id === ref);
    if (byId) return byId;
    const n = Number(ref);
    if (Number.isInteger(n) && n >= 1 && n <= p.clips.length) return p.clips[n - 1];
    fail(`No clip "${ref}". Use a clip id from the timeline or its number (1 = first).`);
  }
  if (ctx?.sel?.type === 'clip') { const c = p.clips.find(x => x.id === ctx.sel.id); if (c) return c; }
  const hit = T.locate(p, ctx?.time ?? 0);
  if (hit?.clip) return hit.clip;
  fail('No clip selected or under the playhead.');
}
function mediaRef(p, ref, kinds) {
  if (!ref) fail('Say which media to use (its id or file name).');
  const m = p.media.find(x => x.id === ref) || p.media.find(x => x.name === ref) || p.media.find(x => x.name.toLowerCase().includes(String(ref).toLowerCase()));
  if (!m) fail(`No media called "${ref}" in this edit.`);
  if (kinds && !kinds.includes(m.kind)) fail(`"${m.name}" is ${m.kind}; this needs ${kinds.join(' or ')}.`);
  return m;
}
const itemRef = (p, track, id, ctx, word) => {
  // No id: the selected item, else the one under the playhead, else the only one on that track.
  const list = p[track] || [];
  const under = ctx?.time != null ? list.find(o => ctx.time >= o.start && ctx.time < o.start + T.itemLen(o)) : null;
  const want = id || (ctx?.sel?.type === track.slice(0, -1) ? ctx.sel.id : null) || under?.id || (list.length === 1 ? list[0].id : null);
  const x = want && T.findItem(p, track, want);
  return x || fail(`No ${word} "${want ?? ''}". Use its id from the timeline.`);
};
const textRef = (p, id, ctx) => {
  const want = id || (ctx?.sel?.type === 'text' ? ctx.sel.id : null);
  return p.texts.find(t => t.id === want) || fail(`No text "${want ?? ''}".`);
};
const pick = (v, list, name) => (v == null ? undefined : list.includes(v) ? v : fail(`${name} must be one of: ${list.join(', ')}.`));

// Argument types: n = number, s = string, b = boolean, e = one of a list, o = object.
const A = (type, desc, extra = {}) => ({ type, desc, ...extra });

/** "4-6, 12" → [4, 5, 6, 12] (word numbers, checked against how many words there are). */
function parseWordList(v, count) {
  const out = new Set();
  for (const part of String(v ?? '').split(',').map(x => x.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+)\s*(?:-|–|\.\.)\s*(\d+)$/);
    const [a, b] = m ? [+m[1], +m[2]] : [+part, +part];
    if (!Number.isInteger(a) || !Number.isInteger(b)) fail(`"${part}" isn't a word number or range.`);
    for (let k = Math.min(a, b); k <= Math.max(a, b); k++) { if (k < 0 || k >= count) fail(`There is no word ${k} (words go 0 … ${count - 1}).`); out.add(k); }
  }
  return [...out].sort((x, y) => x - y);
}
const clipArg = A('s', 'Clip id or 1-based position. Leave out for the selected clip or the one under the playhead.');
const at = A('n', 'Time on the timeline in seconds. Leave out for the playhead.');

export const ACTIONS = [
  // ── Main track ──
  { name: 'split', group: 'Clips', label: 'Split at playhead', keys: 'S', args: { at },
    run: (p, a, ctx) => { const t = a.at ?? ctx.time; const q = T.splitAt(p, num(t, 'at')); if (q === p) fail(`Nothing to split at ${fmt(t)} (too close to a cut).`); return { p: q, note: `Split at ${fmt(t)}` }; } },
  { name: 'delete_clip', group: 'Clips', label: 'Delete clip (ripple)', keys: 'Del', args: { clip: clipArg },
    run: (p, a, ctx) => { const c = clipRef(p, a.clip, ctx); return { p: T.removeClip(p, c.id), note: 'Deleted the clip and closed the gap' }; } },
  { name: 'ripple_trim_start', group: 'Clips', label: 'Trim clip start to playhead', keys: 'Q', args: { at },
    run: (p, a, ctx) => { const q = T.rippleTrim(p, a.at ?? ctx.time, 'start'); if (q === p) fail('Move the playhead inside a clip first.'); return { p: q, note: 'Trimmed the start to the playhead' }; } },
  { name: 'ripple_trim_end', group: 'Clips', label: 'Trim clip end to playhead', keys: 'W', args: { at },
    run: (p, a, ctx) => { const q = T.rippleTrim(p, a.at ?? ctx.time, 'end'); if (q === p) fail('Move the playhead inside a clip first.'); return { p: q, note: 'Trimmed the end to the playhead' }; } },
  { name: 'trim_clip', group: 'Clips', label: 'Set which part of the source a clip uses', args: { clip: clipArg, in: A('n', 'Source start in seconds'), out: A('n', 'Source end in seconds') },
    run: (p, a, ctx) => { const c = clipRef(p, a.clip, ctx); return { p: T.updateClip(p, c.id, { ...(a.in != null && { in: num(a.in, 'in') }), ...(a.out != null && { out: num(a.out, 'out') }) }), note: 'Trimmed' }; } },
  { name: 'slip_clip', group: 'Clips', label: 'Slip clip (same slot, different moment)', keys: 'Alt+drag', args: { clip: clipArg, by: A('n', 'Seconds to move through the source (negative = earlier)') },
    run: (p, a, ctx) => { const c = clipRef(p, a.clip, ctx); return { p: T.slipClip(p, c.id, num(a.by, 'by')), note: 'Slipped' }; } },
  { name: 'move_clip', group: 'Clips', label: 'Move clip to a position', args: { clip: clipArg, to: A('n', '1-based position to move it to') },
    run: (p, a, ctx) => { const c = clipRef(p, a.clip, ctx); const from = p.clips.indexOf(c); const to = Math.max(0, Math.min(p.clips.length - 1, num(a.to, 'to') - 1)); return { p: T.moveClip(p, from, to), select: { type: 'clip', id: c.id }, note: `Moved to position ${to + 1}` }; } },
  { name: 'duplicate_clip', group: 'Clips', label: 'Duplicate clip', keys: 'Ctrl+D', args: { clip: clipArg },
    run: (p, a, ctx) => { const c = clipRef(p, a.clip, ctx); return { p: T.duplicateClip(p, c.id), note: 'Duplicated' }; } },
  { name: 'delete_range', group: 'Clips', label: 'Delete a time range and close the gap', keys: 'Shift+Del (with I/O marks)', args: { from: A('n', 'Start time'), to: A('n', 'End time') },
    run: (p, a, ctx) => { const from = a.from ?? ctx.range?.[0], to = a.to ?? ctx.range?.[1]; if (from == null || to == null) fail('Mark a range with I and O first.'); const q = T.deleteRange(p, num(from, 'from'), num(to, 'to')); if (q === p) fail('That range has nothing in it.'); return { p: q, note: `Removed ${fmt(Math.abs(to - from))}` }; } },
  { name: 'add_clip', group: 'Clips', label: 'Put a video or photo on the main track', args: { media: A('s', 'Media id or file name'), after: A('n', '1-based position to insert after (leave out = at the end)') },
    run: (p, a) => { const m = mediaRef(p, a.media, ['video', 'image']); const q = T.insertFromBin(p, m.id, a.after != null ? num(a.after, 'after') - 1 : p.clips.length - 1); return { p: q, note: `Added ${m.name}` }; } },
  { name: 'set_clip', group: 'Clips', label: 'Clip speed, sound and transition', args: { clip: clipArg, speed: A('e', 'Playback speed', { options: T.SPEEDS }), volume: A('n', 'Clip sound 0 to 2 (0 = muted)'), transition: A('e', 'How the clip enters', { options: T.TRANSITIONS }) },
    run: (p, a, ctx) => { const c = clipRef(p, a.clip, ctx); const patch = {}; if (a.speed != null) patch.speed = pick(Number(a.speed), T.SPEEDS, 'speed'); if (a.volume != null) patch.volume = num(a.volume, 'volume'); if (a.transition != null) patch.trans = pick(a.transition, T.TRANSITIONS, 'transition'); return { p: T.updateClip(p, c.id, patch), select: { type: 'clip', id: c.id }, note: 'Clip updated' }; } },
  { name: 'zoom', group: 'Motion', label: 'Zoom / Ken Burns on a clip', args: { clip: clipArg, preset: A('e', 'A ready-made move', { options: ZOOMS.map(z => z.id) }), from: A('o', 'Start keyframe {s, x, y}: s ≥ 1 zoom, x and y -1 … 1 where it looks'), to: A('o', 'End keyframe {s, x, y}') },
    run: (p, a, ctx) => {
      const c = clipRef(p, a.clip, ctx);
      let zoom;
      if (a.preset) zoom = (ZOOMS.find(z => z.id === a.preset) || fail(`Zoom preset must be one of: ${ZOOMS.map(z => z.id).join(', ')}.`)).zoom;
      else {
        const kf = k => ({ s: Math.max(1, Math.min(3, num(k?.s ?? 1, 's'))), x: Math.max(-1, Math.min(1, num(k?.x ?? 0, 'x'))), y: Math.max(-1, Math.min(1, num(k?.y ?? 0, 'y'))) });
        const from = kf(a.from || c.zoom?.from), to = kf(a.to || a.from || c.zoom?.to);
        zoom = from.s === 1 && to.s === 1 ? null : { from, to };
      }
      return { p: { ...p, clips: p.clips.map(x => (x.id === c.id ? { ...x, zoom } : x)) }, select: { type: 'clip', id: c.id }, note: zoom ? 'Zoom set' : 'Zoom removed' };
    } },
  { name: 'clip_color', group: 'Colour', label: 'Colour-correct one clip', args: { clip: clipArg, ...Object.fromEntries(CLIP_LOOK_KEYS.map(([k, l, lo, hi]) => [k, A('n', `${l} ${lo} … ${hi} (0 = as the project)`)])), reset: A('b', 'Clear this clip\'s adjustments') },
    run: (p, a, ctx) => {
      const c = clipRef(p, a.clip, ctx);
      const look = a.reset ? {} : { ...(c.look || {}) };
      if (!a.reset) for (const [k, , lo, hi] of CLIP_LOOK_KEYS) if (a[k] != null) look[k] = Math.max(lo, Math.min(hi, num(a[k], k)));
      return { p: { ...p, clips: p.clips.map(x => (x.id === c.id ? { ...x, look } : x)) }, select: { type: 'clip', id: c.id }, note: 'Clip colour set' };
    } },
  { name: 'beat_sync', group: 'Music', label: 'Snap cuts to the beat', args: { clips: A('s', 'Comma-separated clip ids (leave out for every clip)') },
    run: (p, a, ctx) => { if (!ctx.beats?.length) fail('Add music first: the beat grid comes from the music.'); const ids = a.clips ? String(a.clips).split(',').map(s => s.trim()) : null; const q = beatSync(p, ctx.beats, ids); return { p: q, note: q === p ? 'Cuts were already on the beat' : 'Cuts moved onto the beat' }; } },

  // ── Words (needs a transcript: the Words tab writes one out) ──
  { name: 'cut_words', group: 'Words', label: 'Cut words out of the video', args: { words: A('s', 'Word numbers from get_transcript, e.g. "4-6, 12"') },
    run: (p, a) => {
      const all = W.timelineWords(p);
      if (!all.length) fail('There is no transcript yet. Write out the speech in the Words tab first.');
      const idx = parseWordList(a.words, all.length);
      if (!idx.length) fail('Say which words to cut, by number (from get_transcript).');
      const r = W.cutWords(p, idx);
      return { p: r.p, note: `Cut ${idx.length} word${idx.length > 1 ? 's' : ''} (${r.cut.toFixed(1)}s)` };
    } },
  { name: 'remove_dead_air', group: 'Words', label: 'Remove dead air and ums', args: { gap: A('n', 'Pauses longer than this many seconds get cut (default 0.45)'), fillers: A('b', 'Also cut um, uh, erm (default true)'), punch: A('b', 'Punch in on every other jump cut (default false)') },
    run: (p, a) => {
      if (!W.timelineWords(p).length) fail('There is no transcript yet. Write out the speech in the Words tab first.');
      const d = W.deadAir(p, { gap: a.gap != null ? Math.max(0.25, num(a.gap, 'gap')) : 0.45, fillers: a.fillers !== false });
      if (!d.ranges.length) return { p, note: 'No dead air to cut' };
      const before = new Set(p.clips.map(c => c.id));
      let { p: q, cut } = W.cutRanges(p, d.ranges);
      if (a.punch) q = W.punchAlternate(q, q.clips.filter(c => !before.has(c.id) || c.trans === 'cut').map(c => c.id));
      return { p: q, note: `Cut ${cut.toFixed(1)}s of dead air${d.fillers && a.fillers !== false ? ' and ums' : ''}` };
    } },
  { name: 'tighten', group: 'Words', label: 'Tighten: cut retakes, ums and long pauses', args: { pace: A('e', 'natural cuts pauses over 0.8s, fast over 0.5s, faster over 0.3s', { options: Object.keys(AC.PACES) }), mistakes: A('b', 'Cut false starts, retakes and doubled words (default true)'), fillers: A('b', 'Cut um, uh, erm (default true)'), pauses: A('b', 'Cut long pauses (default true)'), skip: A('s', 'Comma-separated finding ids to leave in (from review_cuts), e.g. "m4-6, f12"') },
    run: (p, a) => {
      if (!W.timelineWords(p).length) fail('There is no transcript yet. Write out the speech in the Words tab first.');
      const r = AC.tighten(p, { pace: pick(a.pace, Object.keys(AC.PACES), 'pace') || 'natural', mistakes: a.mistakes !== false, fillers: a.fillers !== false, pauses: a.pauses !== false, skip: String(a.skip || '').split(',').map(x => x.trim()).filter(Boolean) });
      if (!r.cut) return { p, note: 'Nothing to tighten: it is already tight' };
      const m = r.plan.items.filter(i => i.kind === 'mistake' && !String(a.skip || '').includes(i.id)).length;
      return { p: r.p, note: `Tightened: cut ${r.cut.toFixed(1)}s${m ? ` (${m} retake${m > 1 ? 's' : ''} or slip${m > 1 ? 's' : ''})` : ''}` };
    } },
  { name: 'auto_punch', group: 'Motion', label: 'Auto punch-ins on the stressed lines', args: { every: A('n', 'At most one punch-in per this many seconds (default 20, 8 … 60)'), remove: A('b', 'Take the auto punch-ins off again') },
    run: (p, a, ctx) => {
      if (a.remove) { const r = AC.removeAutoPunch(p); return { p: r.p, note: r.removed ? 'Auto punch-ins removed' : 'There were no auto punch-ins' }; }
      if (!W.timelineWords(p).length && !p.clips.some(c => p.media.find(m => m.id === c.mediaId)?.kind === 'image')) fail('Punch-ins follow the speech. Write out the speech in the Words tab first.');
      const every = a.every != null ? Math.max(8, Math.min(60, num(a.every, 'every'))) : 20;
      const r = AC.autoPunch(p, { every, sound: ctx.sound || {} });
      if (!r.made && !r.stills) return { p, note: 'No line to punch in on (clips that already zoom are left alone)' };
      return { p: r.p, note: [r.made && `${r.made} punch-in${r.made > 1 ? 's' : ''} on stressed lines`, r.stills && `slow push-in on ${r.stills} photo${r.stills > 1 ? 's' : ''}`].filter(Boolean).join(', ') };
    } },
  { name: 'make_short', group: 'Words', label: 'Make a Short from the best part', args: { part: A('n', 'Which suggested part, 1 = best (from find_short_parts)'), from: A('n', 'Or your own start time'), to: A('n', 'And end time'), hook: A('s', 'Hook title for the first frame (default: the opening line, sentence case). Empty string = no hook title.'), min: A('n', 'Shortest length in seconds (default 30)'), max: A('n', 'Longest length in seconds (default 45)') },
    run: (p, a, ctx) => {
      let t0, t1, hook;
      if (a.from != null || a.to != null) {
        t0 = Math.max(0, num(a.from ?? 0, 'from')); t1 = Math.min(T.clipsLen(p), num(a.to ?? T.clipsLen(p), 'to'));
        if (t1 - t0 < 3) fail('A Short needs at least 3 seconds.');
        const first = AC.sentences(W.timelineWords(p)).find(s => s.t1 > t0 + 0.1);
        hook = first ? AC.hookLine(first.text) : '';
      } else {
        const parts = AC.shortCandidates(p, { min: a.min != null ? num(a.min, 'min') : 30, max: a.max != null ? num(a.max, 'max') : 45, sound: ctx.sound || {} });
        if (!parts.length) fail('There is no transcript yet. Write out the speech in the Words tab first.');
        const k = Math.round(a.part ?? 1) - 1;
        const c = parts[k] || fail(`There ${parts.length === 1 ? 'is only 1 part' : `are only ${parts.length} parts`} to pick from.`);
        ({ t0, t1, hook } = c);
      }
      if (a.hook != null) hook = String(a.hook).slice(0, 80);
      const q = AC.makeShort(p, { t0, t1, hook });
      return { p: q, note: `Made a ${T.clipsLen(q).toFixed(0)}s Short (9:16, captions on${hook ? ', hook on the first frame' : ''}). Undo brings the full edit back.` };
    } },
  { name: 'set_captions', group: 'Words', label: 'Auto captions from the speech', args: { on: A('b', 'Show captions'), style: A('e', 'karaoke = word lights up, pop = word grows, box = word gets a box, reveal = words appear as said', { options: W.CAPTION_STYLES }), pos: A('e', 'Where', { options: ['top', 'center', 'lower'] }), size: A('e', 'Size', { options: T.TEXT_SIZES }), words: A('n', 'Most words on screen at once, 1 … 6') },
    run: (p, a) => {
      const c = { ...W.CAPTION_DEFAULT, ...(p.captions || {}) };
      if (a.on != null) c.on = !!a.on;
      if (a.style) c.style = pick(a.style, W.CAPTION_STYLES, 'style');
      if (a.pos) c.pos = pick(a.pos, ['top', 'center', 'lower'], 'pos');
      if (a.size) c.size = pick(a.size, T.TEXT_SIZES, 'size');
      if (a.words != null) c.words = Math.max(1, Math.min(6, Math.round(num(a.words, 'words'))));
      if (Object.keys(a).length === 0) c.on = true;
      return { p: { ...p, captions: c }, note: c.on ? `Captions on (${c.style})` : 'Captions off' };
    } },

  // ── Text ──
  { name: 'add_text', group: 'Text', label: 'Add text at playhead', keys: 'T', args: { text: A('s', 'The words'), start: A('n', 'Start (default playhead)'), end: A('n', 'End'), pos: A('e', 'Where', { options: T.TEXT_POS }), style: A('e', 'Look', { options: T.TEXT_STYLES }), size: A('e', 'Size', { options: T.TEXT_SIZES }), hook: A('b', 'Accent colour (for hooks)') },
    run: (p, a, ctx) => {
      if (!p.clips.length) fail('Add a clip first.');
      const start = a.start ?? ctx.time;
      const r = T.addText(p, { text: a.text ?? 'Your text', start: num(start, 'start'), dur: a.end != null ? Math.max(0.2, num(a.end, 'end') - start) : 2.5, pos: a.pos ?? 'auto', style: a.style ?? 'auto', size: a.size ?? 'md' });
      const q = a.hook ? T.updateText(r.p, r.id, { hook: true }) : r.p;
      return { p: q, select: { type: 'text', id: r.id }, note: 'Text added' };
    } },
  { name: 'edit_text', group: 'Text', label: 'Change a text', args: { id: A('s', 'Text id (leave out for the selected text)'), text: A('s', 'New words'), start: A('n', 'Start'), end: A('n', 'End'), pos: A('e', 'Where', { options: T.TEXT_POS }), style: A('e', 'Look', { options: T.TEXT_STYLES }), size: A('e', 'Size', { options: T.TEXT_SIZES }), hook: A('b', 'Accent colour') },
    run: (p, a, ctx) => { const t = textRef(p, a.id, ctx); const patch = {}; for (const k of ['text', 'start', 'end', 'pos', 'style', 'size', 'hook']) if (a[k] != null) patch[k] = a[k]; return { p: T.updateText(p, t.id, patch), select: { type: 'text', id: t.id }, note: 'Text changed' }; } },
  { name: 'delete_text', group: 'Text', label: 'Delete text', args: { id: A('s', 'Text id') },
    run: (p, a, ctx) => { const t = textRef(p, a.id, ctx); return { p: T.removeText(p, t.id), note: 'Text deleted' }; } },

  // ── B-roll ──
  { name: 'add_broll', group: 'B-roll', label: 'Add B-roll over the main track', keys: 'B', args: { media: A('s', 'Media id or file name (video or photo)'), start: A('n', 'Start (default playhead)'), dur: A('n', 'Seconds (default 3)'), mode: A('e', 'cover = replace the picture, pip = small box in a corner', { options: ['cover', 'pip'] }) },
    run: (p, a, ctx) => { const m = mediaRef(p, a.media, ['video', 'image']); const r = T.addOverlay(p, m.id, num(a.start ?? ctx.time, 'start'), { dur: a.dur != null ? num(a.dur, 'dur') : 3, mode: a.mode || 'cover' }); return { p: r.p, select: { type: 'overlay', id: r.id }, note: `B-roll: ${m.name}` }; } },
  { name: 'edit_broll', group: 'B-roll', label: 'Change B-roll', args: { id: A('s', 'B-roll id'), start: A('n', 'Start on the timeline'), in: A('n', 'Source start'), out: A('n', 'Source end'), mode: A('e', 'cover or pip', { options: ['cover', 'pip'] }), corner: A('e', 'Where a pip sits', { options: ['top-right', 'top-left', 'bottom-right', 'bottom-left', 'center'] }), size: A('n', 'Pip size 0.15 … 0.9 of the width'), volume: A('n', 'B-roll sound 0 … 2') },
    run: (p, a, ctx) => {
      const o = itemRef(p, 'overlays', a.id, ctx, 'B-roll');
      const patch = {};
      for (const k of ['start', 'in', 'out', 'volume']) if (a[k] != null) patch[k] = num(a[k], k);
      if (a.mode) patch.mode = pick(a.mode, ['cover', 'pip'], 'mode');
      if (a.corner || a.size != null) {
        const c = { 'top-right': [0.92, 0.1], 'top-left': [0.08, 0.1], 'bottom-right': [0.92, 0.72], 'bottom-left': [0.08, 0.72], center: [0.5, 0.45] }[a.corner] || [o.pip.x, o.pip.y];
        patch.pip = { x: c[0], y: c[1], size: a.size != null ? num(a.size, 'size') : o.pip.size };
        if (!patch.mode) patch.mode = 'pip';
      }
      return { p: T.updateItem(p, 'overlays', o.id, patch), select: { type: 'overlay', id: o.id }, note: 'B-roll changed' };
    } },
  { name: 'delete_broll', group: 'B-roll', label: 'Delete B-roll', args: { id: A('s', 'B-roll id') },
    run: (p, a, ctx) => { const o = itemRef(p, 'overlays', a.id, ctx, 'B-roll'); return { p: T.removeItem(p, 'overlays', o.id), note: 'B-roll deleted' }; } },

  // ── Sound ──
  { name: 'add_sound', group: 'Sound', label: 'Place a voice-over or sound effect', args: { media: A('s', 'Audio media id or file name'), start: A('n', 'Start (default playhead)'), kind: A('e', 'voice or sfx', { options: ['voice', 'sfx'] }), volume: A('n', '0 … 2') },
    run: (p, a, ctx) => { const m = mediaRef(p, a.media, ['audio']); const r = T.addAudio(p, m.id, num(a.start ?? ctx.time, 'start'), { kind: a.kind || 'voice', volume: a.volume != null ? num(a.volume, 'volume') : 1 }); return { p: r.p, select: { type: 'audio', id: r.id }, note: `Placed ${m.name}` }; } },
  { name: 'edit_sound', group: 'Sound', label: 'Change a voice / sound item', args: { id: A('s', 'Sound id'), start: A('n', 'Start on the timeline'), in: A('n', 'Source start'), out: A('n', 'Source end'), volume: A('n', '0 … 2') },
    run: (p, a, ctx) => { const x = itemRef(p, 'audios', a.id, ctx, 'sound'); const patch = {}; for (const k of ['start', 'in', 'out', 'volume']) if (a[k] != null) patch[k] = num(a[k], k); return { p: T.updateItem(p, 'audios', x.id, patch), select: { type: 'audio', id: x.id }, note: 'Sound changed' }; } },
  { name: 'delete_sound', group: 'Sound', label: 'Delete a voice / sound item', args: { id: A('s', 'Sound id') },
    run: (p, a, ctx) => { const x = itemRef(p, 'audios', a.id, ctx, 'sound'); return { p: T.removeItem(p, 'audios', x.id), note: 'Sound deleted' }; } },
  { name: 'set_music', group: 'Music', label: 'Music volume, fade and ducking', args: { media: A('s', 'Use this audio as the music'), volume: A('n', '0 … 1.5'), fade_out: A('n', 'Seconds of fade at the end'), duck: A('b', 'Dip the music while people talk') },
    run: (p, a) => {
      let music = p.music;
      if (a.media) { const m = mediaRef(p, a.media, ['audio']); music = { volume: 0.8, fadeOut: 1.2, duck: true, ...(music || {}), mediaId: m.id }; }
      if (!music) fail('There is no music yet. Pass media to choose a track.');
      if (a.volume != null) music = { ...music, volume: Math.max(0, Math.min(1.5, num(a.volume, 'volume'))) };
      if (a.fade_out != null) music = { ...music, fadeOut: Math.max(0, Math.min(6, num(a.fade_out, 'fade_out'))) };
      if (a.duck != null) music = { ...music, duck: !!a.duck };
      return { p: { ...p, music }, select: { type: 'music' }, note: 'Music updated' };
    } },
  { name: 'remove_music', group: 'Music', label: 'Remove music', args: {}, run: p => ({ p: { ...p, music: null }, note: 'Music removed' }) },

  // ── Structure ──
  { name: 'add_marker', group: 'Markers', label: 'Add marker at playhead', keys: 'M', args: { at, label: A('s', 'Note') },
    run: (p, a, ctx) => { const r = T.addMarker(p, num(a.at ?? ctx.time, 'at'), a.label || ''); return { p: r.p, select: { type: 'marker', id: r.id }, note: 'Marker added' }; } },
  { name: 'delete_marker', group: 'Markers', label: 'Delete marker', args: { id: A('s', 'Marker id') },
    run: (p, a, ctx) => { const id = a.id || (ctx.sel?.type === 'marker' && ctx.sel.id); if (!p.markers.some(m => m.id === id)) fail('No such marker.'); return { p: T.removeMarker(p, id), note: 'Marker deleted' }; } },
  { name: 'end_card', group: 'Structure', label: 'Add or change the end card', args: { title: A('s', 'Big line'), sub: A('s', 'Line under it'), dur: A('n', 'Seconds 1 … 5'), remove: A('b', 'Remove the end card') },
    run: (p, a) => {
      if (a.remove) return { p: { ...p, endCard: null }, note: 'End card removed' };
      const e = { title: 'Follow for more', sub: '', dur: 2, ...(p.endCard || {}) };
      if (a.title != null) e.title = String(a.title).slice(0, 80);
      if (a.sub != null) e.sub = String(a.sub).slice(0, 80);
      if (a.dur != null) e.dur = Math.max(1, Math.min(5, num(a.dur, 'dur')));
      return { p: { ...p, endCard: e }, select: { type: 'end' }, note: 'End card set' };
    } },
  { name: 'set_project', group: 'Project', label: 'Shape, style kit, colour look and name', args: { name: A('s', 'Project name'), format: A('e', 'Frame shape', { options: FORMATS.map(f => f.id) }), kit: A('e', 'Caption font and colours', { options: KITS.map(k => k.id) }), look: A('e', 'Colour grade for the whole edit (kit = the kit\'s own)', { options: ['kit', ...PRESETS.map(x => x.id)] }) },
    run: (p, a) => {
      const q = { ...p };
      if (a.name != null) q.name = String(a.name).slice(0, 80);
      if (a.format != null) q.formatId = pick(a.format, FORMATS.map(f => f.id), 'format');
      if (a.kit != null) q.kitId = pick(a.kit, KITS.map(k => k.id), 'kit');
      if (a.look != null) q.look = a.look === 'kit' ? {} : { ...(PRESETS.find(x => x.id === a.look) || fail(`Look must be one of: kit, ${PRESETS.map(x => x.id).join(', ')}.`)).settings };
      return { p: q, note: 'Project updated' };
    } },
];

const byName = Object.fromEntries(ACTIONS.map(a => [a.name, a]));
export const getAction = name => byName[name];

/** Runs one action. Unknown arguments are refused so a typo never silently does nothing. */
export function run(p, name, args = {}, ctx = {}) {
  const act = byName[name] || fail(`Unknown action "${name}". Known: ${ACTIONS.map(a => a.name).join(', ')}.`);
  const extra = Object.keys(args || {}).filter(k => !(k in act.args));
  if (extra.length) fail(`${name} has no argument ${extra.map(k => `"${k}"`).join(', ')}. It takes: ${Object.keys(act.args).join(', ') || 'nothing'}.`);
  const out = act.run(T.upgrade(p), args || {}, ctx);
  return { select: null, ...out };
}

/**
 * Runs a list of actions ([{ action, ...args }]) as one edit. Stops at the first failure and
 * reports which step failed; nothing is applied unless every step works.
 */
export function runScript(p, steps, ctx = {}) {
  if (!Array.isArray(steps)) fail('An edit script is a JSON list of steps, like [{"action":"split","at":2}].');
  let q = p, select = null;
  const notes = [];
  steps.forEach((s, i) => {
    const { action, ...args } = s || {};
    try {
      const r = run(q, action, args, { ...ctx, sel: select || ctx.sel });
      q = r.p; select = r.select || select; notes.push(r.note);
    } catch (e) { fail(`Step ${i + 1} (${action || 'no action'}): ${e.message}`); }
  });
  return { p: q, select, notes };
}

/** The actions as JSON-schema tools (for Claude). */
export function toolSchemas() {
  const prop = a => {
    if (a.type === 'n') return { type: 'number', description: a.desc };
    if (a.type === 'b') return { type: 'boolean', description: a.desc };
    if (a.type === 'o') return { type: 'object', description: a.desc, properties: { s: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' } } };
    if (a.type === 'e') return typeof a.options[0] === 'number' ? { type: 'number', enum: a.options, description: a.desc } : { type: 'string', enum: a.options, description: a.desc };
    return { type: 'string', description: a.desc };
  };
  return ACTIONS.map(a => ({
    name: a.name,
    description: `${a.label}.`,
    input_schema: { type: 'object', properties: Object.fromEntries(Object.entries(a.args).map(([k, v]) => [k, prop(v)])) },
  }));
}

/** The edit as compact text, for Claude and for anyone reading the edit as code. */
export function describe(p, { kit, time = 0, sel = null, beats = [] } = {}) {
  p = T.upgrade(p);
  const starts = T.clipStarts(p), name = id => p.media.find(m => m.id === id)?.name || 'missing file';
  const lines = [];
  lines.push(`Edit "${p.name}" · ${p.formatId} · ${T.totalLen(p).toFixed(2)}s · style kit ${kit?.name || p.kitId} · look ${Object.keys(p.look || {}).length ? 'custom' : 'kit'} · playhead ${time.toFixed(2)}s${sel ? ` · selected ${sel.type} ${sel.id || ''}` : ''}`);
  lines.push(`Media: ${p.media.map(m => `${m.id}=${m.name} (${m.kind}${m.kind === 'image' ? '' : `, ${(+m.duration).toFixed(1)}s`})`).join('; ') || 'none'}`);
  lines.push('Main track (in play order):');
  p.clips.forEach((c, i) => {
    const bits = [`#${i + 1} ${c.id}`, `${starts[i].toFixed(2)}–${(starts[i] + T.clipLen(c)).toFixed(2)}s`, `${name(c.mediaId)} [${c.in.toFixed(2)}–${c.out.toFixed(2)}]`];
    if (c.speed !== 1) bits.push(`${c.speed}x`);
    if (p.media.find(m => m.id === c.mediaId)?.kind === 'image') bits.push('photo'); else bits.push(c.volume > 0 ? `sound ${Math.round(c.volume * 100)}%` : 'muted');
    if (c.trans && c.trans !== 'auto') bits.push(`enters ${c.trans}`);
    if (c.zoom) bits.push(`zoom ${c.zoom.from.s}→${c.zoom.to.s}`);
    if (Object.keys(c.look || {}).length) bits.push(`colour ${JSON.stringify(c.look)}`);
    lines.push('  ' + bits.join(' · '));
  });
  if (p.endCard) lines.push(`End card ${T.clipsLen(p).toFixed(2)}–${T.totalLen(p).toFixed(2)}s: "${p.endCard.title}" / "${p.endCard.sub}"`);
  if (p.texts.length) { lines.push('Text:'); p.texts.forEach(t => lines.push(`  ${t.id} ${t.start.toFixed(2)}–${t.end.toFixed(2)}s "${t.text}" (${t.pos}, ${t.style}, ${t.size}${t.hook ? ', accent' : ''})`)); }
  if (p.overlays.length) { lines.push('B-roll:'); p.overlays.forEach(o => lines.push(`  ${o.id} ${o.start.toFixed(2)}–${(o.start + T.itemLen(o)).toFixed(2)}s ${name(o.mediaId)} [${o.in.toFixed(2)}–${o.out.toFixed(2)}] ${o.mode}`)); }
  if (p.audios.length) { lines.push('Voice / sound:'); p.audios.forEach(a => lines.push(`  ${a.id} ${a.start.toFixed(2)}–${(a.start + T.itemLen(a)).toFixed(2)}s ${name(a.mediaId)} ${a.kind} ${Math.round(a.volume * 100)}%`)); }
  lines.push(p.music ? `Music: ${name(p.music.mediaId)} · ${Math.round(p.music.volume * 100)}% · fade ${p.music.fadeOut}s · ducking ${p.music.duck !== false ? 'on' : 'off'}${beats.length ? ` · beats at ${beats.slice(0, 40).map(b => b.toFixed(2)).join(', ')}${beats.length > 40 ? '…' : ''}` : ''}` : 'Music: none');
  const words = W.timelineWords(p);
  if (words.length) lines.push(`Speech: ${words.length} words transcribed${W.untranscribed(p).length ? ` (${W.untranscribed(p).length} clip(s) not transcribed yet)` : ''}. Read them with get_transcript.`);
  else if (p.clips.length) lines.push('Speech: not transcribed yet (the Words tab writes it out).');
  if (p.captions?.on) lines.push(`Auto captions: on · ${p.captions.style} · ${p.captions.pos} · ${p.captions.size} · up to ${p.captions.words} words`);
  if (p.markers.length) lines.push(`Markers: ${p.markers.map(m => `${m.id}@${m.t.toFixed(2)}s "${m.label}"`).join('; ')}`);
  return lines.join('\n');
}

export { mergeLook };
