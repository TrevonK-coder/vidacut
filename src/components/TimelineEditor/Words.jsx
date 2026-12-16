import React, { useMemo, useRef, useState } from 'react';
import { AudioLines, Scissors, Wind, Captions, Loader2, Languages, ZoomIn, Smartphone, Play } from 'lucide-react';
import { timelineWords, untranscribed, CAPTION_STYLES, CAPTION_DEFAULT } from '../../lib/timeline/words';
import { tightenPlan, shortCandidates, PACES } from '../../lib/timeline/autocut';
import { SPEECH_MODELS, SPEECH_LANGS } from '../../lib/speech/transcribe';

const STYLE_LABEL = { karaoke: 'Karaoke', pop: 'Pop', box: 'Highlight', reveal: 'Reveal' };

/**
 * Edit by words. The speech of every clip on the main track, in play order. Click a word to jump there;
 * drag or shift-click to pick a run of words; Delete cuts them out of the video (and the pause after them).
 * Also: the dead-air remover and word-by-word captions.
 */
const PACE_LABEL = { natural: 'Natural', fast: 'Fast', faster: 'Faster' };
const LENGTHS = [[15, 30], [30, 45], [45, 60]];
const mmss = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

export default function WordsPanel({ project, time, onSeek, act, speech, onTranscribe, sound = {} }) {
  const words = useMemo(() => timelineWords(project), [project]);
  const todo = useMemo(() => untranscribed(project), [project]);
  // Tighten: what to cut, and which findings the person unticked.
  const [pace, setPace] = useState('natural');
  const [want, setWant] = useState({ mistakes: true, fillers: true, pauses: true });
  const [keep, setKeep] = useState([]);
  const [showCuts, setShowCuts] = useState(true);
  const plan = useMemo(() => tightenPlan(project, { pace, ...want, skip: keep }), [project, pace, want, keep]);
  const drop = useMemo(() => new Set(showCuts ? plan.drop : []), [plan, showCuts]);
  const mistakes = plan.items.filter(i => i.kind === 'mistake');
  const ums = plan.items.filter(i => i.kind === 'filler').length;
  const pauses = plan.items.find(i => i.kind === 'pause');
  // Punch-ins and Shorts.
  const [every, setEvery] = useState(20);
  const autoPunches = project.clips.filter(c => c.auto).length;
  const [len, setLen] = useState(1);
  const parts = useMemo(() => shortCandidates(project, { min: LENGTHS[len][0], max: LENGTHS[len][1], sound }), [project, len, sound]);
  const [part, setPart] = useState(0);
  const [hooks, setHooks] = useState({});
  const chosen = parts[Math.min(part, parts.length - 1)];
  const hookOf = k => hooks[`${len}:${k}`] ?? parts[k]?.hook ?? '';
  const runTighten = () => { act('tighten', { pace, ...want, skip: keep.join(',') }); setKeep([]); };
  const [pick, setPick] = useState(null); // [a, b] word indexes
  const [model, setModel] = useState(SPEECH_MODELS[0].id);
  const [lang, setLang] = useState('auto');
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
        <p className="te-hint">Click a word to jump there. Drag or shift-click to pick words, then press Delete (or the Cut button) to cut them from the video. Faded words are ums and uhs{drop.size ? '; red words are what Tighten would cut' : ''}.</p>
        <div className="te-transcript" role="listbox" aria-label="Transcript" aria-multiselectable="true">
          {paras.map((ids, k) => (
            <p key={k}>
              {ids.map(i => {
                const x = words[i];
                return (
                  <span key={i} role="option" aria-selected={i >= lo && i <= hi}
                    className={`${i === now ? 'now' : ''} ${i >= lo && i <= hi ? 'pick' : ''} ${x.filler ? 'filler' : ''} ${drop.has(i) ? 'drop' : ''}`}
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

        <h4><Wind size={13} /> Tighten</h4>
        <p className="te-hint">Cuts false starts, retakes, doubled words, ums and long pauses in one go. Pauses are measured after the word cuts, so no join is left with a long gap. When unsure, it leaves a line in.</p>
        <div className="te-seg" role="radiogroup" aria-label="Pace">
          {Object.keys(PACES).map(k => <button key={k} className={pace === k ? 'on' : ''} onClick={() => setPace(k)} title={`Cut pauses over ${PACES[k]}s`}>{PACE_LABEL[k]} · {PACES[k]}s</button>)}
        </div>
        <div className="te-checks">
          <label className="te-check"><input type="checkbox" checked={want.mistakes} onChange={e => setWant(w => ({ ...w, mistakes: e.target.checked }))} /> Retakes and slips</label>
          <label className="te-check"><input type="checkbox" checked={want.fillers} onChange={e => setWant(w => ({ ...w, fillers: e.target.checked }))} /> Ums</label>
          <label className="te-check"><input type="checkbox" checked={want.pauses} onChange={e => setWant(w => ({ ...w, pauses: e.target.checked }))} /> Pauses</label>
        </div>
        {mistakes.length > 0 && (
          <ul className="te-finds" aria-label="Retakes and slips found">
            {mistakes.map(m => {
              const on = !keep.includes(m.id);
              return (
                <li key={m.id} className={on ? '' : 'off'}>
                  <input type="checkbox" checked={on} aria-label={`Cut ${m.reason}`} onChange={() => setKeep(k => (on ? [...k, m.id] : k.filter(x => x !== m.id)))} />
                  <button className="te-find-t" onClick={() => onSeek(m.t0 + 0.001)} title="Jump there">{mmss(m.t0)}</button>
                  <span><b>{m.reason}</b> <s>{m.text}</s></span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="te-muted">{plan.seconds > 0
          ? `Cuts ${plan.seconds.toFixed(1)}s: ${[mistakes.length - keep.filter(k => k[0] === 'm').length > 0 && `${mistakes.length - keep.filter(k => k[0] === 'm').length} retake${mistakes.length > 1 ? 's' : ''} or slip${mistakes.length > 1 ? 's' : ''}`, want.fillers && ums && `${ums} um${ums > 1 ? 's' : ''}`, pauses?.count && `${pauses.count} pause${pauses.count > 1 ? 's' : ''}`].filter(Boolean).join(', ') || 'small joins'}.`
          : 'Nothing to cut at this pace. Tight.'}</p>
        <label className="te-check"><input type="checkbox" checked={showCuts} onChange={e => setShowCuts(e.target.checked)} /> Show the cuts in red in the transcript</label>
        <button className="te-export" onClick={runTighten} disabled={!plan.seconds}><Scissors size={14} /> {plan.seconds ? `Tighten · cut ${plan.seconds.toFixed(1)}s` : 'Tighten'}</button>

        <h4><ZoomIn size={13} /> Punch-ins</h4>
        <p className="te-hint">Zooms in on the lines you stress (said louder, exclaimed, a number) for 2 to 6 seconds and holds, so a talking shot never sits still. Photos get one slow push-in. Clips you zoomed yourself are left alone.</p>
        <label className="te-row"><span>At most one every {every}s</span>
          <input type="range" min={8} max={40} step={1} value={every} onChange={e => setEvery(+e.target.value)} />
        </label>
        <div className="te-actions">
          <button className="te-btn" onClick={() => act('auto_punch', { every })}><ZoomIn size={14} /> Add punch-ins</button>
          {autoPunches > 0 && <button className="te-btn" onClick={() => act('auto_punch', { remove: true })}>Remove {autoPunches}</button>}
        </div>

        <h4><Smartphone size={13} /> Make a Short</h4>
        <p className="te-hint">Finds the strongest part: whole sentences, a first line that hooks (a question, a number, talking to you), dense speech. Making it cuts the edit to that part in 9:16, turns captions on and puts the hook on the first frame. Tighten first so the hook reads clean. Undo brings the full edit back.</p>
        <div className="te-seg" role="radiogroup" aria-label="Short length">
          {LENGTHS.map(([a, b], k) => <button key={k} className={len === k ? 'on' : ''} onClick={() => { setLen(k); setPart(0); }}>{a}–{b}s</button>)}
        </div>
        {parts.length > 0 && (
          <ul className="te-parts" role="radiogroup" aria-label="Best parts">
            {parts.map((x, k) => (
              <li key={`${x.t0}-${x.t1}`} className={chosen === x ? 'on' : ''}>
                <label>
                  <input type="radio" name="short-part" checked={chosen === x} onChange={() => setPart(k)} />
                  <span className="te-part-head"><b>{k === 0 ? 'Best' : `Option ${k + 1}`}</b> · {mmss(x.t0)}–{mmss(x.t1)} · {Math.round(x.t1 - x.t0)}s</span>
                </label>
                <span className="te-part-hook">“{x.hook}”</span>
                {x.why.length > 0 && <span className="te-muted">{x.why.join(' · ')}</span>}
                <button className="te-btn" onClick={() => onSeek(x.t0 + 0.001)}><Play size={12} /> Watch from here</button>
              </li>
            ))}
          </ul>
        )}
        {chosen && <>
          <label className="te-row"><span>Hook on the first frame (leave empty for none)</span>
            <input className="te-input" value={hookOf(parts.indexOf(chosen))} maxLength={80} onChange={e => setHooks(h => ({ ...h, [`${len}:${parts.indexOf(chosen)}`]: e.target.value }))} />
          </label>
          <button className="te-export" onClick={() => act('make_short', { from: chosen.t0, to: chosen.t1, hook: hookOf(parts.indexOf(chosen)) })}><Smartphone size={14} /> Make this {Math.round(chosen.t1 - chosen.t0)}s Short</button>
        </>}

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
