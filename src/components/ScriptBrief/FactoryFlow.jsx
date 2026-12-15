import React from 'react';
import { Check, Loader, Sparkles, RefreshCw, ArrowRight } from 'lucide-react';
import { STEPS } from '../../lib/factory/flow';

// The factory path across the Script & Brief tabs. Each step is one press and fills the next tab.
export default function FactoryFlow({ state, busy, note, hooks, hook, onRun, onOpen, onPickHook }) {
    const next = STEPS.find(s => s.id === state.next) || STEPS[STEPS.length - 1];
    const nextLabel = next.id === 'brief' ? 'Write the brief' : next.id === 'edit' ? 'Open the AI edit' : `Make the ${next.label.toLowerCase()} with the factory`;
    return (
        <section className="ff glass-panel" aria-label="Factory path">
            <div className="ff-head">
                <div>
                    <p className="gbp-title"><Sparkles size={15} /> Factory path</p>
                    <p className="gbp-sub text-muted">Go from a brief to the edit with the Content Factory's AI, one step at a time. Each step fills the next tab, and you can change anything before moving on.</p>
                </div>
                <button className="btn-primary ff-go" onClick={() => onRun(next.id)} disabled={!!busy}>
                    {busy ? <Loader size={16} className="spin-slow" /> : <ArrowRight size={16} />}
                    {busy ? `Working on the ${STEPS.find(s => s.id === busy)?.label.toLowerCase()}…` : nextLabel}
                </button>
            </div>

            <ol className="ff-steps">
                {STEPS.map((s, i) => {
                    const done = state.done[s.id];
                    const cls = `ff-step ${done ? 'done' : ''} ${s.id === state.next ? 'next' : ''} ${busy === s.id ? 'busy' : ''}`;
                    return (
                        <li key={s.id} className={cls}>
                            <button className="ff-step-main" onClick={() => (s.tab ? onOpen(s.tab) : onRun(s.id))} title={s.does}>
                                <span className="ff-num">{done ? <Check size={12} /> : i + 1}</span>
                                <span className="ff-label">{s.label}</span>
                            </button>
                            {done && s.id !== 'brief' && s.id !== 'edit' && (
                                <button className="ff-redo" onClick={() => onRun(s.id)} disabled={!!busy} aria-label={`Redo the ${s.label.toLowerCase()} with the factory`} title={`Redo the ${s.label.toLowerCase()}`}>
                                    <RefreshCw size={11} />
                                </button>
                            )}
                        </li>
                    );
                })}
            </ol>

            <p className="ff-does text-muted">{busy ? STEPS.find(s => s.id === busy)?.does : `Next: ${next.does}`}</p>

            {hooks?.length > 0 && (
                <div className="ff-hooks">
                    <span className="ff-hooks-label">Factory hooks</span>
                    {hooks.map(h => (
                        <button key={h} className={`fs-chip ${h === hook ? 'picked' : ''}`} onClick={() => onPickHook(h)} aria-pressed={h === hook}>
                            {h === hook && <Check size={12} />} {h}
                        </button>
                    ))}
                </div>
            )}
            {note && <p className={`fs-note ${note.tone}`}>{note.text}</p>}
        </section>
    );
}
