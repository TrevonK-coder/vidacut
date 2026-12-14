import React, { useRef, useState } from 'react';
import { Type, Music, Flag } from 'lucide-react';
import { clipStarts, clipLen, clipsLen, totalLen } from '../../lib/timeline/timeline';

const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * Pointer drag helper: calls onMove(dxSeconds since last move) while dragging, onEnd(totalDx) on release.
 * Works for mouse, pen and touch.
 */
function useDrag(px) {
  return (e, { onMove, onEnd, onClick }) => {
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture?.(e.pointerId);
    const x0 = e.clientX;
    let last = x0, moved = false;
    const move = ev => {
      if (!moved && Math.abs(ev.clientX - x0) < 4) return;
      moved = true;
      onMove?.((ev.clientX - last) / px, (ev.clientX - x0) / px, ev);
      last = ev.clientX;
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

/**
 * The tracks: ruler + playhead, video clips (trim by the edges, drag to reorder), text, music, end card.
 * Every change goes through `commit(update, mergeKey)` so one drag is one undo step.
 */
export default function Timeline({ project, media, px, time, onSeek, sel, setSel, commit, ops }) {
  const drag = useDrag(px);
  const scrollRef = useRef(null);
  const [reorder, setReorder] = useState(null); // { id, dx }
  const starts = clipStarts(project);
  const total = totalLen(project);
  const width = Math.max(total, 5) * px + 120;
  const step = px >= 80 ? 1 : px >= 30 ? 2 : px >= 12 ? 5 : 10;
  const ticks = [];
  for (let s = 0; s <= Math.max(total, 5) + step; s += step) ticks.push(s);
  const mediaOf = id => media.find(m => m.id === id);

  const seekFromEvent = e => {
    const r = scrollRef.current.getBoundingClientRect();
    onSeek(Math.max(0, Math.min(total, (e.clientX - r.left + scrollRef.current.scrollLeft - 12) / px)));
  };
  const scrub = e => {
    seekFromEvent(e);
    const el = e.currentTarget; el.setPointerCapture?.(e.pointerId);
    const mv = ev => seekFromEvent(ev);
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
  };

  // Where a dragged clip would land: the slot whose middle it has passed.
  const reorderTarget = (i, dx) => {
    const mid = starts[i] + clipLen(project.clips[i]) / 2 + dx;
    let to = 0;
    project.clips.forEach((c, j) => { if (j !== i && starts[j] + clipLen(c) / 2 < mid) to++; });
    return to;
  };

  return (
    <div className="te-tl" ref={scrollRef}>
      <div className="te-tl-inner" style={{ width }}>
        <div className="te-ruler" onPointerDown={scrub} role="slider" aria-label="Playhead" aria-valuemin={0} aria-valuemax={total} aria-valuenow={+time.toFixed(2)}>
          {ticks.map(s => <span key={s} style={{ left: s * px }}>{fmt(s)}</span>)}
        </div>

        {/* Video track */}
        <div className="te-track te-track-v" onPointerDown={e => { if (e.target === e.currentTarget) { setSel(null); scrub(e); } }}>
          {project.clips.map((c, i) => {
            const m = mediaOf(c.mediaId);
            const len = clipLen(c);
            const moving = reorder?.id === c.id;
            const on = sel?.type === 'clip' && sel.id === c.id;
            return (
              <div key={c.id} className={`te-clip ${on ? 'on' : ''} ${moving ? 'moving' : ''}`}
                style={{ left: starts[i] * px + (moving ? reorder.dx * px : 0), width: Math.max(6, len * px), backgroundImage: m?.thumb ? `url(${m.thumb})` : undefined }}
                title={`${m?.name || 'Missing file'} · ${len.toFixed(1)}s`}
                onPointerDown={e => drag(e, {
                  onClick: () => setSel({ type: 'clip', id: c.id }),
                  onMove: (_, dx) => { setSel({ type: 'clip', id: c.id }); setReorder({ id: c.id, dx }); },
                  onEnd: dx => { setReorder(null); const to = reorderTarget(i, dx); if (to !== i) commit(p => ops.moveClip(p, i, to)); },
                })}>
                <span className="te-clip-name">{m?.name?.replace(/\.[^.]+$/, '') || 'Missing'}</span>
                {c.speed !== 1 && <span className="te-badge">{c.speed}×</span>}
                {!(c.volume > 0) && <span className="te-badge" title="Clip sound off">🔇</span>}
                <span className="te-handle l" aria-label="Trim start"
                  onPointerDown={e => { const k = `tin-${c.id}-${e.timeStamp}`; drag(e, { onMove: d => commit(p => ops.trimStart(p, c.id, d), k), onClick: () => setSel({ type: 'clip', id: c.id }) }); }} />
                <span className="te-handle r" aria-label="Trim end"
                  onPointerDown={e => { const k = `tout-${c.id}-${e.timeStamp}`; drag(e, { onMove: d => commit(p => ops.trimEnd(p, c.id, d), k), onClick: () => setSel({ type: 'clip', id: c.id }) }); }} />
              </div>
            );
          })}
          {project.endCard && (
            <div className={`te-clip te-endcard ${sel?.type === 'end' ? 'on' : ''}`} style={{ left: clipsLen(project) * px, width: project.endCard.dur * px }}
              onPointerDown={e => { e.stopPropagation(); setSel({ type: 'end' }); }} title="End card">
              <Flag size={12} /> <span className="te-clip-name">{project.endCard.title || 'End card'}</span>
            </div>
          )}
        </div>

        {/* Text track */}
        <div className="te-track te-track-t" onPointerDown={e => { if (e.target === e.currentTarget) { setSel(null); scrub(e); } }}>
          {project.texts.map(t => {
            const on = sel?.type === 'text' && sel.id === t.id;
            return (
              <div key={t.id} className={`te-text ${on ? 'on' : ''} ${t.hook ? 'hook' : ''}`} style={{ left: t.start * px, width: Math.max(6, (t.end - t.start) * px) }}
                title={t.text}
                onPointerDown={e => { const k = `tmv-${t.id}-${e.timeStamp}`; drag(e, { onClick: () => setSel({ type: 'text', id: t.id }), onMove: d => { setSel({ type: 'text', id: t.id }); commit(p => ops.moveText(p, t.id, d), k); } }); }}>
                <Type size={11} /> <span>{t.text}</span>
                <span className="te-handle l" onPointerDown={e => { const k = `ts-${t.id}-${e.timeStamp}`; drag(e, { onMove: d => commit(p => { const x = p.texts.find(y => y.id === t.id); return x ? ops.updateText(p, t.id, { start: Math.min(x.start + d, x.end - 0.2) }) : p; }, k) }); }} />
                <span className="te-handle r" onPointerDown={e => { const k = `te-${t.id}-${e.timeStamp}`; drag(e, { onMove: d => commit(p => { const x = p.texts.find(y => y.id === t.id); return x ? ops.updateText(p, t.id, { end: x.end + d }) : p; }, k) }); }} />
              </div>
            );
          })}
        </div>

        {/* Music track */}
        <div className="te-track te-track-a">
          {project.music && (
            <div className={`te-music ${sel?.type === 'music' ? 'on' : ''}`} style={{ width: Math.max(total, 1) * px }}
              onPointerDown={e => { e.stopPropagation(); setSel({ type: 'music' }); }}>
              <Music size={11} /> <span>{mediaOf(project.music.mediaId)?.name || 'Music'}</span>
            </div>
          )}
        </div>

        <div className="te-playhead" style={{ left: time * px + 12 }} aria-hidden="true" />
      </div>
    </div>
  );
}
