// The factory path through Script & Brief: brief -> hook -> script -> shot list -> treatment -> edit.
// Each step uses the Content Factory's rules (hook of 8 words or fewer, the kit's beats and card length, the
// Higgsfield prompt formula) and fills the next tab, so pre-production moves forward one press at a time.
// The AI steps are written by the Content Factory itself (Trev's Claude or Avoni): each step becomes a request in
// the factory queue with its rules and the plan so far, and the answer fills the step. Every step also has a plain
// version that works at once from what is already written. Nothing here generates video or spends Higgsfield credits.

import { getKit } from '../autoedit/kits';
import { HOOK_MAX_WORDS, wordCount, newBeat, retime, skeletonRequest, fromSkeletonAnswer } from './skeleton';

const clean = (s, n = 400) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const words = (s, n) => clean(s).replace(/^["'“”]+|["'“”.!?;:,]+$/g, '').split(' ').filter(Boolean).slice(0, n).join(' ');

export const STEPS = [
  { id: 'brief', label: 'Brief', tab: 'factory', does: 'Say what the video is, or start from a factory trend or job.' },
  { id: 'hook', label: 'Hook', tab: 'factory', does: 'Three factory hooks of 8 words or fewer. Pick one.' },
  { id: 'script', label: 'Script', tab: 'script', does: "Scenes in the kit's beat order, written around your hook." },
  { id: 'shots', label: 'Shot list', tab: 'factory', does: 'Higgsfield prompts and a credit estimate for the scenes the camera cannot film.' },
  { id: 'treatment', label: 'Treatment', tab: 'treatment', does: 'Vision, tone, look, music and audience from the plan so far.' },
  { id: 'edit', label: 'Edit', tab: null, does: 'Open the AI edit with the plan filled in, or copy it for the factory.' },
];

export const TREATMENT_KEYS = ['vision', 'tone', 'references', 'palette', 'music', 'audience'];
export const emptyTreatment = () => Object.fromEntries(TREATMENT_KEYS.map(k => [k, '']));

const hasScenes = scenes => (scenes || []).some(s => clean(s.voiceover) || clean(s.action));

// Which steps are done, from what is on the page. A step counts once its own output exists.
export function stepState({ brief, sk, scenes, treatment, shotsReady }) {
  const done = {
    brief: !!(clean(brief) || clean(sk.title) || sk.jobId),
    hook: !!clean(sk.hook),
    script: hasScenes(scenes),
    shots: !!shotsReady && sk.shots.some(s => s.prompt),
    treatment: TREATMENT_KEYS.some(k => clean(treatment?.[k])),
    edit: false,
  };
  const next = STEPS.find(s => !done[s.id])?.id || 'edit';
  return { done, next };
}

// What the plan is about so far, for any step that needs context.
export function planText(brief, sk, scenes) {
  const sceneText = (scenes || []).filter(s => clean(s.voiceover) || clean(s.action)).slice(0, 8)
    .map((s, i) => `${i + 1}. ${clean(s.voiceover, 200)} ${clean(s.action, 200)}`.trim()).join('\n');
  return [
    clean(brief, 1200) && `Brief: ${clean(brief, 1200)}`,
    sk.title && `Title: ${sk.title}`, sk.page && `Page: ${sk.page}`,
    sk.hook && `Hook: ${sk.hook}`,
    sceneText && `Script:\n${sceneText}`,
    sk.notes && `Notes: ${clean(sk.notes, 400)}`,
  ].filter(Boolean).join('\n');
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export const hookLimit = kitId => Math.min(HOOK_MAX_WORDS, getKit(kitId).maxWords);

const CTA = /^(cta|call to action)\s*[:-]\s*/i;
// The brief's sentences, without labels; the call to action kept apart for the end card.
function sentences(text) {
  const all = String(text || '').replace(/^(Brief|Title|Page|Hook|Notes):\s*/gim, '').split(/(?<=[.!?])\s+|\n+/).map(p => clean(p, 300)).filter(Boolean);
  return { body: all.filter(p => !CTA.test(p) && !/^Script:?$/i.test(p)), cta: (all.find(p => CTA.test(p)) || '').replace(CTA, '') };
}

function plainHooks(text, kitId) {
  const n = hookLimit(kitId);
  const parts = sentences(text).body.map(p => words(p, n)).filter(p => wordCount(p) >= 2);
  return [...new Set(parts.length ? parts : ['Watch this before you scroll'])].slice(0, 3);
}

export function hookRequest(ctx, sk) {
  const kit = getKit(sk.kitId);
  const n = hookLimit(sk.kitId);
  if (!clean(ctx)) throw new Error('Write a line in the brief first, or start from a factory trend or job.');
  return {
    instructions: `You write scroll-stopping hooks for a short-form content factory. House style "${kit.name}": ${kit.voice}
Rules: 3 different hooks, each at most ${n} words, readable on mute in 2 seconds, no hashtags, no emoji, no claims that are not in the brief. Use different angles: a question, a bold claim, a curiosity gap.
Reply with JSON only: {"hooks":["...","...","..."]}`,
    prompt: ctx,
  };
}

export const plainHookList = (ctx, sk) => plainHooks(ctx, sk.kitId);

// The factory's hooks, checked against the kit (length, at least two words). Falls back to the plain ones.
export function hooksFromAnswer(raw, ctx, sk) {
  const n = hookLimit(sk.kitId);
  const hooks = (Array.isArray(raw?.hooks) ? raw.hooks : []).map(h => words(h, n)).filter(h => wordCount(h) >= 2);
  return hooks.length ? [...new Set(hooks)].slice(0, 3) : plainHooks(ctx, sk.kitId);
}

// ─── Script ───────────────────────────────────────────────────────────────────

// The factory skeleton written around the chosen hook; the hook is kept exactly as picked.
// Without the AI: hook card first, one beat per sentence of the brief, the call to action on the end card.
export function plainScript(brief, sk) {
  const kit = getKit(sk.kitId);
  const { body, cta } = sentences(brief);
  const hook = clean(sk.hook) || words(body[0] || sk.title || 'Watch this', hookLimit(sk.kitId));
  const middle = kit.timeline.filter(b => b !== 'hook' && b !== 'end');
  const rest = body.slice(1);
  const beats = [
    newBeat('hook', { picture: clean(body[0], 300) || 'Strongest frame first', text: words(hook, kit.maxWords), vo: clean(body[0], 300) }),
    ...middle.map((b, i) => newBeat(b, { picture: clean(rest[i], 300), text: words(rest[i] || '', kit.maxWords), vo: clean(rest[i], 300) })),
    newBeat('end', { picture: 'End card', text: words(cta || 'Follow for more', kit.maxWords), vo: clean(cta, 200) }),
  ].filter((b, i, all) => i === 0 || i === all.length - 1 || b.picture);
  return { ...sk, hook, beats: retime(beats, sk.lengthS), source: 'plain' };
}

// The factory skeleton written around the chosen hook; the hook is kept exactly as picked.
export function scriptRequest(brief, sk) {
  const hook = clean(sk.hook);
  const text = [clean(brief, 1300) || clean(sk.title), hook && `Open on this exact hook: "${hook}"`].filter(Boolean).join('\n');
  if (!clean(text)) throw new Error('Write a line in the brief first, or start from a factory trend or job.');
  return skeletonRequest(text, sk);
}

export function scriptFromAnswer(raw, brief, sk) {
  const hook = clean(sk.hook);
  const next = fromSkeletonAnswer(raw, sk);
  if (!next.beats.some(b => clean(b.picture) || clean(b.vo))) return plainScript(clean(brief, 1500) || clean(sk.title), sk);
  if (!hook) return next;
  const beats = next.beats.map((b, i) => (i === 0 ? { ...b, text: words(hook, getKit(sk.kitId).maxWords) } : b));
  return { ...next, hook, beats };
}

// ─── Treatment ────────────────────────────────────────────────────────────────

const MUSIC = { punchy: 'Fast, beat-led track with hard hits on the cuts', explainer: 'Light, steady bed under the voice, low enough to read on mute', cinematic: 'Slow, atmospheric score that builds to the last shot', promo: 'Upbeat, bright track that lifts on the offer', lifestyle: 'Warm, easy track with a natural groove' };

export function plainTreatment(sk) {
  const kit = getKit(sk.kitId);
  const audio = /Audio:\s*([^\n]+)/i.exec(sk.notes || '')?.[1];
  return {
    vision: [sk.title, sk.hook && `Opens on "${sk.hook}"`, sk.beats?.length && `then ${sk.beats.slice(1).map(b => b.beat).join(', ')}`].filter(Boolean).join('. '),
    tone: kit.voice,
    references: `${kit.name}: ${kit.blurb}`,
    palette: clean(sk.promptStyle) || `Base ${kit.palette.base}, text ${kit.palette.text}, accent ${kit.palette.accent}`,
    music: clean(audio) || MUSIC[kit.id] || MUSIC.punchy,
    audience: sk.page ? `People who follow ${sk.page}` : '',
  };
}

export function treatmentRequest(ctx, sk) {
  const kit = getKit(sk.kitId);
  return {
    instructions: `You write a one-page creative treatment for a short-form 9:16 video made by a content factory. House style "${kit.name}": ${kit.voice}
Use only what the plan says; do not invent names, brands or facts. Each field is 1-3 plain sentences.
Fields: vision (the big idea), tone (tone and voice), references (kinds of films, ads or creators to look at, no links), palette (colour and look), music (genre, tempo, where it lifts), audience (who it is for and what they care about).
Reply with JSON only: {"vision":"...","tone":"...","references":"...","palette":"...","music":"...","audience":"..."}`,
    prompt: ctx,
  };
}

export function treatmentFromAnswer(raw, sk) {
  const base = plainTreatment(sk);
  return Object.fromEntries(TREATMENT_KEYS.map(k => [k, clean(raw?.[k], 600) || base[k]]));
}

// ─── Trends (TrendSync) ───────────────────────────────────────────────────────

export function briefFromTrend(t) {
  return [
    `Ride the trend "${clean(t.title, 120)}"${t.platform ? ` on ${clean(t.platform, 30)}` : ''}.`,
    clean(t.description, 500),
    t.format_pattern && `Format: ${clean(t.format_pattern, 300)}`,
    t.sound_title && `Sound: ${clean(t.sound_title, 80)}${t.sound_artist ? ` by ${clean(t.sound_artist, 60)}` : ''}`,
  ].filter(Boolean).join('\n').slice(0, 1500);
}
