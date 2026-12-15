import React, { useRef, useState } from 'react';
import {
    Sparkles, Loader, Plus, Trash2, Copy, Download, Clapperboard, Wand2, FileText, List,
    CheckCircle2, AlertCircle, Info, RefreshCw, Inbox, TrendingUp,
} from 'lucide-react';
import { KITS } from '../../lib/autoedit/kits';
import {
    FORMATS, PURPOSES, MODES, MODELS, HOOK_MAX_WORDS, NOT_CLAUSE,
    emptySkeleton, generateSkeleton, fromJob, checks, totalEstimate,
    estimateShot, newBeat, newShot, renumberShots, retime, wordCount, buildPrompt,
    toFactory, toMarkdown, toScenes, toShotRows, toEditBrief, toHiggsfieldPrompts,
} from '../../lib/factory/skeleton';
import { HUB } from '../../lib/studio/studio';
import { briefFromTrend } from '../../lib/factory/flow';
import { aiNote } from '../../lib/ai/factoryAI';

const hasSharedSession = () => typeof document !== 'undefined' && /(?:^|;\s*)gtb-auth\.0=/.test(document.cookie);

function download(name, text, type = 'text/plain') {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// Factory jobs this editor can see (the database decides), to start a skeleton from.
function JobPicker({ onPick }) {
    const [state, setState] = useState({ status: 'idle', jobs: [], error: null });
    const signedIn = hasSharedSession();

    const load = async () => {
        setState(s => ({ ...s, status: 'loading', error: null }));
        try {
            const { listJobs } = await import('../../lib/studio/studio');
            setState({ status: 'ready', jobs: await listJobs(), error: null });
        } catch (e) { setState({ status: 'error', jobs: [], error: e.message }); }
    };

    if (!signedIn) {
        return (
            <p className="fs-muted">
                <Inbox size={13} /> Factory jobs open here once you're signed in to Glad To Build. <a href={`${HUB}/`}>Sign in</a>
            </p>
        );
    }
    return (
        <div className="fs-jobs">
            {state.status !== 'ready' && (
                <button className="fs-chip" onClick={load} disabled={state.status === 'loading'}>
                    {state.status === 'loading' ? <Loader size={13} className="spin-slow" /> : <Inbox size={13} />} Start from a factory job
                </button>
            )}
            {state.error && <p className="ai-error">{state.error}</p>}
            {state.status === 'ready' && (state.jobs.length
                ? <div className="fs-job-list">{state.jobs.map(j => (
                    <button key={j.id} className="fs-job" onClick={() => onPick(j)}>
                        <span className="fs-job-title">{j.title || j.id}</span>
                        <span className="fs-job-meta">{j.page} · {j.status}</span>
                    </button>
                ))}</div>
                : <p className="fs-muted">No factory jobs are open to you right now.</p>)}
        </div>
    );
}

// The skeleton and brief live in Script & Brief, so the factory path and every tab share them.
// TrendSync's verified trends, to start a brief from (signed-in team members).
function TrendPicker({ onPick }) {
    const [state, setState] = useState({ status: 'idle', trends: [], error: null });
    if (!hasSharedSession()) return null;
    const load = async () => {
        setState(s => ({ ...s, status: 'loading', error: null }));
        try {
            const { listTrends } = await import('../../lib/studio/studio');
            setState({ status: 'ready', trends: await listTrends(), error: null });
        } catch (e) { setState({ status: 'error', trends: [], error: e.message }); }
    };
    return (
        <div className="fs-jobs">
            {state.status !== 'ready' && (
                <button className="fs-chip" onClick={load} disabled={state.status === 'loading'}>
                    {state.status === 'loading' ? <Loader size={13} className="spin-slow" /> : <TrendingUp size={13} />} Start from a factory trend
                </button>
            )}
            {state.error && <p className="ai-error">{state.error}</p>}
            {state.status === 'ready' && (state.trends.length
                ? <div className="fs-job-list">{state.trends.map(t => (
                    <button key={t.id} className="fs-job" onClick={() => onPick(t)}>
                        <span className="fs-job-title">{t.title}</span>
                        <span className="fs-job-meta">{[t.platform, t.category].filter(Boolean).join(' · ')}</span>
                    </button>
                ))}</div>
                : <p className="fs-muted">No verified trends right now.</p>)}
        </div>
    );
}

export default function FactorySkeleton({ sk, setSk, brief, setBrief, onToScript, onToShots, onUseInEdit, onShotsEdited }) {
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState(null);
    const abortRef = useRef(null);

    const flash = (text, tone = 'ok') => { setNote({ text, tone }); setTimeout(() => setNote(null), 3500); };
    const set = patch => setSk(p => ({ ...p, ...patch }));
    const kit = KITS.find(k => k.id === sk.kitId) || KITS[0];

    const generate = async () => {
        abortRef.current?.abort();
        const ac = new AbortController(); abortRef.current = ac;
        setBusy(true); setNote(null);
        try {
            const next = await generateSkeleton(brief, sk, ac.signal);
            setSk(next);
            flash(next.source === 'ai' ? 'Skeleton written. Check the hook and shots, then hand it on.' : `${aiNote()} For now this skeleton comes straight from your brief.`, next.source === 'ai' ? 'ok' : 'warn');
        } catch (e) { if (e.name !== 'AbortError') flash(e.message, 'warn'); }
        finally { setBusy(false); }
    };

    const updBeat = (id, f, v) => set({ beats: sk.beats.map(b => b.id === id ? { ...b, [f]: v } : b) });
    const updShot = (i, f, v) => { onShotsEdited?.(); updShotRaw(i, f, v); };
    const updShotRaw = (i, f, v) => set({
        shots: sk.shots.map((s, j) => {
            if (j !== i) return s;
            const n = { ...s, [f]: f === 'durationS' ? Math.max(1, Math.min(15, Number(v) || 1)) : v };
            if (f === 'mode' && v === 'image') n.model = 'gpt_image_2_6';
            if (f === 'model' && v === 'gpt_image_2_6') n.mode = 'image';
            n.estimate = estimateShot(n);
            return n;
        }),
    });
    const fixPrompt = i => {
        const s = sk.shots[i];
        const base = (s.prompt || '').replace(/,?\s*NOT:.*$/i, '').replace(/,?\s*9:16(,\s*\d+s)?/g, '').trim();
        updShot(i, 'prompt', buildPrompt({ subject: base }, sk.promptStyle, s.durationS, s.mode));
    };

    const list = checks(sk);
    const passing = list.filter(c => !c.info && c.ok).length;
    const total = list.filter(c => !c.info).length;
    const est = totalEstimate(sk);

    const copyFactory = async () => {
        const json = JSON.stringify(toFactory(sk), null, 2);
        try { await navigator.clipboard.writeText(json); flash('Copied in the factory format. Paste it into the floor item or a handoff note.'); }
        catch { download('skeleton.factory.json', json, 'application/json'); flash('Saved as a file instead (copy was blocked).'); }
    };

    const copyPrompts = async () => {
        const text = toHiggsfieldPrompts(sk);
        try { await navigator.clipboard.writeText(text); flash('Higgsfield prompts copied, one per shot, with model, seconds and estimate.'); }
        catch { download('higgsfield-prompts.txt', text); flash('Saved as a file instead (copy was blocked).'); }
    };

    return (
        <div className="sb-section fs">
            {/* ─── Brief ─── */}
            <div className="fs-brief glass-panel">
                <div className="fs-brief-head">
                    <div>
                        <p className="gbp-title"><Clapperboard size={15} /> Factory skeleton</p>
                        <p className="gbp-sub text-muted">
                            The Content Factory's pre-production in one place: hook, beat timeline, Higgsfield shot list with a
                            credit estimate, and caption. Write a line, generate, then edit anything.
                        </p>
                    </div>
                    <div className="fs-sources">
                        <TrendPicker onPick={t => {
                            setBrief(briefFromTrend(t));
                            set({ trendId: t.id, page: sk.page || (Array.isArray(t.suggested_pages) && t.suggested_pages[0]) || '' });
                            flash(`Brief started from the trend "${t.title}". Next, get the factory's hooks.`);
                        }} />
                        <JobPicker onPick={job => { setSk(fromJob(job, sk.kitId)); setBrief(job.brief?.hook || job.title || ''); flash(`Opened ${job.title || job.id}. Its script and shots are filled in where the job had them.`); }} />
                    </div>
                </div>

                <textarea className="ai-raw-input" rows={3} maxLength={1500} value={brief} onChange={e => setBrief(e.target.value)}
                    placeholder="e.g. A barber in Nairobi gets bookings at midnight because his DMs answer themselves. CTA: Message DEMO for a free demo." />

                <div className="fs-controls">
                    <label className="fs-field">
                        <span>Style kit</span>
                        <select value={sk.kitId} onChange={e => { const k = KITS.find(x => x.id === e.target.value); const L = Math.round((k.lengthS[0] + k.lengthS[1]) / 2); set({ kitId: k.id, lengthS: L, beats: retime(sk.beats, L) }); }}>
                            {KITS.map(k => <option key={k.id} value={k.id}>{k.name}</option>)}
                        </select>
                    </label>
                    <label className="fs-field">
                        <span>Format</span>
                        <select value={sk.formatVariant} onChange={e => set({ formatVariant: e.target.value })}>
                            {FORMATS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
                        </select>
                    </label>
                    <label className="fs-field fs-narrow">
                        <span>Length (s)</span>
                        <input type="number" min={6} max={90} value={sk.lengthS} onChange={e => { const L = Math.max(6, Math.min(90, Number(e.target.value) || 6)); set({ lengthS: L, beats: retime(sk.beats, L) }); }} />
                    </label>
                    <label className="fs-field fs-wide">
                        <span>Page look for shots (optional)</span>
                        <input value={sk.promptStyle} maxLength={300} onChange={e => set({ promptStyle: e.target.value })} placeholder="e.g. after-hours practical light, cool blue monitor glow, slow push-in" />
                    </label>
                </div>

                <div className="fs-brief-actions">
                    <button className="btn-ai-refine" onClick={generate} disabled={busy || !brief.trim()}>
                        {busy ? <Loader size={14} className="spin-slow" /> : <Sparkles size={14} />}
                        {busy ? 'Writing the skeleton…' : 'Generate skeleton'}
                    </button>
                    <button className="fs-chip" onClick={() => { if (confirm('Start a blank skeleton? The current one is replaced.')) setSk(emptySkeleton(sk.kitId)); }}>
                        <RefreshCw size={13} /> Start blank
                    </button>
                    <span className="fs-muted">{kit.blurb}</span>
                </div>
                {note && <p className={`fs-note ${note.tone}`}>{note.text}</p>}
            </div>

            {/* ─── Title, page, hook ─── */}
            <div className="fs-grid3">
                <label className="fs-field"><span>Title</span><input value={sk.title} maxLength={120} onChange={e => set({ title: e.target.value })} placeholder="Working title" /></label>
                <label className="fs-field"><span>Page or client</span><input value={sk.page} maxLength={60} onChange={e => set({ page: e.target.value })} placeholder="@handle" /></label>
                <label className="fs-field">
                    <span>Hook <em className={wordCount(sk.hook) > HOOK_MAX_WORDS ? 'over' : ''}>{wordCount(sk.hook)}/{HOOK_MAX_WORDS} words</em></span>
                    <input value={sk.hook} maxLength={120} onChange={e => set({ hook: e.target.value })} placeholder="Stops the scroll in 2 seconds" />
                </label>
            </div>

            {/* ─── Timeline template ─── */}
            <section className="fs-block">
                <header className="fs-block-head">
                    <h4>Timeline</h4>
                    <span className="fs-muted">Time · picture · on-screen text (max {kit.maxWords} words) · voiceover</span>
                </header>
                <div className="fs-table-wrap">
                    <table className="fs-table">
                        <thead><tr><th className="w-time">Time</th><th className="w-beat">Beat</th><th>Picture</th><th>On-screen text</th><th>Voiceover</th><th className="w-x" /></tr></thead>
                        <tbody>
                            {sk.beats.map(b => (
                                <tr key={b.id}>
                                    <td><input value={b.time} onChange={e => updBeat(b.id, 'time', e.target.value)} /></td>
                                    <td><input value={b.beat} onChange={e => updBeat(b.id, 'beat', e.target.value)} /></td>
                                    <td><textarea rows={2} value={b.picture} onChange={e => updBeat(b.id, 'picture', e.target.value)} /></td>
                                    <td className={wordCount(b.text) > kit.maxWords ? 'over' : ''}><textarea rows={2} value={b.text} onChange={e => updBeat(b.id, 'text', e.target.value)} /></td>
                                    <td><textarea rows={2} value={b.vo} onChange={e => updBeat(b.id, 'vo', e.target.value)} /></td>
                                    <td><button className="btn-del" aria-label="Remove beat" onClick={() => set({ beats: retime(sk.beats.filter(x => x.id !== b.id), sk.lengthS) })} disabled={sk.beats.length === 1}><Trash2 size={14} /></button></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <div className="fs-row-actions">
                    <button className="fs-chip" onClick={() => set({ beats: retime([...sk.beats.slice(0, -1), newBeat('beat'), ...sk.beats.slice(-1)], sk.lengthS) })}><Plus size={13} /> Add beat</button>
                    <button className="fs-chip" onClick={() => set({ beats: retime(sk.beats, sk.lengthS) })}><RefreshCw size={13} /> Re-time to {sk.lengthS}s</button>
                </div>
            </section>

            {/* ─── Shot list ─── */}
            <section className="fs-block">
                <header className="fs-block-head">
                    <h4>Higgsfield shot list</h4>
                    <span className="fs-est">Estimate <strong>{est}</strong> credits · not approved</span>
                </header>
                <p className="fs-muted fs-small">Only for what the camera can't get. Nothing is generated from here: the shot list and estimate go to Trev for approval first. Text, logos and real people are never generated.</p>
                <div className="fs-table-wrap">
                    <table className="fs-table">
                        <thead><tr><th className="w-id">Shot</th><th className="w-purpose">Purpose</th><th className="w-model">Model</th><th className="w-mode">Mode</th><th className="w-secs">Secs</th><th>Prompt</th><th className="w-est">Est.</th><th className="w-x" /></tr></thead>
                        <tbody>
                            {sk.shots.map((s, i) => (
                                <tr key={s.id + i}>
                                    <td className="mono">{s.id}{s.scene ? <small className="fs-scene">scene {s.scene}</small> : null}</td>
                                    <td><select value={s.purpose} onChange={e => updShot(i, 'purpose', e.target.value)}>{PURPOSES.map(p => <option key={p}>{p}</option>)}</select></td>
                                    <td><select value={s.model} onChange={e => updShot(i, 'model', e.target.value)} title={MODELS.find(m => m.id === s.model)?.use}>{MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select></td>
                                    <td><select value={s.mode} onChange={e => updShot(i, 'mode', e.target.value)}>{MODES.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select></td>
                                    <td><input type="number" min={1} max={15} value={s.mode === 'image' ? '' : s.durationS} disabled={s.mode === 'image'} onChange={e => updShot(i, 'durationS', e.target.value)} /></td>
                                    <td>
                                        <textarea rows={3} value={s.prompt} onChange={e => updShot(i, 'prompt', e.target.value)} placeholder="subject, setting, lighting, camera move, mood" />
                                        <div className="fs-prompt-foot">
                                            <label><input type="checkbox" checked={s.photoreal} onChange={e => updShot(i, 'photoreal', e.target.checked)} /> Photoreal</label>
                                            {!/NOT:/i.test(s.prompt || '') && s.prompt && <button className="fs-link" onClick={() => fixPrompt(i)}>Add 9:16 + NOT clause</button>}
                                        </div>
                                    </td>
                                    <td className="mono">{estimateShot(s)}</td>
                                    <td><button className="btn-del" aria-label="Remove shot" onClick={() => set({ shots: renumberShots(sk.shots.filter((_, j) => j !== i)) })}><Trash2 size={14} /></button></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <div className="fs-row-actions">
                    <button className="fs-chip" onClick={() => set({ shots: renumberShots([...sk.shots, newShot(sk.shots.length, { prompt: '' })]) })}><Plus size={13} /> Add shot</button>
                    <span className="fs-muted fs-small" title={NOT_CLAUSE}>Every prompt ends with the factory's NOT clause.</span>
                </div>
            </section>

            {/* ─── Caption + notes ─── */}
            <div className="fs-grid2">
                <label className="fs-field"><span>Caption</span><textarea rows={4} maxLength={2200} value={sk.caption} onChange={e => set({ caption: e.target.value })} placeholder="1-3 short lines and a clear call to action" /></label>
                <div className="fs-col">
                    <label className="fs-field"><span>Credits line</span><input value={sk.creditsLine} maxLength={400} onChange={e => set({ creditsLine: e.target.value })} placeholder="Credits: Photo J. Doe / Unsplash · AI shots: Higgsfield" /></label>
                    <label className="fs-field"><span>Notes for the editor</span><textarea rows={2} maxLength={1200} value={sk.notes} onChange={e => set({ notes: e.target.value })} /></label>
                </div>
            </div>

            {/* ─── Checks + hand-offs ─── */}
            <section className="fs-block fs-checks">
                <header className="fs-block-head"><h4>Factory checks</h4><span className="fs-muted">{passing} of {total} pass</span></header>
                <ul>
                    {list.map(c => (
                        <li key={c.id} className={c.info ? 'info' : c.ok ? 'ok' : 'bad'}>
                            {c.info ? <Info size={14} /> : c.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                            <span>{c.label}</span>{c.detail && <em>{c.detail}</em>}
                        </li>
                    ))}
                </ul>
            </section>

            <div className="sb-actions fs-handoff">
                <button className="btn-secondary" onClick={() => { onToScript?.(toScenes(sk)); }}><FileText size={16} /> Send to Script</button>
                <button className="btn-secondary" onClick={() => { onToShots?.(toShotRows(sk)); }}><List size={16} /> Send to Shot List</button>
                <button className="btn-secondary" onClick={() => download(`${(sk.title || 'skeleton').replace(/[^\w-]+/g, '_').slice(0, 40)}.md`, toMarkdown(sk), 'text/markdown')}><Download size={16} /> Download</button>
                <button className="btn-secondary" onClick={copyFactory}><Copy size={16} /> Copy for the factory</button>
                <button className="btn-secondary" onClick={copyPrompts} disabled={!sk.shots.some(s => s.prompt)}><Copy size={16} /> Copy Higgsfield prompts</button>
                {onUseInEdit && <button className="btn-primary" onClick={() => onUseInEdit({ brief: toEditBrief(sk), kitId: kit.id, lengthS: Math.max(kit.lengthS[0], Math.min(kit.lengthS[1], Number(sk.lengthS) || 20)) })}><Wand2 size={16} /> Edit it with AI</button>}
            </div>
        </div>
    );
}
