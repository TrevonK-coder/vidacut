import React, { useMemo, useRef, useState } from 'react';
import { AudioLines, Scissors, Wind, Captions, Loader2, Languages } from 'lucide-react';
import { timelineWords, deadAir, untranscribed, CAPTION_STYLES, CAPTION_DEFAULT } from '../../lib/timeline/words';
import { SPEECH_MODELS, SPEECH_LANGS } from '../../lib/speech/transcribe';

const STYLE_LABEL = { karaoke: 'Karaoke', pop: 'Pop', box: 'Highlight', reveal: 'Reveal' };

/**
 * Edit by words. The speech of every clip on the main track, in play order. Click a word to jump there;
 * drag or shift-click to pick a run of words; Delete cuts them out of the video (and the pause after them).
 * Also: the dead-air remover and word-by-word captions.
 */
export default function WordsPanel({ project, time, onSeek, act, speech, onTranscribe }) {
  const words = useMemo(() => timelineWords(project), [project]);
  const todo = useMemo(() => untranscribed(project), [project]);
  const dead = useMemo(() => deadAir(project), [project]);
  const [pick, setPick] = useState(null); // [a, b] word indexes
  const [model, setModel] = useState(SPEECH_MODELS[0].id);
  const [lang, setLang] = useState('auto');
  const [punch, setPunch] = useState(true);
  const dragging = useRef(false);
  const caps = { ...CAPTION_DEFAULT, on: false, ...(project.captions || {}) };
  const now = words.findIndex(x => time >= x.t0 && time < x.t1);
  const lo = pick ? Math.min(...pick) : -1, hi = pick ? Math.max(...pick) : -1;

  const cut = () => {
    if (!pick) return;
    act('cut_words', { words: `${lo}-${hi}` });
    setPick(null);
  };
  const key = e => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && pick) { e.preventDefault(); e.stopPropagation(); cut(); }
    else if (e.key === 'Escape') { e.stopPropagation(); setPick(null); }
  };
  const down = (e, i) => {
    e.preventDefault();
    e.currentTarget.closest('.te-words')?.focus({ preventScroll: true }); // so Delete reaches this panel
    if (e.shiftKey && pick) setPick([pick[0], i]);
    else { setPick([i, i]); dragging.current = true; onSeek(words[i].t0 + 0.001); }
  };

  // Paragraphs: a new one at each clip change or a long pause.
  const paras = [];
  words.forEach((x, i) => {
    const prev = words[i - 1];
    if (!prev || prev.clipId !== x.clipId || x.t0 - prev.t1 > 1.2) paras.push([]);
    paras.at(-1).push(i);
  });

  return (
    <div className="te-insp te-words" onKeyDown={key} tabIndex={-1} onPointerUp={() => { dragging.current = false; }}>
      <h3><AudioLines size={15} /> Edit by words</h3>

      {(todo.length > 0 || speech.busy) && (
        <div className="te-connect">
          <b>{words.length ? `${todo.length} more clip${todo.length > 1 ? 's' : ''} to write out` : 'Write out what\'s said'}</b>
          <p className="te-hint">Vidacut listens to your clips and writes every word with its time. It runs in this browser: nothing is uploaded and it's free. The first time, it downloads a speech model and keeps it for next time.</p>
          <div className="te-seg" role="radiogroup" aria-label="Speech model">
            {SPEECH_MODELS.map(m => <button key={m.id} className={model === m.id ? 'on' : ''} onClick={() => setModel(m.id)} disabled={speech.busy}>{m.label} · {m.size}</button>)}
          </div>
          <label className="te-row"><span><Languages size={12} /> Language</span>
            <select className="te-input" value={lang} onChange={e => setLang(e.target.value)} disabled={speech.busy}>
              {SPEECH_LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <button className="te-export" onClick={() => onTranscribe({ model, language: lang })} disabled={speech.busy || !todo.length}>
            {speech.busy ? <><Loader2 size={14} className="spin" /> {speech.text}</> : <><AudioLines size={14} /> Write out the speech</>}
          </button>
          {speech.busy && speech.pct != null && <div className="te-bar"><i style={{ width: `${speech.pct}%` }} /></div>}
          {speech.error && <p className="te-bad">{speech.error}</p>}
        </div>
      )}

      {words.length > 0 && <>
        <p className="te-hint">Click a word to jump there. Drag or shift-click to pick words, then press Delete (or the Cut button) to cut them from the video. Faded words are ums and uhs.</p>
        <div className="te-transcript" role="listbox" aria-label="Transcript" aria-multiselectable="true">
          {paras.map((ids, k) => (
            <p key={k}>
              {ids.map(i => {
                const x = words[i];
                return (
                  <span key={i} role="option" aria-selected={i >= lo && i <= hi}
                    className={`${i === now ? 'now' : ''} ${i >= lo && i <= hi ? 'pick' : ''} ${x.filler ? 'filler' : ''}`}
                    onPointerDown={e => down(e, i)} onPointerEnter={() => { if (dragging.current && pick) setPick([pick[0], i]); }}
                    title={`${x.t0.toFixed(2)}s`}>{x.w} </span>
                );
              })}
            </p>
          ))}
        </div>
        <div className="te-actions">
          <button className="te-btn danger" onClick={cut} disabled={!pick}><Scissors size={14} /> {pick ? `Cut ${hi - lo + 1} word${hi > lo ? 's' : ''}` : 'Pick words to cut'} <kbd>Del</kbd></button>
          {pick && <button className="te-btn" onClick={() => setPick(null)}>Clear</button>}
        </div>

        <h4><Wind size={13} /> Dead air</h4>
        <p className="te-muted">{dead.ranges.length ? `${dead.seconds.toFixed(1)}s of pauses${dead.fillers ? ` and ${dead.fillers} um${dead.fillers > 1 ? 's' : ''}` : ''} can go.` : 'No long pauses left. Tight.'}</p>
        <label className="te-check"><input type="checkbox" checked={punch} onChange={e => setPunch(e.target.checked)} /> Punch in on every other jump cut</label>
        <button className="te-export" onClick={() => act('remove_dead_air', { punch })} disabled={!dead.ranges.length}><Wind size={14} /> Remove dead air</button>

        <h4><Captions size={13} /> Captions from the speech</h4>
        <label className="te-check"><input type="checkbox" checked={!!caps.on} onChange={e => act('set_captions', { on: e.target.checked })} /> Show word-by-word captions</label>
        {caps.on && <>
          <div className="te-seg" role="radiogroup" aria-label="Caption style">
            {CAPTION_STYLES.map(s => <button key={s} className={caps.style === s ? 'on' : ''} onClick={() => act('set_captions', { style: s })}>{STYLE_LABEL[s]}</button>)}
          </div>
          <div className="te-seg" role="radiogroup" aria-label="Caption position">
            {['top', 'center', 'lower'].map(s => <button key={s} className={caps.pos === s ? 'on' : ''} onClick={() => act('set_captions', { pos: s })}>{s === 'lower' ? 'Bottom' : s[0].toUpperCase() + s.slice(1)}</button>)}
          </div>
          <div className="te-seg" role="radiogroup" aria-label="Caption size">
            {['sm', 'md', 'lg'].map(s => <button key={s} className={caps.size === s ? 'on' : ''} onClick={() => act('set_captions', { size: s })}>{{ sm: 'Small', md: 'Medium', lg: 'Large' }[s]}</button>)}
          </div>
          <label className="te-row"><span>Words on screen: {caps.words}</span>
            <input type="range" min={1} max={6} step={1} value={caps.words} onChange={e => act('set_captions', { words: +e.target.value })} />
          </label>
        </>}
      </>}
    </div>
  );
}
