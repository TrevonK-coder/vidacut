import React from 'react';
import { Scissors, Copy, Trash2, Plus, Film, Music, Upload } from 'lucide-react';
import { SPEEDS, clipLen } from '../../lib/timeline/timeline';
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

/** Settings for whatever is selected: a clip, a text, the music, the end card, or the whole project. */
export default function Inspector({ project, sel, setSel, commit, ops, time, onImport, onAddText, kit }) {
  const clip = sel?.type === 'clip' && project.clips.find(c => c.id === sel.id);
  const text = sel?.type === 'text' && project.texts.find(t => t.id === sel.id);
  const media = clip && project.media.find(m => m.id === clip.mediaId);

  if (clip) return (
    <div className="te-insp">
      <h3><Film size={15} /> Clip</h3>
      <p className="te-muted">{media?.name || 'Missing file'} · uses {clip.in.toFixed(1)}s to {clip.out.toFixed(1)}s · {clipLen(clip).toFixed(1)}s on the timeline</p>
      <Row label="Speed">
        <Seg label="Speed" value={clip.speed} options={SPEEDS.map(s => [s, `${s}×`])} onChange={v => commit(p => ops.updateClip(p, clip.id, { speed: v }))} />
      </Row>
      <Row label={`Clip sound ${Math.round(clip.volume * 100)}%`}>
        <input type="range" min={0} max={2} step={0.05} value={clip.volume}
          onChange={e => commit(p => ops.updateClip(p, clip.id, { volume: +e.target.value }), `vol-${clip.id}`)} />
      </Row>
      <div className="te-actions">
        <button className="te-btn" onClick={() => commit(p => ops.splitAt(p, time))}><Scissors size={14} /> Split at playhead <kbd>S</kbd></button>
        <button className="te-btn" onClick={() => commit(p => ops.duplicateClip(p, clip.id))}><Copy size={14} /> Duplicate</button>
        <button className="te-btn danger" onClick={() => { commit(p => ops.removeClip(p, clip.id)); setSel(null); }}><Trash2 size={14} /> Delete <kbd>Del</kbd></button>
      </div>
      <p className="te-hint">Drag the clip's edges to trim it, or drag the clip to move it.</p>
    </div>
  );

  if (text) return (
    <div className="te-insp">
      <h3>Text</h3>
      <textarea className="te-input" rows={2} maxLength={200} value={text.text} autoFocus
        onChange={e => commit(p => ops.updateText(p, text.id, { text: e.target.value }), `txt-${text.id}`)} />
      <Row label="Where"><Seg label="Where" value={text.pos} options={[['auto', 'Kit'], ['top', 'Top'], ['center', 'Middle'], ['lower', 'Lower']]} onChange={v => commit(p => ops.updateText(p, text.id, { pos: v }))} /></Row>
      <Row label="Style"><Seg label="Style" value={text.style} options={[['auto', 'Kit'], ['box', 'Box'], ['outline', 'Outline']]} onChange={v => commit(p => ops.updateText(p, text.id, { style: v }))} /></Row>
      <Row label="Size"><Seg label="Size" value={text.size} options={[['sm', 'S'], ['md', 'M'], ['lg', 'L']]} onChange={v => commit(p => ops.updateText(p, text.id, { size: v }))} /></Row>
      <Row label="Accent colour"><input type="checkbox" checked={!!text.hook} onChange={e => commit(p => ops.updateText(p, text.id, { hook: e.target.checked }))} /></Row>
      <p className="te-muted">Shows {text.start.toFixed(1)}s to {text.end.toFixed(1)}s. Drag it on the text track to move it, or its edges to change how long it shows.</p>
      <div className="te-actions">
        <button className="te-btn danger" onClick={() => { commit(p => ops.removeText(p, text.id)); setSel(null); }}><Trash2 size={14} /> Delete</button>
      </div>
    </div>
  );

  if (sel?.type === 'music' && project.music) return (
    <div className="te-insp">
      <h3><Music size={15} /> Music</h3>
      <Row label={`Volume ${Math.round(project.music.volume * 100)}%`}>
        <input type="range" min={0} max={1.5} step={0.05} value={project.music.volume} onChange={e => commit(p => ({ ...p, music: { ...p.music, volume: +e.target.value } }), 'music-vol')} />
      </Row>
      <Row label={`Fade out ${project.music.fadeOut.toFixed(1)}s`}>
        <input type="range" min={0} max={4} step={0.1} value={project.music.fadeOut} onChange={e => commit(p => ({ ...p, music: { ...p.music, fadeOut: +e.target.value } }), 'music-fade')} />
      </Row>
      <p className="te-hint">Clip sound plays over the music wherever a clip's sound is on. Make sure you have the right to use this track.</p>
      <div className="te-actions">
        <button className="te-btn danger" onClick={() => { commit(p => ({ ...p, music: null })); setSel(null); }}><Trash2 size={14} /> Remove music</button>
      </div>
    </div>
  );

  if (sel?.type === 'end' && project.endCard) return (
    <div className="te-insp">
      <h3>End card</h3>
      <Row label="Title"><input className="te-input" value={project.endCard.title} maxLength={80} onChange={e => commit(p => ({ ...p, endCard: { ...p.endCard, title: e.target.value } }), 'end-t')} /></Row>
      <Row label="Line under it"><input className="te-input" value={project.endCard.sub} maxLength={80} onChange={e => commit(p => ({ ...p, endCard: { ...p.endCard, sub: e.target.value } }), 'end-s')} /></Row>
      <Row label={`Length ${project.endCard.dur.toFixed(1)}s`}>
        <input type="range" min={1} max={5} step={0.5} value={project.endCard.dur} onChange={e => commit(p => ({ ...p, endCard: { ...p.endCard, dur: +e.target.value } }), 'end-d')} />
      </Row>
      <div className="te-actions"><button className="te-btn danger" onClick={() => { commit(p => ({ ...p, endCard: null })); setSel(null); }}><Trash2 size={14} /> Remove end card</button></div>
    </div>
  );

  // Nothing selected: the project, its look and its media.
  const lookId = PRESETS.find(pr => JSON.stringify(pr.settings) === JSON.stringify(project.look))?.id || (Object.keys(project.look || {}).length ? 'custom' : 'kit');
  return (
    <div className="te-insp">
      <h3>Project</h3>
      <Row label="Name"><input className="te-input" value={project.name} maxLength={80} onChange={e => commit(p => ({ ...p, name: e.target.value }), 'name')} /></Row>
      <Row label="Shape"><Seg label="Shape" value={project.formatId} options={FORMATS.map(f => [f.id, f.id])} onChange={v => commit(p => ({ ...p, formatId: v }))} /></Row>
      <Row label="Text and colours">
        <select className="te-input" value={project.kitId} onChange={e => commit(p => ({ ...p, kitId: e.target.value }))}>
          {KITS.map(k => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
      </Row>
      <Row label="Colour grade">
        <select className="te-input" value={lookId} onChange={e => {
          const v = e.target.value;
          if (v === 'custom') return;
          commit(p => ({ ...p, look: v === 'kit' ? {} : { ...PRESETS.find(pr => pr.id === v).settings } }));
        }}>
          <option value="kit">{kit.name} look</option>
          {PRESETS.map(pr => <option key={pr.id} value={pr.id}>{pr.label}</option>)}
          {lookId === 'custom' && <option value="custom">Custom</option>}
        </select>
      </Row>
      <div className="te-actions">
        <button className="te-btn" onClick={onAddText}><Plus size={14} /> Text at playhead <kbd>T</kbd></button>
        <button className="te-btn" onClick={() => onImport('video')}><Upload size={14} /> Add clips</button>
        <button className="te-btn" onClick={() => onImport('audio')}><Music size={14} /> {project.music ? 'Change music' : 'Add music'}</button>
        {!project.endCard && <button className="te-btn" onClick={() => commit(p => ({ ...p, endCard: { title: 'Follow for more', sub: '', dur: 2 } }))}><Plus size={14} /> End card</button>}
      </div>

      {project.media.some(m => m.kind !== 'audio') && <>
        <h3 className="mt">Media</h3>
        <div className="te-bin">
          {project.media.filter(m => m.kind !== 'audio').map(m => (
            <button key={m.id} className="te-bin-item" title={`Add ${m.name} to the end`} onClick={() => commit(p => ops.insertFromBin(p, m.id))}
              style={{ backgroundImage: m.thumb ? `url(${m.thumb})` : undefined }}>
              <span>{m.name}</span><em>{m.duration.toFixed(1)}s</em><Plus size={14} />
            </button>
          ))}
        </div>
      </>}
      <p className="te-hint"><b>Shortcuts:</b> Space play, S split, Del delete, ←/→ step (Shift for 1s), Ctrl+Z undo, Ctrl+Shift+Z redo, Ctrl+D duplicate, +/− zoom.</p>
    </div>
  );
}
