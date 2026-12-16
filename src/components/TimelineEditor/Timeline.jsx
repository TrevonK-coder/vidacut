import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Type, Music, Flag, Film, Mic, Layers } from 'lucide-react';
import * as T from '../../lib/timeline/timeline';
import { snap as snapTo } from '../../lib/timeline/pro';
import { captionCues } from '../../lib/timeline/words';

const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const LEFT = 12; // px of empty space before 0s

/**
 * Pointer drag helper: onMove(dxSecondsSinceStart, event) while dragging, onEnd(dx, event) on release, onClick if it never moved.
 * Works for mouse, pen and touch.
 */
function useDrag(px) {
  return (e, { onMove, onEnd, onClick }) => {
    e.stopPropagation();
    if (e.button > 0) return;
    const el = e.currentTarget;
    el.setPointerCapture?.(e.pointerId);
    const x0 = e.clientX;
    let moved = false;
    const move = ev => {
      if (!moved && Math.abs(ev.clientX - x0) < 4) return;
      moved = true;
      onMove?.((ev.clientX - x0) / px, ev);
    };
    const up = ev => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (moved) onEnd?.((ev.clientX - x0) / px, ev); else onClick?.(ev);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
}

/** A sound waveform drawn from peaks for [from, from+len) seconds of the source, stretched over the element. */
function Wave({ sound, from, len, speed = 1, color = 'rgba(255,255,255,0.55)', loop = 0 }) {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !sound?.peaks?.length) return;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    c.width = Math.min(4000, Math.round(w * (window.devicePixelRatio || 1))); c.height = Math.round(h * (window.devicePixelRatio || 1));
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height); g.fillStyle = color;
    const n = sound.peaks.length, rate = sound.rate;
    for (let x = 0; x < c.width; x++) {
      let src = from + (x / c.width) * len * speed;
      if (loop > 0) src %= loop;
      const v = sound.peaks[Math.min(n - 1, Math.floor(src * rate))] || 0;
      const bh = Math.max(1, v * c.height * 0.95);
      g.fillRect(x, (c.height - bh) / 2, 1, bh);
    }
  }, [sound, from, len, speed, color, loop]);
  return <canvas ref={ref} className="te-wave" aria-hidden="true" />;
}

/** Frames from the source across a clip, like the filmstrip in desktop editors. */
function Strip({ strip, from, len, speed, widthPx }) {
  if (!strip?.length) return null;
  const tileW = 44;
  const count = Math.max(1, Math.ceil(widthPx / tileW));
  const tiles = [];
  for (let k = 0; k < count; k++) {
    const t = from + ((k + 0.5) / count) * len * speed;
    const f = strip.reduce((b, x) => (Math.abs(x.t - t) < Math.abs(b.t - t) ? x : b), strip[0]);
    tiles.push(<i key={k} style={{ backgroundImage: `url(${f.src})` }} />);
  }
  return <div className="te-strip" aria-hidden="true">{tiles}</div>;
}

/**
 * The tracks, top to bottom: story lanes, ruler (markers, I/O range, Retention flags), B-roll, main video, text,
 * voice and sound, music (with its beat grid). Edges snap to edits, the playhead, markers and beats.
 * Every change goes through commit(update, mergeKey) so one drag is one undo step.
 */
export default function Timeline({ project, px, time, onSeek, sel, setSel, commit, assets, beats, lanes, flags, range, snapOn, onDrop, scrollRef: outerRef }) {
  const drag = useDrag(px);
  const cues = useMemo(() => (project.captions?.on ? captionCues(project) : []), [project]);
  const innerScroll = useRef(null);
  const scrollRef = outerRef || innerScroll;
  const [reorder, setReorder] = useState(null); // { id, dx }
  const [ghost, setGhost] = useState(null);     // snapped time shown while dragging
  const starts = T.clipStarts(project);
  const total = T.totalLen(project);
  const width = Math.max(total, 5) * px + 160;
  const step = px >= 80 ? 1 : px >= 30 ? 2 : px >= 12 ? 5 : px >= 5 ? 10 : 30;
  const ticks = [];
  for (let s = 0; s <= Math.max(total, 5) + step; s += step) ticks.push(s);
  const mediaOf = id => project.media.find(m => m.id === id);
  const tol = 9 / px;

  const points = exclude => {
    if (!snapOn) return [];
    const ex = new Set((exclude || []).map(x => Math.round(x * 1000)));
    return [...T.editPoints(project), time, ...beats].filter(x => !ex.has(Math.round(x * 1000)));
  };
  const snapT = (t, exclude) => { const s = snapTo(t, points(exclude), tol); setGhost(s !== t ? s : null); return s; };
  const endDrag = () => { setGhost(null); };

  const timeAt = clientX => {
    const r = scrollRef.current.getBoundingClientRect();
    return Math.max(0, (clientX - r.left + scrollRef.current.scrollLeft - LEFT) / px);
  };
  const scrub = e => {
    onSeek(Math.min(total, timeAt(e.clientX)));
    const el = e.currentTarget; el.setPointerCapture?.(e.pointerId);
    const mv = ev => onSeek(Math.min(total, timeAt(ev.clientX)));
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
  };
  const emptyDown = e => { if (e.target === e.currentTarget) { setSel(null); scrub(e); } };

  // Where a dragged clip would land: the slot whose middle it has passed.
  const reorderTarget = (i, dx) => {
    const mid = starts[i] + T.clipLen(project.clips[i]) / 2 + dx;
    let to = 0;
    project.clips.forEach((c, j) => { if (j !== i && starts[j] + T.clipLen(c) / 2 < mid) to++; });
    return to;
  };

  // Drops from the media bin (or the desktop) onto a track.
  const dropProps = track => ({
    onDragOver: e => { if ([...e.dataTransfer.types].some(t => t === 'text/vidacut-media' || t === 'Files')) { e.preventDefault(); e.currentTarget.classList.add('drop'); } },
    onDragLeave: e => e.currentTarget.classList.remove('drop'),
    onDrop: e => {
      e.preventDefault(); e.currentTarget.classList.remove('drop');
      const t = timeAt(e.clientX);
      onDrop?.(track, t, e.dataTransfer.getData('text/vidacut-media') || null, [...(e.dataTransfer.files || [])]);
    },
  });

  // A placed item (B-roll or sound): move by its body, trim by its edges, all snapping.
  const itemHandlers = (track, x) => {
    const len = T.itemLen(x);
    const own = [x.start, x.start + len];
    const select = () => setSel({ type: track === 'overlays' ? 'overlay' : 'audio', id: x.id });
    return {
      body: e => { const k = `mv-${x.id}-${e.timeStamp}`; drag(e, {
        onClick: select,
        onMove: dx => {
          select();
          let s = Math.max(0, x.start + dx);
          const a = snapT(s, own), b = snapT(s + len, own);
          s = Math.abs(a - s) <= Math.abs(b - (s + len)) ? a : b - len;
          commit(p => T.updateItem(p, track, x.id, { start: Math.max(0, s) }), k);
        },
        onEnd: endDrag,
      }); },
      left: e => { const k = `tl-${x.id}-${e.timeStamp}`; drag(e, { onClick: select, onMove: dx => commit(p => T.trimItemStartTo(p, track, x.id, snapT(x.start + dx, own)), k), onEnd: endDrag }); },
      right: e => { const k = `tr-${x.id}-${e.timeStamp}`; drag(e, { onClick: select, onMove: dx => commit(p => T.trimItemEndTo(p, track, x.id, snapT(x.start + len + dx, own)), k), onEnd: endDrag }); },
    };
  };

  const flagColor = { bad: '#ff3b5c', warn: '#f59e0b', tip: '#38bdf8' };
  const musicMedia = project.music && mediaOf(project.music.mediaId);

  return (
    <div className="te-tl" ref={scrollRef}>
      <div className="te-tl-inner" style={{ width }}>
        {/* Story lanes: the kit's beats laid over the edit */}
        <div className="te-lanes" aria-label="Story lanes">
          {lanes.map((l, i) => (
            <button key={i} className="te-lane" style={{ left: LEFT + l.start * px, width: Math.max(2, (l.end - l.start) * px), '--lane': l.color }}
              title={`${l.label}: ${l.start.toFixed(1)}s to ${l.end.toFixed(1)}s`} onClick={() => onSeek(l.start)}>
              <span>{l.label}</span>
            </button>
          ))}
        </div>

        <div className="te-ruler" onPointerDown={scrub} role="slider" aria-label="Playhead" aria-valuemin={0} aria-valuemax={total} aria-valuenow={+time.toFixed(2)}>
          {ticks.map(s => <span key={s} style={{ left: s * px }}>{fmt(s)}</span>)}
          {range && <div className="te-range" style={{ left: Math.min(range[0], range[1]) * px, width: Math.abs(range[1] - range[0]) * px }} />}
          {beats.length > 0 && px >= 14 && beats.map((b, i) => <i key={i} className="te-beat-tick" style={{ left: b * px }} />)}
          {(project.markers || []).map(m => (
            <button key={m.id} className={`te-marker ${sel?.type === 'marker' && sel.id === m.id ? 'on' : ''}`} style={{ left: m.t * px }} title={m.label || 'Marker'}
              onPointerDown={e => { e.stopPropagation(); setSel({ type: 'marker', id: m.id }); onSeek(m.t); }} aria-label={`Marker ${m.label}`} />
          ))}
          {flags.filter(f => f.level !== 'tip').map((f, i) => (
            <i key={i} className="te-flag" style={{ left: Math.min(f.t, total) * px, background: flagColor[f.level] }} title={f.title} />
          ))}
        </div>

        {/* V2: B-roll */}
        <div className="te-track te-track-o" onPointerDown={emptyDown} {...dropProps('overlays')}>
          <span className="te-tag"><Layers size={10} /> B-roll</span>
          {(project.overlays || []).map(o => {
            const m = mediaOf(o.mediaId), h = itemHandlers('overlays', o), on = sel?.type === 'overlay' && sel.id === o.id;
            return (
              <div key={o.id} className={`te-item te-ov-item ${on ? 'on' : ''}`} style={{ left: o.start * px, width: Math.max(6, T.itemLen(o) * px) }}
                title={`${m?.name || 'Missing'} · ${o.mode === 'pip' ? 'picture-in-picture' : 'covers the shot'}`} onPointerDown={h.body}>
                <Strip strip={assets[o.mediaId]?.strip} from={o.in} len={T.itemLen(o)} speed={1} widthPx={T.itemLen(o) * px} />
                <span className="te-clip-name">{o.mode === 'pip' ? '▣ ' : ''}{m?.name?.replace(/\.[^.]+$/, '') || 'Missing'}</span>
                <span className="te-handle l" onPointerDown={h.left} /><span className="te-handle r" onPointerDown={h.right} />
              </div>
            );
          })}
        </div>

        {/* V1: main video */}
        <div className="te-track te-track-v" onPointerDown={emptyDown} {...dropProps('clips')}>
          {project.clips.map((c, i) => {
            const m = mediaOf(c.mediaId);
            const len = T.clipLen(c);
            const moving = reorder?.id === c.id;
            const on = sel?.type === 'clip' && sel.id === c.id;
            const a = assets[c.mediaId];
            const select = () => setSel({ type: 'clip', id: c.id });
            return (
              <div key={c.id} className={`te-clip ${on ? 'on' : ''} ${moving ? 'moving' : ''}`}
                style={{ left: starts[i] * px + (moving ? reorder.dx * px : 0), width: Math.max(6, len * px), backgroundImage: !a?.strip?.length && m?.thumb ? `url(${m.thumb})` : undefined }}
                title={`${m?.name || 'Missing file'} · ${len.toFixed(1)}s · drag to move, Alt+drag to slip`}
                onPointerDown={e => {
                  if (e.altKey) {
                    const k = `slip-${c.id}-${e.timeStamp}`, orig = c;
                    return drag(e, { onClick: select, onMove: dx => { select(); commit(p => T.slipClip({ ...p, clips: p.clips.map(x => (x.id === c.id ? { ...x, in: orig.in, out: orig.out } : x)) }, c.id, -dx * (c.speed || 1)), k); } });
                  }
                  drag(e, {
                    onClick: select,
                    onMove: dx => { select(); setReorder({ id: c.id, dx }); },
                    onEnd: dx => { setReorder(null); const to = reorderTarget(i, dx); if (to !== i) commit(p => T.moveClip(p, i, to)); },
                  });
                }}>
                <Strip strip={a?.strip} from={c.in} len={len} speed={c.speed || 1} widthPx={len * px} />
                {a?.sound && c.volume > 0 && <Wave sound={a.sound} from={c.in} len={len} speed={c.speed || 1} />}
                <span className="te-clip-name">{m?.name?.replace(/\.[^.]+$/, '') || 'Missing'}</span>
                <span className="te-badges">
                  {c.speed !== 1 && <span className="te-badge">{c.speed}×</span>}
                  {!(c.volume > 0) && m?.kind !== 'image' && <span className="te-badge" title="Clip sound off">🔇</span>}
                  {c.zoom && <span className="te-badge" title="Zoom / Ken Burns">⤢</span>}
                  {Object.keys(c.look || {}).length > 0 && <span className="te-badge" title="Clip colour">◐</span>}
                  {c.trans && !['auto', 'cut'].includes(c.trans) && <span className="te-badge" title={`Enters with ${c.trans}`}>{c.trans === 'flash' ? '⚡' : c.trans === 'punch' ? '➹' : '◑'}</span>}
                </span>
                <span className="te-handle l" aria-label="Trim start"
                  onPointerDown={e => { const k = `tin-${c.id}-${e.timeStamp}`, orig = c; drag(e, { onMove: d => commit(p => T.updateClip(p, c.id, { in: orig.in + d * (orig.speed || 1) }), k), onClick: select }); }} />
                <span className="te-handle r" aria-label="Trim end"
                  onPointerDown={e => {
                    const k = `tout-${c.id}-${e.timeStamp}`, orig = c, s0 = starts[i], end0 = s0 + len;
                    drag(e, { onMove: d => { const end = snapT(end0 + d, [end0]); commit(p => T.updateClip(p, c.id, { out: orig.in + Math.max(0.2, end - s0) * (orig.speed || 1) }), k); }, onEnd: endDrag, onClick: select });
                  }} />
              </div>
            );
          })}
          {project.endCard && (
            <div className={`te-clip te-endcard ${sel?.type === 'end' ? 'on' : ''}`} style={{ left: T.clipsLen(project) * px, width: project.endCard.dur * px }}
              onPointerDown={e => { e.stopPropagation(); setSel({ type: 'end' }); }} title="End card">
              <Flag size={12} /> <span className="te-clip-name">{project.endCard.title || 'End card'}</span>
            </div>
          )}
          <span className="te-tag"><Film size={10} /> Main</span>
        </div>

        {/* Text */}
        <div className="te-track te-track-t" onPointerDown={emptyDown}>
          <span className="te-tag"><Type size={10} /> Text</span>
          {cues.map((c, i) => <i key={`c${i}`} className="te-autocap-chip" style={{ left: c.t0 * px, width: Math.max(2, (c.t1 - c.t0) * px - 1) }}>{px >= 30 ? c.words.map(x => x.w).join(' ') : ''}</i>)}
          {project.texts.map(t => {
            const on = sel?.type === 'text' && sel.id === t.id;
            const own = [t.start, t.end], len = t.end - t.start;
            const select = () => setSel({ type: 'text', id: t.id });
            return (
              <div key={t.id} className={`te-text ${on ? 'on' : ''} ${t.hook ? 'hook' : ''}`} style={{ left: t.start * px, width: Math.max(6, len * px) }}
                title={t.text}
                onPointerDown={e => { const k = `tmv-${t.id}-${e.timeStamp}`; drag(e, { onClick: select, onEnd: endDrag, onMove: dx => {
                  select();
                  let s = Math.max(0, t.start + dx);
                  const a = snapT(s, own), b = snapT(s + len, own);
                  s = Math.abs(a - s) <= Math.abs(b - (s + len)) ? a : b - len;
                  commit(p => T.updateText(p, t.id, { start: s, end: s + len }), k);
                } }); }}>
                <span>{t.text}</span>
                <span className="te-handle l" onPointerDown={e => { const k = `ts-${t.id}-${e.timeStamp}`; drag(e, { onEnd: endDrag, onMove: d => commit(p => T.updateText(p, t.id, { start: Math.min(snapT(t.start + d, own), t.end - 0.2) }), k) }); }} />
                <span className="te-handle r" onPointerDown={e => { const k = `te-${t.id}-${e.timeStamp}`; drag(e, { onEnd: endDrag, onMove: d => commit(p => T.updateText(p, t.id, { end: snapT(t.end + d, own) }), k) }); }} />
              </div>
            );
          })}
        </div>

        {/* A1: voice and sound */}
        <div className="te-track te-track-x" onPointerDown={emptyDown} {...dropProps('audios')}>
          <span className="te-tag"><Mic size={10} /> Voice</span>
          {(project.audios || []).map(a => {
            const m = mediaOf(a.mediaId), h = itemHandlers('audios', a), on = sel?.type === 'audio' && sel.id === a.id;
            return (
              <div key={a.id} className={`te-item te-vo-item ${on ? 'on' : ''} ${a.kind === 'sfx' ? 'sfx' : ''}`} style={{ left: a.start * px, width: Math.max(6, T.itemLen(a) * px) }}
                title={m?.name || 'Missing'} onPointerDown={h.body}>
                <Wave sound={assets[a.mediaId]?.sound} from={a.in} len={T.itemLen(a)} />
                <span className="te-clip-name">{m?.name?.replace(/\.[^.]+$/, '') || 'Missing'}</span>
                <span className="te-handle l" onPointerDown={h.left} /><span className="te-handle r" onPointerDown={h.right} />
              </div>
            );
          })}
        </div>

        {/* Music, with its beats */}
        <div className="te-track te-track-a" {...dropProps('music')}>
          <span className="te-tag"><Music size={10} /> Music</span>
          {project.music && (
            <div className={`te-music ${sel?.type === 'music' ? 'on' : ''}`} style={{ width: Math.max(total, 1) * px }}
              onPointerDown={e => { e.stopPropagation(); setSel({ type: 'music' }); }}>
              <Wave sound={assets[project.music.mediaId]?.sound} from={0} len={Math.max(total, 1)} loop={musicMedia?.duration || 0} color="rgba(110,231,183,0.6)" />
              {beats.map((b, i) => <i key={i} className="te-beat" style={{ left: b * px }} />)}
              <span className="te-clip-name"><Music size={11} /> {musicMedia?.name || 'Music'}{project.music.duck !== false ? ' · ducks under speech' : ''}</span>
            </div>
          )}
        </div>

        {ghost != null && <div className="te-snapline" style={{ left: LEFT + ghost * px }} aria-hidden="true" />}
        <div className="te-playhead" style={{ left: time * px + LEFT }} aria-hidden="true" />
      </div>
    </div>
  );
}
