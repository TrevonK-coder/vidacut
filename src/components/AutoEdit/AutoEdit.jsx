import React, { useState } from 'react';
import { Sparkles, Wand2, RefreshCw, CheckCircle2, AlertTriangle } from 'lucide-react';
import { KITS, FORMATS, QUALITIES, getKit } from '../../lib/autoedit/kits';
import { applyWords, qa } from '../../lib/autoedit/planner';
import './AutoEdit.css';
import { aiNote } from '../../lib/ai/factoryAI';

const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 700px)').matches;

/** Step 2: what the video is about, which look, which shape, how long. */
export function BriefStep({ brief, setBrief, kitId, setKitId, formatId, setFormatId, length, setLength, quality, setQuality, onBack, onPlan, planning }) {
  const kit = getKit(kitId);
  return (
    <div className="ae">
      <h2><Sparkles size={20} className="icon-gradient" /> Tell the AI what this video is</h2>
      <p className="text-muted text-sm">What it's for, what to say, any offer, handle or date. The AI writes the hook and captions from this and only claims what you write or what your clips show.</p>
      <textarea className="ae-brief" value={brief} onChange={e => setBrief(e.target.value)} rows={4} maxLength={1200}
        placeholder="e.g. New cafe opening in Westlands this Saturday. Free coffee for the first 50 people. Follow @ourcafe." />

      <h3 className="ae-label">Pick a look</h3>
      <div className="ae-kits" role="radiogroup" aria-label="Style kit">
        {KITS.map(k => (
          <button key={k.id} type="button" role="radio" aria-checked={k.id === kitId}
            className={`ae-kit ${k.id === kitId ? 'on' : ''}`} onClick={() => { setKitId(k.id); setLength(Math.max(k.lengthS[0], Math.min(k.lengthS[1], length))); }}
            style={{ '--k-base': k.palette.base, '--k-accent': k.palette.accent, '--k-text': k.palette.text }}>
            <span className="ae-swatch" aria-hidden="true"><i /><i /><i /></span>
            <b>{k.name}</b>
            <span>{k.blurb}</span>
          </button>
        ))}
      </div>

      <div className="ae-row">
        <div>
          <h3 className="ae-label">Shape</h3>
          <div className="ae-seg" role="radiogroup" aria-label="Shape">
            {FORMATS.map(f => (
              <button key={f.id} type="button" role="radio" aria-checked={f.id === formatId} className={f.id === formatId ? 'on' : ''} onClick={() => setFormatId(f.id)}>
                <span className={`ae-shape s${f.id.replace(':', 'x')}`} aria-hidden="true" />{f.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <h3 className="ae-label">Length · {length} seconds</h3>
          <input className="ae-range" type="range" min={kit.lengthS[0]} max={kit.lengthS[1]} value={length} onChange={e => setLength(+e.target.value)} aria-label="Length in seconds" />
          <h3 className="ae-label">Quality</h3>
          <div className="ae-seg" role="radiogroup" aria-label="Quality">
            {QUALITIES.map(q => (
              <button key={q.id} type="button" role="radio" aria-checked={q.id === quality} className={q.id === quality ? 'on' : ''} onClick={() => setQuality(q.id)}>{q.label}</button>
            ))}
          </div>
          {quality === 'hd' && isPhone() && <p className="ae-hint">HD takes a lot longer on a phone. Fast is fine for posting drafts.</p>}
        </div>
      </div>

      <div className="btn-group mt-l">
        <button className="btn-secondary" onClick={onBack}>Back</button>
        <button className="btn-primary" onClick={onPlan} disabled={!brief.trim() || planning}>
          {planning ? <><RefreshCw size={16} className="spin" /> Planning…</> : <><Wand2 size={16} /> Plan my edit</>}
        </button>
      </div>
    </div>
  );
}

/** Step 3: the AI's plan, editable, with the QA check. */
export function PlanStep({ plan, setPlan, kitId, hasMusic, onBack, onReplan, onRender, onTimeline, planning }) {
  const kit = getKit(kitId);
  const [hook, setHook] = useState(plan.hook);
  const [caps, setCaps] = useState(plan.sections.map(s => s.caption));
  const [endTitle, setEndTitle] = useState(plan.endTitle);
  const [endSub, setEndSub] = useState(plan.endSub);
  const live = applyWords(plan, kit, { hook, sections: caps, endTitle, endSub });
  const checks = qa(live, kit, { musicNamed: hasMusic });
  const count = s => s.trim().split(/\s+/).filter(Boolean).length;

  const field = (label, value, set, max) => (
    <label className="ae-field">
      <span>{label} <em className={count(value) > max ? 'bad' : ''}>{count(value)}/{max}</em></span>
      <input value={value} onChange={e => set(e.target.value)} />
    </label>
  );

  return (
    <div className="ae">
      <h2><Sparkles size={20} className="icon-gradient" /> Your edit plan</h2>
      <p className="text-muted text-sm">
        {plan.source === 'ai' ? 'The AI wrote these from your brief and your clips.' : `${aiNote()} For now these come straight from your brief.`}
        {' '}Change any words, then render. {live.segments.length} shots, {live.total.toFixed(1)}s, {kit.name}.
      </p>

      <div className="ae-plan">
        {field('Hook (first 2 seconds)', hook, setHook, kit.maxWords)}
        {plan.sections.map((s, i) => field(`Beat ${i + 1}: ${s.role}`, caps[i], v => setCaps(c => c.map((x, j) => (j === i ? v : x))), kit.maxWords))}
        {kit.endCard && <>
          {field('End card', endTitle, setEndTitle, kit.maxWords)}
          {field('End card line (optional)', endSub, setEndSub, 10)}
        </>}
      </div>

      <ol className="ae-timeline" aria-label="Shots">
        {live.segments.map((s, i) => (
          <li key={i} style={{ flexGrow: s.dur }} className={s.hook ? 'hook' : ''} title={`Shot ${i + 1}: clip ${s.clip + 1}, ${s.dur.toFixed(1)}s`}>
            <span>{s.clip + 1}</span>
          </li>
        ))}
        {kit.endCard && <li style={{ flexGrow: live.endS }} className="end"><span>End</span></li>}
      </ol>
      <p className="ae-hint">Each block is a shot; the number is which of your clips it uses. Cuts land on the music's beats.</p>

      <ul className="ae-qa" aria-label="Checks before render">
        {checks.map((c, i) => (
          <li key={i} className={c.ok ? (c.warn ? 'warn' : 'ok') : 'bad'}>
            {c.ok && !c.warn ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />} {c.text}
          </li>
        ))}
      </ul>

      <div className="btn-group mt-l">
        <button className="btn-secondary" onClick={onBack}>Back</button>
        <button className="btn-secondary" onClick={onReplan} disabled={planning}>
          <RefreshCw size={16} className={planning ? 'spin' : ''} /> New plan
        </button>
        {onTimeline && <button className="btn-secondary" onClick={() => { setPlan(live); onTimeline(live); }}>✂️ Fine-tune on the timeline</button>}
        <button className="btn-primary" onClick={() => { setPlan(live); onRender(live); }}>✨ Render video</button>
      </div>
    </div>
  );
}
