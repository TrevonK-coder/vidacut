// Style kits for the AI edit. Same shape as the Content Factory editor packs
// (length, pace, text rule, placement, grade, timeline), but machine-readable so
// the renderer can follow them exactly. In-house page kits are loaded separately
// for signed-in editors; these general kits are public.
//
// cutS:      min/max seconds between cuts (snapped to the music's beats when there is music)
// maxWords:  most words on one caption card
// caption:   pos 'top' | 'center' | 'lower'; style 'box' | 'outline'
// grade:     colour settings in effectsProcessor's format
// timeline:  the story beats; 'hook' and 'end' are placed automatically, the rest split the middle

export const KITS = [
  {
    id: 'punchy',
    name: 'Punchy Reel',
    blurb: 'Fast cuts on the beat, big bold captions. Built to stop the scroll.',
    voice: 'Short, confident, a little cheeky. One idea per card. Talk to the viewer as "you".',
    palette: { base: '#0A0A0C', text: '#FFFFFF', accent: '#FF2E4D' },
    font: 'ArchivoBlack.ttf', caps: true,
    lengthS: [12, 30], cutS: [0.8, 1.6], maxWords: 6,
    caption: { pos: 'top', style: 'box' },
    grade: { contrast: 25, saturation: 15, vignette: 20 },
    transition: 'cut',
    timeline: ['hook', 'build', 'turn', 'payoff', 'end'],
    endCard: true,
  },
  {
    id: 'explainer',
    name: 'Clean Explainer',
    blurb: 'Clear steps, readable captions, steady pace. For tips, how-tos and services.',
    voice: 'Friendly expert. Plain words, numbers where they help, one step per card.',
    palette: { base: '#0D1322', text: '#FFFFFF', accent: '#4DA3FF' },
    font: 'InterExtraBold.ttf', caps: false,
    lengthS: [20, 45], cutS: [2, 3.2], maxWords: 8,
    caption: { pos: 'lower', style: 'box' },
    grade: { brightness: 3, contrast: 8, saturation: 8 },
    transition: 'cut',
    timeline: ['hook', 'problem', 'step', 'step', 'step', 'result', 'end'],
    endCard: true,
  },
  {
    id: 'cinematic',
    name: 'Cinematic Story',
    blurb: 'Slower, moody cuts with soft fades and few words. For events, travel and brand films.',
    voice: 'Calm and evocative. Few words, each one earns its place. No hashtags, no emoji.',
    palette: { base: '#050505', text: '#F4F1EA', accent: '#E0B060' },
    font: 'PlayfairDisplayBold.ttf', caps: false,
    lengthS: [20, 60], cutS: [2.5, 4.2], maxWords: 7,
    caption: { pos: 'center', style: 'outline' },
    grade: { contrast: 30, saturation: -20, vignette: 40, highlights: -20, shadows: -15 },
    transition: 'fade',
    timeline: ['hook', 'world', 'moment', 'feeling', 'end'],
    endCard: true,
  },
  {
    id: 'promo',
    name: 'Brand Promo',
    blurb: 'Product or service up front, offer in the middle, clear call to action at the end.',
    voice: 'Upbeat and direct. Lead with the benefit, name the offer, end with exactly what to do next.',
    palette: { base: '#101010', text: '#FFFFFF', accent: '#FFE600' },
    font: 'BebasNeue.ttf', caps: true,
    lengthS: [15, 30], cutS: [1.2, 2.2], maxWords: 6,
    caption: { pos: 'center', style: 'box' },
    grade: { brightness: 4, contrast: 18, saturation: 22 },
    transition: 'cut',
    timeline: ['hook', 'benefit', 'proof', 'offer', 'end'],
    endCard: true,
  },
  {
    id: 'lifestyle',
    name: 'Warm Lifestyle',
    blurb: 'Warm colour, relaxed rhythm. For food, places, fashion and day-in-the-life.',
    voice: 'Warm and sensory. Describe taste, texture, light. Casual, like texting a friend.',
    palette: { base: '#1A120B', text: '#FFF8EE', accent: '#FF9A6B' },
    font: 'InterExtraBold.ttf', caps: false,
    lengthS: [15, 40], cutS: [1.6, 2.8], maxWords: 7,
    caption: { pos: 'lower', style: 'outline' },
    grade: { temperature: 30, saturation: 12, contrast: 12, grain: 10, vignette: 20 },
    transition: 'fade',
    timeline: ['hook', 'detail', 'detail', 'moment', 'end'],
    endCard: true,
  },
];

export const FORMATS = [
  { id: '9:16', label: 'Reel / TikTok', w: 1080, h: 1920 },
  { id: '1:1', label: 'Square post', w: 1080, h: 1080 },
  { id: '16:9', label: 'YouTube / wide', w: 1920, h: 1080 },
];

// 'fast' renders at 720p wide-side scaling; much quicker in the browser, fine for drafts and phones.
export const QUALITIES = [
  { id: 'fast', label: 'Fast (720p)', scale: 2 / 3 },
  { id: 'hd', label: 'HD (1080p)', scale: 1 },
];

export const getKit = id => KITS.find(k => k.id === id) || KITS[0];
export const getFormat = id => FORMATS.find(f => f.id === id) || FORMATS[0];
