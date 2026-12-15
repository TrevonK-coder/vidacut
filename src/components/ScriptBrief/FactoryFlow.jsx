import React, { useEffect, useState } from 'react';
import { Check, Loader, Sparkles, RefreshCw, ArrowRight, Clock, X, Zap } from 'lucide-react';
import { STEPS } from '../../lib/factory/flow';
import { waitText, elapsedText, longWait } from '../../lib/factory/queue';

const lower = id => STEPS.find(s => s.id === id)?.label.toLowerCase() || id;

// The factory path across the Script & Brief tabs. Each AI step goes to the Content Factory (Trev's Claude or
// Avoni), and fills its tab when the factory answers. Every step can also be made at once from what's written.
export default function FactoryFlow({ state, busy, note, hooks, hook, pending, queue, offerPlain, onRun, onPlain, onStopWaiting, onOpen, onPickHook }) {
    const next = STEPS.find(s => s.id === state.next) || STEPS[STEPS.length - 1];
    const aiStep = next.id !== 'brief' && next.id !== 'edit';
    const nextLabel = next.id === 'brief' ? 'Write the brief' : next.id === 'edit' ? 'Open the AI edit' : `Ask the factory for the ${next.label.toLowerCase()}`;
    const [, tick] = useState(0);
    useEffect(() => { if (!pending) return undefined; const t = setInterval(() => tick(n => n + 1), 30000); return () => clearInterval(t); }, [pending]);

    return (
        <section className="ff glass-panel" aria-label="Factory path">
            <div className="ff-head">
                <div>
                    <p className="gbp-title"><Sparkles size={15} /> Factory path</p>
                    <p className="gbp-sub text-muted">Go from a brief to the edit one step at a time. The factory (Trev's Claude or Avoni) writes each step and it fills the next tab; or make any step at once from what's already written.</p>
                </div>
                <div className="ff-actions">
                    <button className="btn-primary ff-go" onClick={() => onRun(next.id)} disabled={!!busy || !!pending}>
                        {busy ? <Loader size={16} className="spin-slow" /> : pending ? <Clock size={16} /> : <ArrowRight size={16} />}
                        {busy ? 'Sending to the factory…' : pending ? `Waiting for the ${lower(pending.step)}` : nextLabel}
                    </button>
                    {aiStep && !pending && (
                        <button className="fs-chip" onClick={() => onPlain(next.id)} disabled={!!busy} title={`Make the ${next.label.toLowerCase()} now from what's already written, without the factory`}>
                            <Zap size={13} /> Make it now without AI
                        </button>
                    )}
                </div>
            </div>

            <ol className="ff-steps">
                {STEPS.map((s, i) => {
                    const done = state.done[s.id];
                    const waiting = pending?.step === s.id;
                    const cls = `ff-step ${done ? 'done' : ''} ${s.id === state.next ? 'next' : ''} ${waiting ? 'busy' : ''}`;
                    return (
                        <li key={s.id} className={cls}>
                            <button className="ff-step-main" onClick={() => (s.tab ? onOpen(s.tab) : onRun(s.id))} title={s.does}>
                                <span className="ff-num">{waiting ? <Clock size={11} /> : done ? <Check size={12} /> : i + 1}</span>
                                <span className="ff-label">{s.label}</span>
                            </button>
                            {done && s.id !== 'brief' && s.id !== 'edit' && !pending && (
                                <button className="ff-redo" onClick={() => onRun(s.id)} disabled={!!busy} aria-label={`Ask the factory to redo the ${s.label.toLowerCase()}`} title={`Ask the factory to redo the ${s.label.toLowerCase()}`}>
                                    <RefreshCw size={11} />
                                </button>
                            )}
                        </li>
                    );
                })}
            </ol>

            {pending ? (
                <div className="ff-wait" role="status">
                    <p className="ff-wait-title"><Clock size={14} /> The factory is writing the {lower(pending.step)}</p>
                    <p className="ff-wait-est">{longWait(pending.createdAt) ? "This is taking longer than usual, so the factory may not get to it. You can keep waiting, or make it now without AI." : waitText(queue)}</p>
                    <p className="ff-wait-sub text-muted">{elapsedText(pending.createdAt)}. You can keep working or leave this page; it fills in when it's ready.</p>
                    <div className="ff-wait-actions">
                        <button className="fs-chip" onClick={() => onStopWaiting({ andPlain: true })}><Zap size={13} /> Make it now without AI</button>
                        <button className="fs-chip" onClick={() => onStopWaiting()}><X size={13} /> Stop waiting</button>
                    </div>
                </div>
            ) : (
                <p className="ff-does text-muted">{`Next: ${next.does}`}</p>
            )}

            {hooks?.length > 0 && (
                <div className="ff-hooks">
                    <span className="ff-hooks-label">Hooks</span>
                    {hooks.map(h => (
                        <button key={h} className={`fs-chip ${h === hook ? 'picked' : ''}`} onClick={() => onPickHook(h)} aria-pressed={h === hook}>
                            {h === hook && <Check size={12} />} {h}
                        </button>
                    ))}
                </div>
            )}
            {note && <p className={`fs-note ${note.tone}`}>{note.text}</p>}
            {offerPlain && !pending && (
                <button className="fs-chip" onClick={() => onPlain(offerPlain)}><Zap size={13} /> Make the {lower(offerPlain)} now without AI</button>
            )}
        </section>
    );
}
