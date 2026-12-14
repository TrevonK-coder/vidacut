import React, { useEffect, useMemo, useRef, useState } from 'react';
import { locate, textsAt, clipStarts, clipLen, totalLen } from '../../lib/timeline/timeline';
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

/**
 * Plays the timeline: one <video> that jumps between clips at their in/out points, the music under it,
 * the captions over it, and the colour grade as a CSS filter. time/playing are owned by the editor.
 */
export default function Preview({ project, kit, urls, time, setTime, playing, setPlaying, selectedText, onSelectText }) {
  const videoRef = useRef(null);
  const musicRef = useRef(null);
  const canvasRef = useRef(null);
  const family = useKitFont(kit.font);
  const fmt = getFormat(project.formatId);
  const total = totalLen(project);
  const look = useMemo(() => toCSSFilter({ ...DEFAULT_SETTINGS, ...(Object.keys(project.look || {}).length ? project.look : kit.grade) }), [project.look, kit.grade]);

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

  // Live state the animation loop reads without re-subscribing.
  const live = useRef({ project, urls, total });
  useEffect(() => { live.current = { project, urls, total }; });

  // Point the video (and music) at time t.
  const cue = (t, play) => {
    const v = videoRef.current, m = musicRef.current;
    const { project: p, urls: u } = live.current;
    const hit = locate(p, t);
    if (v) {
      if (hit && !hit.endCard) {
        const url = u[hit.clip.mediaId];
        if (url && v.dataset.src !== url) { v.src = url; v.dataset.src = url; }
        v.dataset.clip = hit.clip.id;
        const go = () => {
          if (Math.abs(v.currentTime - hit.source) > 0.05) v.currentTime = hit.source;
          v.playbackRate = hit.clip.speed || 1;
          v.volume = Math.min(1, hit.clip.volume ?? 1);
          v.muted = !(hit.clip.volume > 0);
          if (play) v.play().catch(() => setPlaying(false)); else v.pause();
        };
        if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go, { once: true });
        v.style.visibility = 'visible';
      } else {
        v.pause(); v.dataset.clip = ''; v.style.visibility = 'hidden';
      }
    }
    if (m) {
      const mu = p.music && u[p.music.mediaId];
      if (mu) {
        if (m.dataset.src !== mu) { m.src = mu; m.dataset.src = mu; }
        m.volume = Math.min(1, p.music.volume ?? 1);
        const d = m.duration;
        const target = isFinite(d) && d > 0 ? t % d : t;
        if (Math.abs(m.currentTime - target) > 0.15) m.currentTime = target;
        if (play && t < live.current.total) m.play().catch(() => {}); else m.pause();
      } else { m.pause(); }
    }
  };

  // While paused, show the frame under the playhead.
  useEffect(() => {
    if (!playing) cue(time, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [time, playing, project, urls]);

  // While playing, follow the video's clock and hop to the next clip at each out point.
  useEffect(() => {
    if (!playing) return;
    let raf, t0 = performance.now(), tStart = time;
    if (tStart >= total - 0.02) tStart = 0;
    cue(tStart, true);
    const tick = () => {
      const { project: p, total: tot } = live.current;
      const v = videoRef.current;
      const starts = clipStarts(p);
      const i = p.clips.findIndex(c => c.id === v?.dataset.clip);
      let t;
      if (i >= 0 && v) {
        const c = p.clips[i];
        t = starts[i] + (v.currentTime - c.in) / (c.speed || 1);
        if (v.currentTime >= c.out - 0.04 || v.ended) {
          const next = starts[i] + clipLen(c);
          t0 = performance.now(); tStart = next;
          cue(next, true);
          t = next;
        }
      } else {
        t = tStart + (performance.now() - t0) / 1000; // end card or a gap: wall clock
        if (p.clips.length && locate(p, t)?.index !== undefined) { cue(t, true); }
      }
      if (t >= tot - 0.01) { setTime(tot); setPlaying(false); return; }
      setTime(Math.max(0, t));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); videoRef.current?.pause(); musicRef.current?.pause(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const hit = locate(project, time);
  const showEnd = hit?.endCard && project.endCard;

  return (
    <div className="te-stage" ref={stageRef}>
      <div ref={canvasRef} className="te-canvas" style={{ width: cw || undefined, height: ch || undefined, background: kit.palette.base }}
        onPointerDown={() => onSelectText(null)}>
        <video ref={videoRef} className="te-video" style={{ filter: look }} playsInline preload="auto" />
        <audio ref={musicRef} preload="auto" />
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
        {project.formatId === '9:16' && <div className="te-safe" aria-hidden="true" title="Instagram covers this area" />}
      </div>
    </div>
  );
}
