import React, { useEffect, useMemo, useRef, useState } from 'react';
import { locate, textsAt, totalLen, clipStarts, clipLen, itemLen } from '../../lib/timeline/timeline';
import { zoomAt, zoomCSS, mergeLook, resolveTrans, washAt, TRANSITION_INFO } from '../../lib/timeline/pro';
import { captionCues, cueAt } from '../../lib/timeline/words';
import { toCSSFilter, DEFAULT_SETTINGS } from '../../lib/editing/effectsProcessor';
import { getFormat } from '../../lib/autoedit/kits';

const SIZES = { sm: 0.045, md: 0.06, lg: 0.078 };
const loadedFonts = new Set();

// Loads a kit font from public/fonts once, so the preview shows the same letters the export draws.
function useKitFont(file) {
  const family = `vc-${file.replace(/\.[^.]+$/, '')}`;
  useEffect(() => {
    if (loadedFonts.has(file) || typeof FontFace === 'undefined') return;
    loadedFonts.add(file);
    new FontFace(family, `url(${import.meta.env.BASE_URL}fonts/${file})`).load()
      .then(f => document.fonts.add(f)).catch(() => loadedFonts.delete(file));
  }, [file, family]);
  return family;
}

const rgba = (hex, a) => {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`;
};
const light = hex => {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return (0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) > 160;
};

/** One caption, drawn with the same rules as the renderer's drawtext (position, box/outline, size, colours). */
function Caption({ t, kit, family, unit, selected, onSelect }) {
  const hook = !!t.hook;
  const kitPos = hook && kit.caption.pos === 'lower' ? 'top' : kit.caption.pos;
  const pos = ['top', 'center', 'lower'].includes(t.pos) ? t.pos : kitPos;
  const box = (['box', 'outline'].includes(t.style) ? t.style : kit.caption.style) === 'box';
  const size = unit * (SIZES[t.size] || (hook ? SIZES.lg : SIZES.md));
  const color = box && hook && light(kit.palette.accent) ? kit.palette.base : kit.palette.text;
  const style = {
    fontFamily: `${family}, Inter, sans-serif`, fontSize: size, lineHeight: 1.28, color,
    textTransform: kit.caps ? 'uppercase' : 'none',
    ...(pos === 'top' ? { top: '13%' } : pos === 'center' ? { top: '50%', transform: 'translate(-50%, -50%)' } : { bottom: '28%' }),
    ...(box
      ? { background: rgba(hook ? kit.palette.accent : kit.palette.base, hook ? 0.95 : 0.78), padding: `${size * 0.16}px ${size * 0.32}px`, boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' }
      : { WebkitTextStroke: `${Math.max(1, size * 0.035)}px rgba(0,0,0,0.85)`, paintOrder: 'stroke fill', textShadow: `0 ${size * 0.05}px 0 rgba(0,0,0,0.5)` }),
  };
  return (
    <div className={`te-cap ${selected ? 'on' : ''}`} style={style} onPointerDown={e => { e.stopPropagation(); onSelect(t.id); }}>
      <span>{t.text}</span>
    </div>
  );
}

/** Word-by-word captions from the speech, the same look the export draws with libass (see autoedit/ass.js). */
const AUTO_SIZES = { sm: 0.058, md: 0.075, lg: 0.095 };
function AutoCaption({ cues, time, opts, kit, family, unit }) {
  const hit = cueAt(cues, time);
  if (!hit) return null;
  const size = unit * (AUTO_SIZES[opts.size] || AUTO_SIZES.md) * 0.86; // ASS sizes by line height; CSS by em
  const caps = opts.caps ?? kit.caps;
  const pos = opts.pos || 'lower';
  const style = {
    fontFamily: `${family}, Inter, sans-serif`, fontSize: size, lineHeight: 1.25, color: kit.palette.text,
    textTransform: caps ? 'uppercase' : 'none',
    ...(pos === 'top' ? { top: '13%' } : pos === 'center' ? { top: '50%', transform: 'translate(-50%, -50%)' } : { bottom: '28%' }),
  };
  return (
    <div className={`te-autocap ${opts.style || 'karaoke'}`} style={{ ...style, '--accent': kit.palette.accent, '--stroke': `${Math.max(1, size * 0.07)}px` }} aria-live="off">
      {hit.cue.words.map((x, i) => (
        <span key={i} className={i === hit.word ? 'now' : i < hit.word ? 'said' : 'next'}>{x.w}</span>
      ))}
    </div>
  );
}

// Keeps a media element on a source time: seeks when it has drifted, plays or pauses, at a rate.
function follow(el, url, target, { play, rate = 1, volume = 1, muted = false, tol = 0.18 }) {
  if (!el) return;
  if (!url) { if (!el.paused) el.pause(); return; }
  if (el.dataset.src !== url) { el.src = url; el.dataset.src = url; }
  const go = () => {
    const drift = Math.abs(el.currentTime - target);
    if (!play ? drift > 0.03 : drift > tol) { try { el.currentTime = Math.max(0, target); } catch { /* not seekable yet */ } }
    if (el.playbackRate !== rate) el.playbackRate = Math.max(0.0625, Math.min(16, rate));
    el.volume = Math.max(0, Math.min(1, volume));
    el.muted = muted || !(volume > 0);
    if (play && el.paused) el.play().catch(() => {});
    if (!play && !el.paused) el.pause();
  };
  if (el.readyState >= 1) go(); else el.addEventListener('loadedmetadata', go, { once: true });
}

/**
 * Plays the timeline with every track: the main clip (video or still) with its zoom and colour,
 * B-roll over it (full frame or picture-in-picture), voice and sound items, music that ducks under speech,
 * transitions, captions and the end card. time / playing are owned by the editor; rate is the J/K/L shuttle speed.
 * elsRef receives the elements on screen (for scopes and frame grabs).
 */
export default function Preview({ project, kit, urls, time, setTime, playing, setPlaying, rate = 1, muted = false, selectedText, onSelectText, elsRef, children }) {
  const mainV = useRef(null), mainI = useRef(null), ovV = useRef(null), ovI = useRef(null), musicRef = useRef(null);
  const audioEls = useRef({});
  const family = useKitFont(kit.font);
  const fmt = getFormat(project.formatId);
  const total = totalLen(project);
  const base = useMemo(() => ({ ...DEFAULT_SETTINGS, ...(Object.keys(project.look || {}).length ? project.look : kit.grade) }), [project.look, kit.grade]);
  const [ovAspect, setOvAspect] = useState(9 / 16);
  const kindOf = id => project.media.find(m => m.id === id)?.kind || 'video';
  const cues = useMemo(() => (project.captions?.on ? captionCues(project) : []), [project]);

  // Fit the frame inside the stage at the project's shape, and size captions to it like the renderer does.
  const stageRef = useRef(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = box.w && box.h ? Math.min(box.w / fmt.w, box.h / fmt.h) : 0;
  const cw = Math.floor(fmt.w * scale), ch = Math.floor(fmt.h * scale);
  const unit = Math.min(cw, ch) || 360;

  // What is on screen at time t.
  const scene = (p, t) => {
    const hit = locate(p, t);
    const ov = hit && !hit.endCard ? [...(p.overlays || [])].reverse().find(o => t >= o.start && t < o.start + itemLen(o)) : null;
    return { hit, ov };
  };

  // Points every element at time t (play = keep it running).
  const live = useRef({});
  useEffect(() => { live.current = { project, urls, total, rate, muted }; });
  const sync = (t, play) => {
    const { project: p, urls: u, rate: r, muted: mute } = live.current;
    const { hit, ov } = scene(p, t);
    const clip = hit && !hit.endCard ? hit.clip : null;
    const isImg = clip && (p.media.find(m => m.id === clip.mediaId)?.kind === 'image');
    // Main picture and its sound.
    const clipHasSound = clip && !isImg && clip.volume > 0;
    if (clip && !isImg) follow(mainV.current, u[clip.mediaId], hit.source, { play, rate: (clip.speed || 1) * r, volume: Math.min(1, clip.volume ?? 1), muted: mute });
    else follow(mainV.current, null, 0, { play: false });
    // B-roll.
    const ovIsImg = ov && p.media.find(m => m.id === ov.mediaId)?.kind === 'image';
    if (ov && !ovIsImg) follow(ovV.current, u[ov.mediaId], ov.in + (t - ov.start), { play, rate: r, volume: ov.volume || 0, muted: mute });
    else follow(ovV.current, null, 0, { play: false });
    // Voice and sound items.
    let talking = !!clipHasSound;
    for (const a of p.audios || []) {
      const on = t >= a.start && t < a.start + itemLen(a);
      if (on && a.volume > 0) talking = true;
      follow(audioEls.current[a.id], on ? u[a.mediaId] : null, a.in + (t - a.start), { play: play && on, rate: r, volume: a.volume, muted: mute });
    }
    // Music under everything, ducked while someone talks.
    const m = musicRef.current;
    const mu = p.music && u[p.music.mediaId];
    if (m && mu) {
      const d = m.duration;
      const target = isFinite(d) && d > 0 ? t % d : t;
      const duck = p.music.duck !== false && talking ? 0.35 : 1;
      const fade = p.music.fadeOut > 0 ? Math.max(0, Math.min(1, (live.current.total - t) / p.music.fadeOut)) : 1;
      follow(m, mu, target, { play: play && t < live.current.total, rate: r, volume: (p.music.volume ?? 1) * duck * fade, muted: mute, tol: 0.25 });
    } else if (m && !m.paused) m.pause();
  };

  // While paused, show the frame under the playhead.
  useEffect(() => {
    if (!playing) sync(time, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [time, playing, project, urls]);

  // While playing: a steady clock (shuttle rate applied), every element kept in step with it.
  useEffect(() => {
    if (!playing) return;
    let raf, t0 = performance.now(), tStart = time >= total - 0.02 ? 0 : time;
    const tick = () => {
      const { total: tot, rate: r } = live.current;
      const t = tStart + ((performance.now() - t0) / 1000) * r;
      if (t >= tot - 0.01) { setTime(tot); setPlaying(false); sync(tot, false); return; }
      sync(t, true);
      setTime(Math.max(0, t));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    // A shuttle-rate change restarts the clock from where it is.
    return () => { cancelAnimationFrame(raf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, rate]);
  useEffect(() => () => {
    [mainV.current, ovV.current, musicRef.current, ...Object.values(audioEls.current)].forEach(el => el && !el.paused && el.pause());
  }, []);
  useEffect(() => { if (!playing) [mainV.current, ovV.current, musicRef.current, ...Object.values(audioEls.current)].forEach(el => el && !el.paused && el.pause()); }, [playing]);

  // What to draw this frame.
  const { hit, ov } = scene(project, time);
  const clip = hit && !hit.endCard ? hit.clip : null;
  const clipIndex = clip ? project.clips.indexOf(clip) : -1;
  const starts = clipStarts(project);
  const offset = clip ? time - starts[clipIndex] : 0;
  const trans = clip ? resolveTrans(clip.trans, kit, clipIndex) : 'cut';
  const z = clip ? zoomAt(clip.zoom, offset, clipLen(clip), trans) : null;
  const filter = toCSSFilter(mergeLook(base, clip?.look));
  const isImg = clip && kindOf(clip.mediaId) === 'image';
  const ovImg = ov && kindOf(ov.mediaId) === 'image';
  const wash = clip ? washAt(trans, offset) : 0;
  const showEnd = hit?.endCard && project.endCard;
  if (elsRef) elsRef.current = { main: isImg ? mainI.current : mainV.current, cover: ov && ov.mode !== 'pip' ? (ovImg ? ovI.current : ovV.current) : null, canvas: { w: cw, h: ch } };

  const pipStyle = ov?.mode === 'pip' ? (() => {
    const w = cw * (ov.pip?.size || 0.38), h = w * ovAspect;
    return { position: 'absolute', width: w, height: h, left: (cw - w) * (ov.pip?.x ?? 0.92), top: (ch - h) * (ov.pip?.y ?? 0.1), border: `${Math.max(2, cw * 0.006)}px solid #fff`, objectFit: 'cover', filter: toCSSFilter(base), zIndex: 2, boxSizing: 'content-box' };
  })() : null;

  return (
    <div className="te-stage" ref={stageRef}>
      <div className="te-canvas" style={{ width: cw || undefined, height: ch || undefined, background: kit.palette.base }}
        onPointerDown={() => onSelectText(null)}>
        <div className="te-layer" style={{ filter, visibility: clip ? 'visible' : 'hidden' }}>
          <video ref={mainV} className="te-video" style={{ transform: zoomCSS(z), visibility: clip && !isImg ? 'visible' : 'hidden' }} playsInline preload="auto" />
          <img ref={mainI} className="te-video" alt="" style={{ transform: zoomCSS(z), visibility: isImg ? 'visible' : 'hidden' }}
            src={isImg ? urls[clip.mediaId] : undefined} />
        </div>
        {/* B-roll: full frame (cover) or a box (picture-in-picture) */}
        <video ref={ovV} className={ov?.mode === 'pip' ? 'te-pip' : 'te-video te-ov'} playsInline preload="auto"
          onLoadedMetadata={e => e.target.videoWidth && setOvAspect(e.target.videoHeight / e.target.videoWidth)}
          style={{ ...(pipStyle || { filter: toCSSFilter(base) }), visibility: ov && !ovImg ? 'visible' : 'hidden' }} />
        <img ref={ovI} alt="" className={ov?.mode === 'pip' ? 'te-pip' : 'te-video te-ov'} src={ov && ovImg ? urls[ov.mediaId] : undefined}
          onLoad={e => ovImg && e.target.naturalWidth && setOvAspect(e.target.naturalHeight / e.target.naturalWidth)}
          style={{ ...(pipStyle || { filter: toCSSFilter(base) }), visibility: ovImg ? 'visible' : 'hidden' }} />
        {wash > 0 && <div className="te-wash" style={{ background: TRANSITION_INFO[trans]?.color || '#000', opacity: wash }} />}
        <audio ref={musicRef} preload="auto" />
        {(project.audios || []).map(a => <audio key={a.id} ref={el => { if (el) audioEls.current[a.id] = el; else delete audioEls.current[a.id]; }} preload="auto" />)}
        {!project.clips.length && <div className="te-empty">Add clips to start</div>}
        {showEnd && (
          <div className="te-end" style={{ color: kit.palette.text }}>
            {project.endCard.title && <Caption t={{ id: 'end', text: project.endCard.title, hook: true, pos: 'center', size: 'lg' }} kit={{ ...kit, caption: { ...kit.caption, pos: 'center' } }} family={family} unit={unit} onSelect={() => {}} />}
            {project.endCard.sub && <div className="te-end-sub" style={{ fontFamily: `${family}, Inter, sans-serif`, fontSize: unit * 0.042 }}>{project.endCard.sub}</div>}
          </div>
        )}
        {textsAt(project, time).map(t => (
          <Caption key={t.id} t={t} kit={kit} family={family} unit={unit} selected={selectedText === t.id} onSelect={onSelectText} />
        ))}
        {project.captions?.on && !showEnd && <AutoCaption cues={cues} time={time} opts={project.captions} kit={kit} family={family} unit={unit} />}
        {project.formatId === '9:16' && <div className="te-safe" aria-hidden="true" title="Instagram covers this area" />}
      </div>
      {children}
    </div>
  );
}
