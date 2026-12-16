/**
 * Word-by-word captions for export, written as an ASS subtitle file that ffmpeg's libass draws.
 * Same look as the preview: a short line of words, the word being said lit up (karaoke), grown (pop),
 * on a highlight (box) or appearing as it's said (reveal).
 */
export const FONT_FAMILY = {
  'ArchivoBlack.ttf': 'Archivo Black', 'BebasNeue.ttf': 'Bebas Neue',
  'InterExtraBold.ttf': 'Inter ExtraBold', 'PlayfairDisplayBold.ttf': 'Playfair Display',
};
const SIZES = { sm: 0.058, md: 0.075, lg: 0.095 };

// '#RRGGBB' → ASS '&H00BBGGRR'
const col = (hex, a = 0) => {
  const h = String(hex || '#ffffff').replace('#', '').padEnd(6, 'f');
  return `&H${a.toString(16).padStart(2, '0').toUpperCase()}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
};
const ts = s => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, sec = Math.floor(cs / 100) % 60, c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
};
const clean = w => String(w).replace(/[{}\\]/g, '').replace(/\s+/g, ' ').trim();

/** One line of the cue with word k emphasised, as ASS text with override tags. */
export function lineText(words, k, style, { accent, text, caps, size }) {
  const parts = words.map((x, i) => {
    let w = clean(x.w); if (caps) w = w.toUpperCase();
    if (style === 'reveal') return i <= k ? w : `{\\alpha&HFF&}${w}{\\alpha&H00&}`;
    if (i !== k) return w;
    if (style === 'pop') return `{\\c${col(accent)}\\fscx122\\fscy122}${w}{\\c${col(text)}\\fscx100\\fscy100}`;
    if (style === 'box') return `{\\3c${col(accent)}\\bord${Math.round(size * 0.22)}\\shad0}${w}{\\3c&H000000&\\bord${Math.max(2, Math.round(size * 0.08))}}`;
    return `{\\c${col(accent)}}${w}{\\c${col(text)}}`;
  });
  return parts.join(' ');
}

/**
 * cues: [{ t0, t1, words: [{ w, t0, t1 }] }] in timeline seconds; window: the shot's [at, at + dur).
 * Returns the .ass file text with times relative to the shot, or '' when no caption falls in it.
 */
export function buildASS({ cues, at, dur, W, H, kit, opts = {} }) {
  const style = opts.style || 'karaoke';
  const size = Math.round(Math.min(W, H) * (SIZES[opts.size] || SIZES.md));
  const family = FONT_FAMILY[kit.font] || 'Inter ExtraBold';
  const text = kit.palette.text || '#ffffff';
  const accent = kit.palette.accent || '#facc15';
  const caps = opts.caps ?? kit.caps;
  const pos = opts.pos || 'lower';
  const align = pos === 'top' ? 8 : pos === 'center' ? 5 : 2;
  const marginV = pos === 'top' ? Math.round(H * 0.13) : pos === 'center' ? 0 : Math.round(H * 0.28);
  const events = [];
  const end = at + dur;
  for (const c of cues) {
    if (c.t1 <= at || c.t0 >= end) continue;
    // One event per stretch where a given word is the one being said.
    const marks = [c.t0, ...c.words.slice(1).map(x => x.t0), c.t1];
    for (let k = 0; k < c.words.length; k++) {
      const a = Math.max(marks[k], at), b = Math.min(marks[k + 1], end);
      if (b - a < 0.02) continue;
      events.push(`Dialogue: 0,${ts(a - at)},${ts(b - at)},Cap,,0,0,0,,${lineText(c.words, k, style, { accent, text, caps, size })}`);
    }
  }
  if (!events.length) return '';
  const outline = Math.max(2, Math.round(size * 0.08));
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${W}`, `PlayResY: ${H}`, 'WrapStyle: 0', 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Cap,${family},${size},${col(text)},${col(accent)},&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,${outline},${Math.round(size * 0.05)},${align},${Math.round(W * 0.08)},${Math.round(W * 0.08)},${marginV},1`,
    '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events, '',
  ].join('\n');
}
