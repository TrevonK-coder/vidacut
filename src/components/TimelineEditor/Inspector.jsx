import React from 'react';
import { Scissors, Copy, Trash2, Plus, Film, Music, Upload, Layers, Mic, Bookmark, Image as ImageIcon, Wand2 } from 'lucide-react';
import * as T from '../../lib/timeline/timeline';
import { ZOOMS, CLIP_LOOK_KEYS, TRANSITION_INFO } from '../../lib/timeline/pro';
import { KITS, FORMATS } from '../../lib/autoedit/kits';
import { PRESETS } from '../../lib/editing/effectsProcessor';

const Seg = ({ value, options, onChange, label }) => (
  <div className="te-seg" role="radiogroup" aria-label={label}>
    {options.map(([v, l]) => (
      <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>
    ))}
  </div>
);

const Row = ({ label, children }) => <label className="te-row"><span>{label}</span>{children}</label>;
const Slider = ({ label, value, min, max, step = 1, onChange, fmt = v => v }) => (
  <Row label={`${label} ${fmt(value)}`}>
    <input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(+e.target.value)} onDoubleClick={() => onChange(0)} />
  </Row>
);
const zoomId = z => ZOOMS.find(x => JSON.stringify(x.zoom) === JSON.stringify(z))?.id || (z ? 'custom' : 'none');

/**
 * Settings for whatever is selected: a clip, B-roll, voice / sound, text, the music, a marker, the end card,
 * or (nothing selected) the project and its media bin. act(name, args) runs a named action (one undo step);
 * commit(update, mergeKey) is for sliders, so one drag is one undo step.
 */
export default function Inspector({ project, sel, setSel, commit, act, time, onImport, kit, assets }) {
  const clip = sel?.type === 'clip' && project.clips.find(c => c.id === sel.id);
  const text = sel?.type === 'text' && project.texts.find(t => t.id === sel.id);
  const ov = sel?.type === 'overlay' && (project.overlays || []).find(o => o.id === sel.id);
  const au = sel?.type === 'audio' && (project.audios || []).find(a => a.id === sel.id);
  const marker = sel?.type === 'marker' && (project.markers || []).find(m => m.id === sel.id);
  const mediaOf = id => project.media.find(m => m.id === id);

  if (clip) {
    const media = mediaOf(clip.mediaId);
    const isImg = media?.kind === 'image';
    const setLook = (k, v) => commit(p => ({ ...p, clips: p.clips.map(c => (c.id === clip.id ? { ...c, look: { ...(c.look || {}), [k]: v } } : c)) }), `look-${clip.id}-${k}`);
    const setKey = (which, k, v) => commit(p => ({ ...p, clips: p.clips.map(c => {
      if (c.id !== clip.id) return c;
      const z = c.zoom || { from: { s: 1, x: 0, y: 0 }, to: { s: 1, x: 0, y: 0 } };
      return { ...c, zoom: { ...z, [which]: { ...z[which], [k]: v } } };
    }) }), `zoom-${clip.id}-${which}-${k}`);
    const z = clip.zoom || { from: { s: 1, x: 0, y: 0 }, to: { s: 1, x: 0, y: 0 } };
    const max = isImg ? T.IMAGE_MAX : media?.duration || clip.out;
    const len = clip.out - clip.in;
    return (
      <div className="te-insp">
        <h3>{isImg ? <ImageIcon size={15} /> : <Film size={15} />} {isImg ? 'Photo' : 'Clip'}</h3>
        <p className="te-muted">{media?.name || 'Missing file'} · {isImg ? `held ${T.clipLen(clip).toFixed(1)}s` : `uses ${clip.in.toFixed(1)}s to ${clip.out.toFixed(1)}s · ${T.clipLen(clip).toFixed(1)}s on the timeline`}</p>
        {!isImg && <Row label="Speed"><Seg label="Speed" value={clip.speed} options={T.SPEEDS.map(s => [s, `${s}×`])} onChange={v => act('set_clip', { clip: clip.id, speed: v })} /></Row>}
        {!isImg && (
          <Slider label="Clip sound" value={clip.volume} min={0} max={2} step={0.05} fmt={v => `${Math.round(v * 100)}%`}
            onChange={v => commit(p => T.updateClip(p, clip.id, { volume: v }), `vol-${clip.id}`)} />
        )}
        {isImg && <Slider label="Hold for" value={+T.clipLen(clip).toFixed(1)} min={0.5} max={15} step={0.1} fmt={v => `${v}s`} onChange={v => commit(p => T.updateClip(p, clip.id, { out: clip.in + v }), `hold-${clip.id}`)} />}
        {!isImg && max > len + 0.05 && (
          <Slider label="Slip (which moment)" value={+clip.in.toFixed(2)} min={0} max={+(max - len).toFixed(2)} step={0.05} fmt={v => `${v.toFixed(2)}s`}
            onChange={v => commit(p => T.slipClip(p, clip.id, v - p.clips.find(c => c.id === clip.id).in), `slip-${clip.id}`)} />
        )}

        <h4>Enters with</h4>
        <Seg label="Transition" value={clip.trans || 'auto'} options={T.TRANSITIONS.map(t => [t, TRANSITION_INFO[t].label])} onChange={v => act('set_clip', { clip: clip.id, transition: v })} />

        <h4>Motion</h4>
        <Seg label="Zoom" value={zoomId(clip.zoom)} options={[...ZOOMS.map(x => [x.id, x.label]), ...(zoomId(clip.zoom) === 'custom' ? [['custom', 'Custom']] : [])]}
          onChange={v => v !== 'custom' && act('zoom', { clip: clip.id, preset: v })} />
        <details className="te-more">
          <summary>Keyframes</summary>
          {['from', 'to'].map(w => (
            <div key={w} className="te-kf">
              <b>{w === 'from' ? 'Start of clip' : 'End of clip'}</b>
              <Slider label="Zoom" value={z[w].s} min={1} max={2.5} step={0.01} fmt={v => `${v.toFixed(2)}×`} onChange={v => setKey(w, 's', Math.max(1, v))} />
              <Slider label="Look left / right" value={z[w].x} min={-1} max={1} step={0.05} fmt={v => v.toFixed(2)} onChange={v => setKey(w, 'x', v)} />
              <Slider label="Look up / down" value={z[w].y} min={-1} max={1} step={0.05} fmt={v => v.toFixed(2)} onChange={v => setKey(w, 'y', v)} />
            </div>
          ))}
        </details>

        <h4>Colour (this clip)</h4>
        {CLIP_LOOK_KEYS.map(([k, l, lo, hi]) => <Slider key={k} label={l} value={clip.look?.[k] || 0} min={lo} max={hi} onChange={v => setLook(k, v)} />)}
        <p className="te-hint">Adds to the project look. Double-click a slider to reset it.</p>

        <div className="te-actions">
          <button className="te-btn" onClick={() => act('split', { at: time })}><Scissors size={14} /> Split <kbd>S</kbd></button>
          <button className="te-btn" onClick={() => act('duplicate_clip', { clip: clip.id })}><Copy size={14} /> Duplicate</button>
          {Object.keys(clip.look || {}).length > 0 && <button className="te-btn" onClick={() => act('clip_color', { clip: clip.id, reset: true })}>Reset colour</button>}
          <button className="te-btn danger" onClick={() => { act('delete_clip', { clip: clip.id }); setSel(null); }}><Trash2 size={14} /> Delete <kbd>Del</kbd></button>
        </div>
        <p className="te-hint">Drag the edges to trim, the clip to move it, Alt+drag to slip. Q / W trim to the playhead.</p>
      </div>
    );
  }

  if (ov) {
    const m = mediaOf(ov.mediaId);
    const corner = [['top-left', '↖'], ['top-right', '↗'], ['center', '•'], ['bottom-left', '↙'], ['bottom-right', '↘']];
    return (
      <div className="te-insp">
        <h3><Layers size={15} /> B-roll</h3>
        <p className="te-muted">{m?.name || 'Missing'} · {ov.start.toFixed(1)}s to {(ov.start + T.itemLen(ov)).toFixed(1)}s. The main clip's sound keeps playing under it.</p>
        <Row label="Shows as"><Seg label="Mode" value={ov.mode} options={[['cover', 'Full frame'], ['pip', 'Picture-in-picture']]} onChange={v => act('edit_broll', { id: ov.id, mode: v })} /></Row>
        {ov.mode === 'pip' && <>
          <Row label="Corner"><Seg label="Corner" value={null} options={corner} onChange={v => act('edit_broll', { id: ov.id, corner: v })} /></Row>
          <Slider label="Size" value={ov.pip?.size || 0.38} min={0.15} max={0.9} step={0.01} fmt={v => `${Math.round(v * 100)}%`} onChange={v => commit(p => T.updateItem(p, 'overlays', ov.id, { pip: { ...ov.pip, size: v } }), `pip-${ov.id}`)} />
        </>}
        {m?.kind !== 'image' && <Slider label="B-roll sound" value={ov.volume || 0} min={0} max={2} step={0.05} fmt={v => `${Math.round(v * 100)}%`} onChange={v => commit(p => T.updateItem(p, 'overlays', ov.id, { volume: v }), `ovv-${ov.id}`)} />}
        <div className="te-actions"><button className="te-btn danger" onClick={() => { act('delete_broll', { id: ov.id }); setSel(null); }}><Trash2 size={14} /> Delete</button></div>
      </div>
    );
  }

  if (au) {
    const m = mediaOf(au.mediaId);
    return (
      <div className="te-insp">
        <h3><Mic size={15} /> {au.kind === 'sfx' ? 'Sound effect' : 'Voice'}</h3>
        <p className="te-muted">{m?.name || 'Missing'} · {au.start.toFixed(1)}s to {(au.start + T.itemLen(au)).toFixed(1)}s</p>
        <Slider label="Volume" value={au.volume} min={0} max={2} step={0.05} fmt={v => `${Math.round(v * 100)}%`} onChange={v => commit(p => T.updateItem(p, 'audios', au.id, { volume: v }), `auv-${au.id}`)} />
        <Row label="Kind"><Seg label="Kind" value={au.kind} options={[['voice', 'Voice (ducks music)'], ['sfx', 'Sound effect']]} onChange={v => commit(p => ({ ...p, audios: p.audios.map(a => (a.id === au.id ? { ...a, kind: v } : a)) }))} /></Row>
        <div className="te-actions"><button className="te-btn danger" onClick={() => { act('delete_sound', { id: au.id }); setSel(null); }}><Trash2 size={14} /> Delete</button></div>
      </div>
    );
  }

  if (text) return (
    <div className="te-insp">
      <h3>Text</h3>
      <textarea className="te-input" rows={2} maxLength={200} value={text.text} autoFocus
        onChange={e => commit(p => T.updateText(p, text.id, { text: e.target.value }), `txt-${text.id}`)} />
      <Row label="Where"><Seg label="Where" value={text.pos} options={[['auto', 'Kit'], ['top', 'Top'], ['center', 'Middle'], ['lower', 'Lower']]} onChange={v => act('edit_text', { id: text.id, pos: v })} /></Row>
      <Row label="Style"><Seg label="Style" value={text.style} options={[['auto', 'Kit'], ['box', 'Box'], ['outline', 'Outline']]} onChange={v => act('edit_text', { id: text.id, style: v })} /></Row>
      <Row label="Size"><Seg label="Size" value={text.size} options={[['sm', 'S'], ['md', 'M'], ['lg', 'L']]} onChange={v => act('edit_text', { id: text.id, size: v })} /></Row>
      <Row label="Accent colour"><input type="checkbox" checked={!!text.hook} onChange={e => act('edit_text', { id: text.id, hook: e.target.checked })} /></Row>
      <p className="te-muted">Shows {text.start.toFixed(1)}s to {text.end.toFixed(1)}s ({(text.text.trim().split(/\s+/).filter(Boolean).length / Math.max(0.1, text.end - text.start)).toFixed(1)} words a second; about 3 reads well).</p>
      <div className="te-actions"><button className="te-btn danger" onClick={() => { act('delete_text', { id: text.id }); setSel(null); }}><Trash2 size={14} /> Delete</button></div>
    </div>
  );

  if (marker) return (
    <div className="te-insp">
      <h3><Bookmark size={15} /> Marker at {marker.t.toFixed(2)}s</h3>
      <input className="te-input" value={marker.label} placeholder="Note for this moment" maxLength={80} autoFocus onChange={e => commit(p => T.updateMarker(p, marker.id, { label: e.target.value }), `mk-${marker.id}`)} />
      <div className="te-actions"><button className="te-btn danger" onClick={() => { act('delete_marker', { id: marker.id }); setSel(null); }}><Trash2 size={14} /> Delete</button></div>
    </div>
  );

  if (sel?.type === 'music' && project.music) {
    const beats = assets[project.music.mediaId]?.sound?.beats?.length || 0;
    return (
      <div className="te-insp">
        <h3><Music size={15} /> Music</h3>
        <Slider label="Volume" value={project.music.volume} min={0} max={1.5} step={0.05} fmt={v => `${Math.round(v * 100)}%`} onChange={v => commit(p => ({ ...p, music: { ...p.music, volume: v } }), 'music-vol')} />
        <Slider label="Fade out" value={project.music.fadeOut} min={0} max={4} step={0.1} fmt={v => `${v.toFixed(1)}s`} onChange={v => commit(p => ({ ...p, music: { ...p.music, fadeOut: v } }), 'music-fade')} />
        <Row label="Ducking"><label className="te-check"><input type="checkbox" checked={project.music.duck !== false} onChange={e => act('set_music', { duck: e.target.checked })} /> Dip the music while someone talks</label></Row>
        <p className="te-muted">{beats ? `${beats} beats found. They show on the timeline and edges snap to them.` : 'Finding the beats…'}</p>
        <div className="te-actions">
          <button className="te-btn" onClick={() => act('beat_sync', {})} disabled={!beats}><Wand2 size={14} /> Snap every cut to the beat</button>
          <button className="te-btn danger" onClick={() => { act('remove_music', {}); setSel(null); }}><Trash2 size={14} /> Remove music</button>
        </div>
        <p className="te-hint">Make sure you have the right to use this track.</p>
      </div>
    );
  }

  if (sel?.type === 'end' && project.endCard) return (
    <div className="te-insp">
      <h3>End card</h3>
      <Row label="Title"><input className="te-input" value={project.endCard.title} maxLength={80} onChange={e => commit(p => ({ ...p, endCard: { ...p.endCard, title: e.target.value } }), 'end-t')} /></Row>
      <Row label="Line under it"><input className="te-input" value={project.endCard.sub} maxLength={80} onChange={e => commit(p => ({ ...p, endCard: { ...p.endCard, sub: e.target.value } }), 'end-s')} /></Row>
      <Slider label="Length" value={project.endCard.dur} min={1} max={5} step={0.5} fmt={v => `${v.toFixed(1)}s`} onChange={v => commit(p => ({ ...p, endCard: { ...p.endCard, dur: v } }), 'end-d')} />
      <div className="te-actions"><button className="te-btn danger" onClick={() => { act('end_card', { remove: true }); setSel(null); }}><Trash2 size={14} /> Remove end card</button></div>
    </div>
  );

  // Nothing selected: the project, its look and its media.
  const lookId = PRESETS.find(pr => JSON.stringify(pr.settings) === JSON.stringify(project.look))?.id || (Object.keys(project.look || {}).length ? 'custom' : 'kit');
  const dragMedia = m => e => { e.dataTransfer.setData('text/vidacut-media', m.id); e.dataTransfer.effectAllowed = 'copy'; };
  return (
    <div className="te-insp">
      <h3>Project</h3>
      <Row label="Shape"><Seg label="Shape" value={project.formatId} options={FORMATS.map(f => [f.id, f.id])} onChange={v => act('set_project', { format: v })} /></Row>
      <Row label="Text and colours">
        <select className="te-input" value={project.kitId} onChange={e => act('set_project', { kit: e.target.value })}>
          {KITS.map(k => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
      </Row>
      <Row label="Colour grade">
        <select className="te-input" value={lookId} onChange={e => { if (e.target.value !== 'custom') act('set_project', { look: e.target.value }); }}>
          <option value="kit">{kit.name} look</option>
          {PRESETS.map(pr => <option key={pr.id} value={pr.id}>{pr.label}</option>)}
          {lookId === 'custom' && <option value="custom">Custom</option>}
        </select>
      </Row>
      <div className="te-actions">
        <button className="te-btn" onClick={() => onImport('video')}><Upload size={14} /> Clips or photos</button>
        <button className="te-btn" onClick={() => onImport('broll')}><Layers size={14} /> B-roll <kbd>B</kbd></button>
        <button className="te-btn" onClick={() => onImport('audio')}><Music size={14} /> {project.music ? 'Change music' : 'Music'}</button>
        <button className="te-btn" onClick={() => onImport('sound')}><Mic size={14} /> Voice / sound file</button>
        <button className="te-btn" onClick={() => act('add_text', {})}><Plus size={14} /> Text <kbd>T</kbd></button>
        {!project.endCard && <button className="te-btn" onClick={() => act('end_card', {})}><Plus size={14} /> End card</button>}
      </div>

      {project.media.length > 0 && <>
        <h3 className="mt">Media</h3>
        <p className="te-hint">Drag onto a track, or tap to add to the end (photos and clips) or at the playhead (sound).</p>
        <div className="te-bin">
          {project.media.map(m => (
            <button key={m.id} className={`te-bin-item ${m.kind}`} draggable onDragStart={dragMedia(m)}
              title={m.kind === 'audio' ? `Place ${m.name} at the playhead` : `Add ${m.name} to the end`}
              onClick={() => (m.kind === 'audio' ? act('add_sound', { media: m.id }) : act('add_clip', { media: m.id }))}
              style={{ backgroundImage: m.thumb || assets[m.id]?.strip?.[0]?.src ? `url(${m.thumb || assets[m.id].strip[0].src})` : undefined }}>
              <span>{m.kind === 'audio' ? '♪ ' : ''}{m.name}</span><em>{m.kind === 'image' ? 'photo' : `${(+m.duration).toFixed(1)}s`}</em><Plus size={14} />
            </button>
          ))}
        </div>
      </>}
      <p className="te-hint"><b>Keys:</b> Space play · J K L shuttle · S split · Q/W trim to playhead · I/O mark range · Shift+Del delete range · M marker · T text · B B-roll · N snapping · ↑/↓ previous / next edit · Ctrl+K command bar · Ctrl+Z undo.</p>
    </div>
  );
}
