// Turns a brief + clips + kit into an edit plan the renderer follows exactly.
// The AI writes the words and picks the clip order (it sees one frame per clip);
// timing comes from the kit's pace and the music's beats. If the AI is unreachable,
// a plain plan is built from the brief so the edit still works.
import { cutTimes } from './media';

const AI_URL = 'https://text.pollinations.ai/';
const END_S = 2;

const words = s => String(s || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
const DANGLING = /^(a|an|the|this|that|these|and|or|but|of|in|on|at|to|for|with|from|by|is|are|our|your|my)$/i;
// Shortens to n words without ending on a dangling word ("...in Nairobi this").
export const clampWords = (s, n) => {
  const w = words(s);
  if (w.length <= n) return w.join(' ');
  const cut = w.slice(0, n);
  while (cut.length > 2 && DANGLING.test(cut[cut.length - 1].replace(/[^\w']/g, ''))) cut.pop();
  return cut.join(' ').replace(/[,;:]$/, '');
};

function systemPrompt(kit, sections, clipCount) {
  return `You are the AI editor in a short-form video studio. You plan edits; you never invent facts.
House style "${kit.name}": ${kit.voice}
Rules:
- Every caption is at most ${kit.maxWords} words. No hashtags. No emoji unless the brief uses them.
- The hook makes someone stop scrolling in under 2 seconds.
- Write one caption for each story beat, in order: ${sections.join(', ')}.
- Only claim what the brief says or what the frames clearly show.
- "order" lists all ${clipCount} clip numbers (1-${clipCount}) in the best story order, judging by the frames.
- The end card has a short title (call to action) and an optional one-line subtitle (a handle, site or offer from the brief, else empty).
Reply with JSON only, no prose:
{"hook":"...","sections":["..."],"endTitle":"...","endSub":"...","order":[1,2,3]}`;
}

async function askAI(brief, kit, sections, clips, signal) {
  const content = [{ type: 'text', text: `Brief: ${brief}\n\nClips:\n${clips.map((c, i) => `Clip ${i + 1}: ${c.duration.toFixed(1)}s`).join('\n')}` }];
  clips.slice(0, 8).forEach((c, i) => {
    if (c.thumb) {
      content.push({ type: 'text', text: `Frame from clip ${i + 1}:` });
      content.push({ type: 'image_url', image_url: { url: c.thumb } });
    }
  });
  const res = await fetch(AI_URL, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'openai', temperature: 0.6, max_tokens: 700, messages: [
      { role: 'system', content: systemPrompt(kit, sections, clips.length) },
      { role: 'user', content },
    ] }),
  });
  if (!res.ok) throw new Error(`AI ${res.status}`);
  const text = await res.text();
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  return JSON.parse(json);
}

function defaultWords(brief, kit, sections) {
  const parts = String(brief).split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean);
  const hook = parts[0] || 'Watch this';
  const rest = parts.slice(1);
  return {
    hook,
    sections: sections.map((_, i) => rest[i] || ''),
    endTitle: kit.id === 'promo' ? 'Get yours today' : 'Follow for more',
    endSub: '',
  };
}

/**
 * @param {object} p
 * @param {string} p.brief
 * @param {object} p.kit
 * @param {{duration:number, thumb:string|null}[]} p.clips  from inspectClip
 * @param {{duration:number, beats:number[]}|null} p.music  from findBeats
 * @param {number} p.length  wanted seconds (clamped to the kit and the music)
 */
export async function makePlan({ brief, kit, clips, music, length }) {
  const sections = kit.timeline.filter(r => r !== 'hook' && r !== 'end');
  const usable = clips.map((c, i) => ({ ...c, i })).filter(c => c.duration > 0.5);
  if (!usable.length) throw new Error('None of the clips could be read. Try MP4 or MOV files.');

  // ── Words and order: AI first, plain plan if it fails ──
  let w, source = 'ai';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    w = await askAI(brief, kit, sections, usable, ctrl.signal);
    if (!w || typeof w.hook !== 'string') throw new Error('bad plan');
  } catch {
    w = defaultWords(brief, kit, sections); source = 'default';
  } finally { clearTimeout(timer); }

  const order = Array.isArray(w.order)
    ? [...new Set(w.order.map(n => Number(n) - 1).filter(n => usable.some(c => c.i === n)))]
    : [];
  usable.forEach(c => { if (!order.includes(c.i)) order.push(c.i); });

  // ── Timing ──
  const footage = usable.reduce((a, c) => a + c.duration, 0);
  let total = Math.max(kit.lengthS[0], Math.min(kit.lengthS[1], length || kit.lengthS[0]));
  const endS = kit.endCard ? END_S : 0;
  const body = Math.max(3, Math.min(total - endS, footage * 1.5)); // allow some reuse of footage, not endless loops
  // Short tracks loop under the video (the renderer loops the audio), so repeat their beats too.
  const beats = [];
  if (music?.duration > 1) for (let off = 0; off < body; off += music.duration) beats.push(...music.beats.map(x => x + off));
  const cuts = cutTimes(body, kit.cutS, beats.filter(x => x < body));

  // ── Footage: walk the clips in story order, using fresh footage first ──
  const cursor = Object.fromEntries(usable.map(c => [c.i, Math.min(0.3, c.duration * 0.1)]));
  const segments = [];
  let k = 0;
  for (let s = 0; s < cuts.length - 1; s++) {
    let dur = cuts[s + 1] - cuts[s];
    let pick = null;
    for (let tries = 0; tries < order.length && !pick; tries++) {
      const c = usable.find(x => x.i === order[(k + tries) % order.length]);
      if (c.duration - cursor[c.i] >= dur) { pick = c; k += tries + 1; }
    }
    if (!pick) { // no fresh footage long enough: reuse the longest clip from its start
      pick = usable.reduce((a, b) => (b.duration > a.duration ? b : a));
      cursor[pick.i] = 0; dur = Math.min(dur, pick.duration); k++;
    }
    segments.push({ clip: pick.i, start: +cursor[pick.i].toFixed(3), dur: +dur.toFixed(3), at: +cuts[s].toFixed(3) });
    cursor[pick.i] += dur;
  }

  // ── Captions: hook over the opening ~2s, then one caption per story beat ──
  const hook = clampWords(w.hook, kit.maxWords) || 'Watch this';
  const caps = sections.map((_, i) => clampWords((w.sections || [])[i], kit.maxWords));
  const hookEnd = Math.min(body * 0.3, Math.max(1.6, segments[0]?.dur || 1.6));
  const span = (body - hookEnd) / (sections.length || 1);
  for (const seg of segments) {
    const mid = seg.at + seg.dur / 2;
    if (seg.at < hookEnd - 0.05) { seg.caption = hook; seg.hook = true; continue; }
    seg.section = Math.max(0, Math.min(caps.length - 1, Math.floor((mid - hookEnd) / span)));
    seg.caption = caps[seg.section] || '';
  }

  return {
    source, kitId: kit.id, brief,
    hook, sections: sections.map((role, i) => ({ role, caption: caps[i] })),
    endTitle: clampWords(w.endTitle, kit.maxWords) || 'Follow for more',
    endSub: clampWords(w.endSub, 10),
    segments, endS, total: +(segments.reduce((a, s) => a + s.dur, 0) + endS).toFixed(2),
  };
}

/** Re-applies edited words (hook / section captions) to the plan's segments. */
export function applyWords(plan, kit, { hook, sections, endTitle, endSub }) {
  const h = clampWords(hook, kit.maxWords);
  const caps = sections.map(s => clampWords(s, kit.maxWords));
  return {
    ...plan, hook: h, endTitle: clampWords(endTitle, kit.maxWords), endSub: clampWords(endSub, 10),
    sections: plan.sections.map((s, i) => ({ ...s, caption: caps[i] })),
    segments: plan.segments.map(seg => seg.hook ? { ...seg, caption: h }
      : { ...seg, caption: caps[seg.section] ?? seg.caption }),
  };
}

/** The factory-style QA gate, run before rendering. Returns [{ok, text}]. */
export function qa(plan, kit, { musicNamed } = {}) {
  const tooLong = [plan.hook, ...plan.sections.map(s => s.caption)].filter(c => words(c).length > kit.maxWords);
  return [
    { ok: plan.total >= kit.lengthS[0] - 1 && plan.total <= kit.lengthS[1] + 1, text: `Length ${plan.total.toFixed(1)}s (kit: ${kit.lengthS[0]}-${kit.lengthS[1]}s)` },
    { ok: !!plan.hook, text: 'Hook in the first 2 seconds' },
    { ok: tooLong.length === 0, text: `Every caption ${kit.maxWords} words or fewer` },
    { ok: plan.sections.every(s => s.caption), text: 'A caption for every story beat' },
    { ok: true, warn: musicNamed, text: musicNamed ? 'Music: make sure you have the right to use this track' : 'Original clip sound kept' },
  ];
}
