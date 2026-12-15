// The Content Factory's pre-production shape, used by Vidacut's Script Room.
//
// A "skeleton" is what the factory builds before anything is shot or generated: the hook, a beat-by-beat
// timeline (time | picture | on-screen text | voiceover), a Higgsfield shot list with a credit estimate, the
// caption and the credits line. The field names follow the factory's feed fields (v4), so a skeleton made
// here can be handed to the floor as is, and a factory job opened from TrendSync fills it straight in.
//
// Nothing here generates video or spends credits. A shot list always leaves with estimateApprovedAt: null,
// which is the factory's rule: nothing generates until Trev approves the shot list and estimate.

import { getKit } from '../autoedit/kits';

export const SCHEMA_VERSION = 1;
const STORE_KEY = 'vc_factory_skeleton';
const AI_URL = 'https://text.pollinations.ai/';

export const FORMATS = [
  { id: 'reel', label: 'Reel' },
  { id: 'carousel', label: 'Carousel' },
  { id: 'story', label: 'Story' },
];

export const PURPOSES = ['hook', 'transition', 'b-roll', 'hero', 'cover-still'];
export const MODES = [
  { id: 't2v', label: 'Text to video' },
  { id: 'i2v', label: 'Photo to video' },
  { id: 'image', label: 'Still image' },
];

// Higgsfield's cheapest-first ladder, as the factory uses it. Rates are credits per second of video
// (list prices read on 13 Dec 2026); quote live in Higgsfield before generating.
export const MODELS = [
  { id: 'grok_video_v15_lite', label: 'Grok Imagine 1.5 Lite', perS: 1, use: 'Atmosphere, parallax on stills, abstract B-roll' },
  { id: 'minimax_hailuo', label: 'Minimax Hailuo', perS: 1, use: 'People, hands and food in motion' },
  { id: 'kling_4_0_flash', label: 'Kling 4.0 Flash', perS: 1.5, use: 'Product orbits, smoother camera moves' },
  { id: 'magi_2', label: 'MAGI-2', perS: 2.5, use: 'Hero shots only' },
  { id: 'gpt_image_2_6', label: 'Still image', perImage: 1, use: 'Carousel or Story stills, covers' },
];
export const getModel = id => MODELS.find(m => m.id === id) || MODELS[0];

// The factory's "NOT" clause: text, logos and likenesses are never generated.
export const NOT_CLAUSE = "NOT: readable text, logos, extra fingers, real people's likeness";
export const HOOK_MAX_WORDS = 8;

const uid = () => Math.random().toString(36).slice(2, 9);
const clean = (s, n = 400) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const wordCount = s => clean(s, 2000).split(' ').filter(Boolean).length;

// ─── Shots ────────────────────────────────────────────────────────────────────

// [subject] + [setting] + [lighting] + [camera move] + [mood] + [page style] + 9:16 + duration + NOT
export function buildPrompt(parts, promptStyle, durationS, mode = 't2v') {
  const p = parts || {};
  const body = [p.subject, p.setting, p.lighting, p.camera, p.mood].map(x => clean(x, 160).replace(/[.!?;:,]+$/, '')).filter(Boolean);
  if (promptStyle) body.push(clean(promptStyle, 300));
  body.push('9:16');
  if (mode !== 'image' && durationS) body.push(`${durationS}s`);
  return `${body.join(', ')}, ${NOT_CLAUSE}`;
}

export function estimateShot(shot) {
  const m = getModel(shot.model);
  if (shot.mode === 'image' || m.perImage) return m.perImage || 1;
  const d = Math.max(1, Number(shot.durationS) || 4);
  return Math.round(m.perS * d * 2) / 2; // to the half credit, like Higgsfield's quotes
}

// Cheap by default; the hero model only for a hero shot; Hailuo when people, hands or food move.
export function pickModel(purpose, subject = '', mode = 't2v') {
  if (mode === 'image' || purpose === 'cover-still') return 'gpt_image_2_6';
  if (purpose === 'hero') return 'magi_2';
  if (/\b(person|people|man|woman|hands?|chef|cook|food|eating|customer|crowd|dancer|face)\b/i.test(subject)) return 'minimax_hailuo';
  if (/\b(product|bottle|shoe|car|watch|phone|orbit|packshot)\b/i.test(subject)) return 'kling_4_0_flash';
  return 'grok_video_v15_lite';
}

export function newShot(i = 0, over = {}) {
  const shot = {
    id: `S${i + 1}`, purpose: i === 0 ? 'hook' : 'b-roll', model: 'grok_video_v15_lite', mode: 't2v',
    durationS: 4, resolution: '720p', prompt: '', photoreal: false, status: 'planned', ...over,
  };
  shot.estimate = estimateShot(shot);
  return shot;
}

export function renumberShots(shots) {
  return shots.map((s, i) => ({ ...s, id: `S${i + 1}`, estimate: estimateShot(s) }));
}

// ─── Beats (the timeline template) ────────────────────────────────────────────

const fmt = n => (Number.isInteger(n) ? String(n) : n.toFixed(1));

// Spreads the kit's story beats over the length: hook 0-2s, end card last 2-3s, the rest split evenly.
export function timesFor(count, lengthS) {
  const L = Math.max(6, Number(lengthS) || 20);
  if (count <= 1) return [`0-${fmt(L)}s`];
  const endS = L >= 20 ? 3 : 2;
  const mid = count - 2;
  if (mid === 0) return [`0-${fmt(L - endS)}s`, `${fmt(L - endS)}-${fmt(L)}s`];
  const span = mid > 0 ? (L - 2 - endS) / mid : 0;
  const out = ['0-2s'];
  let t = 2;
  for (let i = 0; i < mid; i++) { const e = i === mid - 1 ? L - endS : Math.round((t + span) * 2) / 2; out.push(`${fmt(t)}-${fmt(e)}s`); t = e; }
  out.push(`${fmt(L - endS)}-${fmt(L)}s`);
  return out;
}

export function newBeat(beat = 'beat', over = {}) {
  return { id: uid(), time: '', beat, picture: '', text: '', vo: '', ...over };
}

export function retime(beats, lengthS) {
  const times = timesFor(beats.length, lengthS);
  return beats.map((b, i) => ({ ...b, time: times[i] }));
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────

export function emptySkeleton(kitId = 'punchy') {
  const kit = getKit(kitId);
  const len = Math.round((kit.lengthS[0] + kit.lengthS[1]) / 2);
  return {
    v: SCHEMA_VERSION, title: '', page: '', jobId: null, trendId: null, formatVariant: 'reel', kitId: kit.id, lengthS: len,
    hook: '', beats: retime(kit.timeline.map(b => newBeat(b)), len), shots: [newShot(0)],
    caption: '', creditsLine: '', promptStyle: '', notes: '', source: 'blank', updatedAt: null,
  };
}

export function loadSkeleton() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (s && s.v === SCHEMA_VERSION && Array.isArray(s.beats) && Array.isArray(s.shots)) return s;
  } catch { /* fall through to a fresh one */ }
  return emptySkeleton();
}

export function saveSkeleton(sk) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ ...sk, updatedAt: new Date().toISOString() })); } catch { /* storage full or blocked */ }
}

export const totalEstimate = sk => sk.shots.reduce((a, s) => a + (Number(s.estimate) || 0), 0);

// The factory's checks that can be made before anything exists (the rest happen in the edit).
export function checks(sk) {
  const kit = getKit(sk.kitId);
  const hookW = wordCount(sk.hook);
  const longCards = sk.beats.filter(b => wordCount(b.text) > kit.maxWords);
  const prompts = sk.shots.filter(s => s.mode !== 'image' || s.prompt);
  const badPrompts = prompts.filter(s => !/NOT:/i.test(s.prompt || '') || !/9:16/.test(s.prompt || ''));
  const photoreal = sk.shots.some(s => s.photoreal);
  const L = Number(sk.lengthS) || 0;
  return [
    { id: 'hook', ok: hookW > 0 && hookW <= HOOK_MAX_WORDS, label: `Hook is ${HOOK_MAX_WORDS} words or less`, detail: hookW ? `${hookW} words` : 'No hook yet' },
    { id: 'cards', ok: longCards.length === 0, label: `Every on-screen card is ${kit.maxWords} words or less`, detail: longCards.length ? `${longCards.length} card${longCards.length > 1 ? 's' : ''} too long` : 'All within the kit' },
    { id: 'length', ok: L >= kit.lengthS[0] && L <= kit.lengthS[1], label: `Length fits ${kit.name} (${kit.lengthS[0]}-${kit.lengthS[1]}s)`, detail: `${L}s` },
    { id: 'prompts', ok: sk.shots.length > 0 && badPrompts.length === 0 && sk.shots.every(s => s.prompt), label: 'Every shot prompt has 9:16 and the NOT clause', detail: sk.shots.some(s => !s.prompt) ? 'Some shots have no prompt' : badPrompts.length ? `${badPrompts.length} to fix` : 'Ready' },
    { id: 'ailabel', ok: true, info: true, label: photoreal ? 'Photoreal shot: switch on the AI label when posting' : 'No photoreal shots: no AI label needed', detail: '' },
  ];
}

// ─── From a factory job (TrendSync / floor) ───────────────────────────────────

// Script text in a job is free text. Lines like "0-2s | picture | text" or "HOOK: ..." become beats.
export function beatsFromScript(script) {
  const lines = String(script || '').split(/\n+/).map(l => l.trim()).filter(Boolean);
  return lines.slice(0, 12).map((l) => {
    const cells = l.split('|').map(c => c.trim());
    const time = /^\d+(\.\d+)?\s*-\s*\d+(\.\d+)?\s*s?$/i.test(cells[0]) ? cells.shift() : '';
    const tag = /^([A-Za-z][\w /-]{1,16}):\s*(.*)$/.exec(cells[0] || '');
    const beat = tag ? tag[1].toLowerCase() : 'beat';
    if (tag) cells[0] = tag[2];
    return newBeat(beat, { time: time ? time.replace(/\s/g, '').replace(/s?$/, 's') : '', picture: clean(cells[0]), text: clean(cells[1] || ''), vo: clean(cells[2] || '') });
  });
}

export function fromJob(job, kitId) {
  const b = job?.brief || {}, st = b.style || {};
  const base = emptySkeleton(kitId);
  const fromScript = beatsFromScript(b.script);
  const beats = fromScript.length ? fromScript : base.beats;
  const hfShots = Array.isArray(job?.higgsfield?.shots) ? job.higgsfield.shots : [];
  const shots = hfShots.length
    ? renumberShots(hfShots.slice(0, 12).map((s, i) => newShot(i, {
      purpose: PURPOSES.includes(s.purpose) ? s.purpose : 'b-roll',
      model: MODELS.some(m => m.id === s.model) ? s.model : 'grok_video_v15_lite',
      mode: MODES.some(m => m.id === s.mode) ? s.mode : 't2v',
      durationS: Number(s.durationS) || 4, resolution: clean(s.resolution, 12) || '720p',
      prompt: clean(s.prompt, 900), photoreal: !!s.photoreal, status: clean(s.status, 12) || 'planned',
    })))
    : base.shots;
  const sk = {
    ...base, title: clean(job?.title, 120), page: clean(job?.page, 60), jobId: job?.id || null,
    formatVariant: /carousel/i.test(job?.format || '') ? 'carousel' : /story/i.test(job?.format || '') ? 'story' : 'reel',
    hook: clean(b.hook, 120), caption: clean(b.caption, 2200), beats, shots,
    promptStyle: [st.mood, st.motion].map(x => clean(x, 160)).filter(Boolean).join(', '),
    notes: [st.layout && `Layout: ${clean(st.layout, 300)}`, b.casting && `Casting: ${clean(b.casting, 300)}`, st.audio && `Audio: ${clean(st.audio, 200)}`].filter(Boolean).join('\n'),
    source: 'job',
  };
  if (!fromScript.length || fromScript.every(x => !x.time)) sk.beats = retime(sk.beats, sk.lengthS);
  return sk;
}

// ─── Generate with AI ─────────────────────────────────────────────────────────

function systemPrompt(kit, sk) {
  return `You write pre-production skeletons for a short-form content factory. You plan; you never invent facts.
House style "${kit.name}": ${kit.voice}
Format: ${sk.formatVariant}, ${sk.lengthS} seconds, 9:16.
Rules:
- The hook stops the scroll in 2 seconds and is at most ${HOOK_MAX_WORDS} words.
- One beat per story step, in order: ${kit.timeline.join(', ')}. Each beat has: picture (what the camera sees), text (on-screen words, at most ${kit.maxWords}), vo (voiceover, may be empty).
- Shots are only for footage the camera cannot get (concept scenes, atmosphere, transitions). 1 to 3 shots. Each shot: purpose (hook|transition|b-roll|hero|cover-still), subject, setting, lighting, camera (one camera move), mood, durationS (3 to 6), photoreal (true or false).
- Never ask a shot for readable text, logos, brand marks or a real, identifiable person.
- Caption: 1-3 short lines, a clear call to action at the end, no more than 5 hashtags.
Reply with JSON only:
{"title":"...","hook":"...","beats":[{"beat":"hook","picture":"...","text":"...","vo":"..."}],"shots":[{"purpose":"hook","subject":"...","setting":"...","lighting":"...","camera":"...","mood":"...","durationS":4,"photoreal":false}],"caption":"..."}`;
}

function normalize(raw, sk) {
  const kit = getKit(sk.kitId);
  const beats = (Array.isArray(raw.beats) ? raw.beats : []).slice(0, 12).map(x => newBeat(clean(x.beat, 20).toLowerCase() || 'beat', {
    picture: clean(x.picture, 300), text: clean(x.text, 120), vo: clean(x.vo, 400),
  }));
  const shots = (Array.isArray(raw.shots) ? raw.shots : []).slice(0, 6).map((x, i) => {
    const purpose = PURPOSES.includes(x.purpose) ? x.purpose : (i === 0 ? 'hook' : 'b-roll');
    const mode = purpose === 'cover-still' ? 'image' : 't2v';
    const durationS = Math.min(10, Math.max(3, Math.round(Number(x.durationS) || 4)));
    return newShot(i, {
      purpose, mode, durationS, photoreal: !!x.photoreal,
      model: pickModel(purpose, `${x.subject} ${x.setting}`, mode),
      prompt: buildPrompt(x, sk.promptStyle, durationS, mode),
    });
  });
  return {
    ...sk,
    title: clean(raw.title, 120) || sk.title,
    hook: clean(raw.hook, 120),
    beats: retime(beats.length ? beats : kit.timeline.map(b => newBeat(b)), sk.lengthS),
    shots: shots.length ? renumberShots(shots) : sk.shots,
    caption: clean(raw.caption, 2200) || sk.caption,
    source: 'ai',
  };
}

// Without the AI: a usable skeleton straight from the brief, so the work never stops.
export function plainSkeleton(brief, sk) {
  const kit = getKit(sk.kitId);
  const parts = String(brief).split(/(?<=[.!?])\s+|\n+/).map(s => clean(s, 200)).filter(Boolean);
  const first = parts[0] || 'Watch this';
  const hook = first.split(' ').slice(0, HOOK_MAX_WORDS).join(' ');
  const beats = kit.timeline.map((b, i) => newBeat(b, {
    picture: i === 0 ? 'Strongest frame first' : b === 'end' ? 'End card' : clean(parts[i] || '', 200),
    text: i === 0 ? hook : b === 'end' ? 'Follow for more' : clean(parts[i] || '', 200).split(' ').slice(0, kit.maxWords).join(' '),
  }));
  const durationS = 4;
  const shot = newShot(0, { purpose: 'hook', durationS, prompt: buildPrompt({ subject: first, camera: 'slow push-in', mood: kit.voice.split('.')[0] }, sk.promptStyle, durationS) });
  return { ...sk, hook, beats: retime(beats, sk.lengthS), shots: [shot], source: 'plain' };
}

export async function generateSkeleton(brief, sk, signal) {
  const kit = getKit(sk.kitId);
  const text = clean(brief, 1500);
  if (!text) throw new Error('Write a line or two about the video first.');
  try {
    const res = await fetch(AI_URL, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'openai', temperature: 0.6, max_tokens: 1400, messages: [
        { role: 'system', content: systemPrompt(kit, sk) },
        { role: 'user', content: `Brief: ${text}${sk.page ? `\nPage: ${sk.page}` : ''}${sk.promptStyle ? `\nPage look for shots: ${sk.promptStyle}` : ''}${sk.notes ? `\nNotes: ${clean(sk.notes, 500)}` : ''}` },
      ] }),
    });
    if (!res.ok) throw new Error(`AI ${res.status}`);
    const out = await res.text();
    const raw = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
    return normalize(raw, sk);
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return plainSkeleton(text, sk);
  }
}

// ─── Hand-offs ────────────────────────────────────────────────────────────────

// The factory's own item shape (feed fields v4): ready to paste into a floor item or a handoff note.
export function toFactory(sk) {
  const shots = sk.shots.map(s => ({
    id: s.id, purpose: s.purpose, model: s.model, mode: s.mode, inputSource: null,
    durationS: s.mode === 'image' ? null : Number(s.durationS) || null, resolution: s.resolution || '720p',
    prompt: s.prompt, estimate: estimateShot(s), actual: null, jobIds: [], status: 'planned', photoreal: !!s.photoreal,
  }));
  return {
    title: sk.title || null,
    page: sk.page || null,
    kit: sk.page || null,
    formatVariant: sk.formatVariant,
    hook: sk.hook,
    script: sk.beats.map(b => [b.time, `${b.beat.toUpperCase()}: ${b.picture}`, b.text, b.vo].filter(Boolean).join(' | ')).join('\n'),
    caption: sk.caption,
    creditsLine: sk.creditsLine || '',
    sources: [],
    higgsfield: { shots, estimateTotal: shots.reduce((a, s) => a + s.estimate, 0), estimateApprovedAt: null, actualTotal: null },
    aiLabel: shots.some(s => s.photoreal),
    editorJobId: sk.jobId || null,
    trendId: sk.trendId || null,
    madeIn: 'vidacut-script-room',
  };
}

const cell = s => String(s || '').replace(/\|/g, '/').replace(/\n/g, ' ');
export function toMarkdown(sk) {
  const kit = getKit(sk.kitId);
  return [
    `# ${sk.title || 'Untitled'}${sk.page ? ` · ${sk.page}` : ''}`,
    `${sk.formatVariant} · ${sk.lengthS}s · ${kit.name}`,
    '', `**Hook:** ${sk.hook || '—'}`, '',
    '## Timeline', '| Time | Picture | On-screen text | Voiceover |', '|---|---|---|---|',
    ...sk.beats.map(b => `| ${cell(b.time)} | ${cell(`${b.beat.toUpperCase()}: ${b.picture}`)} | ${cell(b.text)} | ${cell(b.vo)} |`),
    '', `## Higgsfield shot list (estimate ${totalEstimate(sk)} credits, not approved)`,
    '| Shot | Purpose | Model | Mode | Secs | Est. | Prompt |', '|---|---|---|---|---|---|---|',
    ...sk.shots.map(s => `| ${s.id} | ${s.purpose} | ${s.model} | ${s.mode} | ${s.mode === 'image' ? '—' : s.durationS} | ${estimateShot(s)} | ${cell(s.prompt)} |`),
    '', '## Caption', sk.caption || '—',
    sk.creditsLine ? `\n${sk.creditsLine}` : '',
    sk.notes ? `\n## Notes\n${sk.notes}` : '',
  ].join('\n');
}

// Into the Script tab's scenes and the Shot List tab's rows.
export function toScenes(sk) {
  return sk.beats.map((b, i) => ({
    id: Date.now() + i, scene: String(i + 1),
    voiceover: b.vo || '',
    action: [b.time && `[${b.time}]`, b.picture, b.text && `On screen: "${b.text}"`].filter(Boolean).join(' '),
  }));
}

const ANGLE_FROM = [[/drone|aerial/i, 'Drone / Aerial'], [/pov/i, 'POV'], [/close/i, 'Close-Up'], [/low angle/i, 'Low Angle'], [/high angle|top.down|overhead/i, 'High Angle'], [/medium|mid/i, 'Medium']];
export function toShotRows(sk) {
  return sk.shots.map((s, i) => ({
    id: Date.now() + i, scene: s.id, description: s.prompt.replace(`, ${NOT_CLAUSE}`, ''),
    angle: (ANGLE_FROM.find(([re]) => re.test(s.prompt)) || [null, 'Wide'])[1],
    duration: s.mode === 'image' ? '' : String(s.durationS), notes: `${s.purpose} · ${getModel(s.model).label} · about ${estimateShot(s)} credits`,
    image: null, imageLoading: false,
  }));
}

// The words the AI edit works from (Vidacut's brief box takes up to 1200 characters).
export function toEditBrief(sk) {
  return [
    sk.title && `${sk.title}${sk.page ? ` for ${sk.page}` : ''}.`,
    sk.hook && `Hook: ${sk.hook}`,
    sk.beats.length && `Beats: ${sk.beats.map(b => `${b.beat}: ${b.text || b.picture}`).join(' / ')}`,
    sk.caption && `Caption: ${sk.caption}`,
  ].filter(Boolean).join('\n').slice(0, 1200);
}

// ─── From the Script tab (scenes) ─────────────────────────────────────────────

// The Script tab's scenes ({ scene, voiceover, action }) as the factory's shot list: one beat per scene, a hook of
// 8 words or fewer, and Higgsfield shots for the scenes the camera can't get. Title, page, caption and the page look
// already in the skeleton are kept. Nothing is generated and no credits are spent.
// Scenes sent over from the skeleton carry "[0-2s]" and 'On screen: "..."' in their action; the picture is the rest.
const pictureOf = a => clean(a, 600).replace(/^\[[^\]]{1,20}\]\s*/, '').replace(/\s*On screen:\s*"[^"]*"\s*$/i, '').trim();
const usable = scenes => (Array.isArray(scenes) ? scenes : [])
  .map(s => ({ vo: clean(s?.voiceover, 600), action: pictureOf(s?.action) }))
  .filter(s => s.vo || s.action)
  .slice(0, 12);

const words = (s, n) => clean(s, 400).replace(/[.!?;:,]+$/, '').split(' ').filter(Boolean).slice(0, n).join(' ');
const firstClause = s => clean(s, 400).split(/(?<=[.!?])\s+|\s+[–—-]\s+|;\s*/)[0] || '';

// Scenes a camera can film anyway (someone talking to camera, a screen recording) don't need a generated shot.
// End cards, logos and titles are built in the edit, never generated.
const FILMABLE = /\b(talking head|to camera|selfie|face ?cam|screen ?(record|cap)|interview|i say|we say|on camera|webcam|green ?screen|end ?card|logo|title card|text on screen|lower third)\b/i;
const CAMERA = [
  [/drone|aerial|bird'?s/i, 'slow aerial drift'], [/orbit|360|around the/i, 'slow orbit'], [/close|macro|detail/i, 'slow macro push-in'],
  [/pov|first.person/i, 'handheld POV walk'], [/reveal|pull back|zoom out/i, 'slow pull-back reveal'], [/track|follow|walk/i, 'smooth tracking shot'],
];
const cameraFor = t => (CAMERA.find(([re]) => re.test(t)) || [null, 'slow push-in'])[1];
const LIGHT = [[/night|neon|midnight|dark/i, 'low practical light, neon glow'], [/sunset|golden/i, 'warm golden-hour light'], [/morning|sunrise/i, 'soft morning light'], [/studio|product/i, 'soft studio key light']];
const lightFor = t => (LIGHT.find(([re]) => re.test(t)) || [null, 'soft natural light'])[1];

// Beat names: the first scene is the hook and the last the end card, the middle follows the kit's own order.
function beatNames(n, kit) {
  if (n === 1) return ['hook'];
  const mid = kit.timeline.filter(b => b !== 'hook' && b !== 'end');
  return Array.from({ length: n }, (_, i) => (i === 0 ? 'hook' : i === n - 1 ? 'end' : mid[(i - 1) % Math.max(1, mid.length)] || 'beat'));
}

function lengthFor(n, kit) {
  const [lo, hi] = kit.lengthS;
  return Math.max(lo, Math.min(hi, Math.round(n * 3.5 + 1)));
}

function shotFrom(i, scene, sceneNo, sk, over = {}) {
  const t = `${scene.action} ${scene.vo}`;
  const purpose = over.purpose || (i === 0 && sceneNo === 1 ? 'hook' : 'b-roll');
  const mode = purpose === 'cover-still' ? 'image' : 't2v';
  const durationS = Math.min(10, Math.max(3, Math.round(Number(over.durationS) || 4)));
  const parts = {
    subject: over.subject || words(firstClause(scene.action || scene.vo), 18),
    setting: over.setting || '', lighting: over.lighting || lightFor(t),
    camera: over.camera || cameraFor(t), mood: over.mood || '',
  };
  return newShot(i, {
    purpose, mode, durationS, photoreal: !!over.photoreal, scene: sceneNo,
    model: pickModel(purpose, `${parts.subject} ${parts.setting}`, mode),
    prompt: buildPrompt(parts, sk.promptStyle, durationS, mode),
  });
}

// Without the AI: straight from the scenes, so the button always gives a shot list.
export function plainFromScenes(scenes, sk) {
  const kit = getKit(sk.kitId);
  const rows = usable(scenes);
  if (!rows.length) throw new Error('Write at least one scene first.');
  const names = beatNames(rows.length, kit);
  const lengthS = lengthFor(rows.length, kit);
  const hookMax = Math.min(HOOK_MAX_WORDS, kit.maxWords); // the hook is also the first on-screen card
  // A hook already picked (the factory path's hook step, or typed by hand) stays; otherwise it comes from scene 1.
  const hook = words(sk.hook, hookMax) || words(firstClause(rows[0].vo || rows[0].action), hookMax);
  const beats = rows.map((r, i) => newBeat(names[i], {
    picture: r.action,
    text: i === 0 ? hook : words(firstClause(r.vo || r.action), kit.maxWords),
    vo: r.vo,
  }));
  const wanted = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.action && !FILMABLE.test(`${r.action} ${r.vo}`)).slice(0, 3);
  const pick = wanted.length ? wanted : [{ r: rows[0], i: 0 }];
  const shots = renumberShots(pick.map(({ r, i }, j) => shotFrom(j, r, i + 1, sk)));
  return { ...sk, lengthS, hook, beats: retime(beats, lengthS), shots, source: 'script-plain' };
}

function scenesPrompt(kit, sk, n) {
  return `You turn a finished video script into a pre-production shot list for a short-form content factory. You plan; you never invent facts that are not in the script.
House style "${kit.name}": ${kit.voice}
Format: ${sk.formatVariant}, 9:16.
The script has ${n} scenes, numbered from 1. Keep every scene, in order, as one beat.
Rules:
- hook: stops the scroll in 2 seconds, at most ${Math.min(HOOK_MAX_WORDS, kit.maxWords)} words, taken from the script's own opening idea.
- texts: exactly ${n} strings, the on-screen words for each scene, at most ${kit.maxWords} words each, readable on mute.
- shots: only for scenes the camera cannot simply film (concept scenes, atmosphere, transitions, a hero moment). 1 to 3 shots. Skip scenes of someone talking to camera, a screen recording, or an end card, logo or title. Each shot: scene (its scene number), purpose (hook|transition|b-roll|hero|cover-still), subject, setting, lighting, camera (one camera move), mood, durationS (3 to 6), photoreal (true or false).
- Never ask a shot for readable text, logos, brand marks or a real, identifiable person.
- caption: 1-3 short lines with a clear call to action at the end, no more than 5 hashtags.
Reply with JSON only:
{"title":"...","hook":"...","texts":["..."],"shots":[{"scene":1,"purpose":"hook","subject":"...","setting":"...","lighting":"...","camera":"...","mood":"...","durationS":4,"photoreal":false}],"caption":"..."}`;
}

export async function skeletonFromScenes(scenes, sk, signal) {
  const kit = getKit(sk.kitId);
  const plain = plainFromScenes(scenes, sk); // also checks there is something to work with
  const rows = usable(scenes);
  const script = rows.map((r, i) => `Scene ${i + 1}\nVoiceover: ${r.vo || '(none)'}\nAction: ${r.action || '(none)'}`).join('\n\n');
  try {
    const res = await fetch(AI_URL, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'openai', temperature: 0.4, max_tokens: 1400, messages: [
        { role: 'system', content: scenesPrompt(kit, sk, rows.length) },
        { role: 'user', content: `${script}${sk.page ? `\n\nPage: ${sk.page}` : ''}${sk.promptStyle ? `\nPage look for shots: ${sk.promptStyle}` : ''}` },
      ] }),
    });
    if (!res.ok) throw new Error(`AI ${res.status}`);
    const out = await res.text();
    const raw = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
    const texts = Array.isArray(raw.texts) ? raw.texts : [];
    const hook = clean(sk.hook) ? plain.hook : (words(raw.hook, Math.min(HOOK_MAX_WORDS, kit.maxWords)) || plain.hook);
    const beats = plain.beats.map((b, i) => ({ ...b, text: i === 0 ? hook : (words(texts[i], kit.maxWords) || b.text) }));
    const shots = (Array.isArray(raw.shots) ? raw.shots : [])
      .filter(x => Number.isInteger(Number(x?.scene)) && Number(x.scene) >= 1 && Number(x.scene) <= rows.length)
      .slice(0, 6)
      .map((x, j) => {
        const n = Number(x.scene);
        return shotFrom(j, rows[n - 1], n, sk, {
          purpose: PURPOSES.includes(x.purpose) ? x.purpose : undefined,
          subject: clean(x.subject, 160), setting: clean(x.setting, 160), lighting: clean(x.lighting, 120),
          camera: clean(x.camera, 80), mood: clean(x.mood, 80), durationS: x.durationS, photoreal: x.photoreal === true,
        });
      });
    return {
      ...plain,
      title: sk.title || clean(raw.title, 120),
      hook, beats,
      shots: shots.length ? renumberShots(shots) : plain.shots,
      caption: sk.caption || clean(raw.caption, 2200),
      source: 'script-ai',
    };
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return plain;
  }
}

// The prompts alone, numbered, ready to paste into Higgsfield one by one.
export function toHiggsfieldPrompts(sk) {
  return sk.shots.map(s => {
    const m = getModel(s.model);
    const len = s.mode === 'image' ? 'still' : `${s.durationS}s`;
    return `${s.id}${s.scene ? ` (scene ${s.scene})` : ''} · ${s.purpose} · ${m.label} · ${len} · about ${estimateShot(s)} credits\n${s.prompt}`;
  }).join('\n\n') + `\n\nTotal estimate: ${totalEstimate(sk)} credits. Not approved: nothing generates until Trev approves the shot list.`;
}
