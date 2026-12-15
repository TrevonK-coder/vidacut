import React, { useState, useRef, useEffect } from 'react';
import {
    FileText, Film, List, ChevronLeft, Plus, Trash2, Download, Clapperboard,
    Sparkles, Loader, Lock, Upload, X, Mic, MicOff, Image as ImageIcon
} from 'lucide-react';
import { usePlan } from '../../context/PlanContext';
import { geminiRefine, generateStoryboardImage, fileToBase64, parseAIScript } from '../../lib/ai/geminiRefine';
import FactorySkeleton from './FactorySkeleton';
import FactoryFlow from './FactoryFlow';
import { loadSkeleton, saveSkeleton, plainFromScenes, scenesRequest, fromScenesAnswer, toScenes, toShotRows, toEditBrief } from '../../lib/factory/skeleton';
import {
    stepState, planText, emptyTreatment, STEPS,
    hookRequest, hooksFromAnswer, plainHookList, scriptRequest, scriptFromAnswer, plainScript,
    treatmentRequest, treatmentFromAnswer, plainTreatment,
} from '../../lib/factory/flow';
import { askFactory, readRequest, stopRequest, queueStats, loadPending, savePending } from '../../lib/factory/queue';
import { getKit } from '../../lib/autoedit/kits';
import './ScriptBrief.css';

// ─── Shared: AI Refine Button ─ ────────────────────────────────────────────────

function AIRefineBtn({ type, content, onResult, imageBase64, imageType, label = '✨ Refine with AI' }) {
    const { plan } = usePlan();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    if (plan !== 'pro') return (
        <span className="pro-lock-badge"><Lock size={12} /> AI — Pro only</span>
    );

    const handleRefine = async () => {
        if (!content?.trim() && !imageBase64) { setError('Add a prompt or image first.'); return; }
        setError(null); setLoading(true);
        try { onResult(await geminiRefine(null, type, content || '', imageBase64, imageType)); }
        catch (e) { setError(e.message); }
        finally { setLoading(false); }
    };

    return (
        <div className="ai-refine-wrap">
            <button className="btn-ai-refine" onClick={handleRefine} disabled={loading}>
                {loading ? <Loader size={14} className="spin-slow" /> : <Sparkles size={14} />}
                {loading ? 'Generating…' : label}
            </button>
            {error && <p className="ai-error">{error}</p>}
        </div>
    );
}

// ─── Starter hints ─────────────────────────────────────────────────────────────

function StarterHints({ questions }) {
    const [open, setOpen] = useState(false);
    return (
        <div className="starter-hints">
            <button className="starter-toggle" onClick={() => setOpen(v => !v)}>
                💡 {open ? 'Hide' : 'Show'} guiding questions
            </button>
            {open && <ul className="starter-list">{questions.map((q, i) => <li key={i}>{q}</li>)}</ul>}
        </div>
    );
}

// ─── JPEG Storyboard Export ────────────────────────────────────────────────────

async function exportAsJPEG(scenes) {
    const W = 1200, CARD_H = 400, PAD = 32, GAP = 24;
    const totalH = PAD + scenes.length * (CARD_H + GAP) + PAD;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = totalH;
    const ctx = canvas.getContext('2d');

    // Background
    ctx.fillStyle = '#080a0c';
    ctx.fillRect(0, 0, W, totalH);

    // Title
    ctx.fillStyle = '#6366f1';
    ctx.font = 'bold 28px Inter, sans-serif';
    ctx.fillText('VIDACUT — SHOOTING SCRIPT', PAD, 48);
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    ctx.fillRect(PAD, 58, W - PAD * 2, 1);

    let y = 76;

    for (let i = 0; i < scenes.length; i++) {
        const s = scenes[i];
        const imgX = PAD, imgY = y, imgW = 320, imgH = CARD_H - 16;

        // Card background
        ctx.fillStyle = 'rgba(26, 29, 36, 0.9)';
        roundRect(ctx, PAD, y, W - PAD * 2, CARD_H, 14);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.07)';
        ctx.lineWidth = 1;
        roundRect(ctx, PAD, y, W - PAD * 2, CARD_H, 14);
        ctx.stroke();

        // Scene badge
        ctx.fillStyle = '#6366f1';
        roundRect(ctx, PAD + 16, y + 16, 80, 32, 8);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 14px Inter, sans-serif';
        ctx.fillText(`SCENE ${s.scene}`, PAD + 26, y + 37);

        // Sketch image area placeholder (or loaded image)
        ctx.fillStyle = 'rgba(15,17,22,0.8)';
        roundRect(ctx, imgX + 16, imgY + 60, imgW, imgH - 44, 8);
        ctx.fill();
        ctx.strokeStyle = 'rgba(99,102,241,0.25)';
        ctx.lineWidth = 1;
        roundRect(ctx, imgX + 16, imgY + 60, imgW, imgH - 44, 8);
        ctx.stroke();

        // Try to load the sketch image
        if (s.action) {
            try {
                const imgUrl = generateStoryboardImage(s.action);
                const img = await loadImage(imgUrl);
                ctx.drawImage(img, imgX + 16, imgY + 60, imgW, imgH - 44);
            } catch (_) {
                // Draw placeholder label if image fails
                ctx.fillStyle = 'rgba(99,102,241,0.4)';
                ctx.font = '12px Inter, sans-serif';
                ctx.fillText('[ sketch ]', imgX + 16 + imgW / 2 - 24, imgY + 60 + (imgH - 44) / 2);
            }
        }

        // Text area
        const tx = PAD + 16 + imgW + 24;
        const tw = W - PAD * 2 - imgW - 56;

        // V/O label
        ctx.fillStyle = '#22c55e';
        ctx.font = 'bold 11px Inter, sans-serif';
        ctx.fillText('VOICEOVER / NARRATION', tx, y + 36);
        ctx.fillStyle = 'rgba(241,245,249,0.9)';
        ctx.font = '15px Inter, sans-serif';
        wrapText(ctx, s.voiceover || '—', tx, y + 56, tw, 22);

        // Action label
        ctx.fillStyle = '#f43f5e';
        ctx.font = 'bold 11px Inter, sans-serif';
        ctx.fillText('ON-SCREEN ACTION', tx, y + 190);
        ctx.fillStyle = 'rgba(241,245,249,0.9)';
        ctx.font = '15px Inter, sans-serif';
        wrapText(ctx, s.action || '—', tx, y + 210, tw, 22);

        y += CARD_H + GAP;
    }

    // Download
    canvas.toBlob(blob => {
        const url = URL.createObjectURL(blob);
        const a = Object.assign(document.createElement('a'), { href: url, download: 'vidacut_storyboard.jpg' });
        a.click();
        URL.revokeObjectURL(url);
    }, 'image/jpeg', 0.92);
}

function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

function wrapText(ctx, text, x, y, maxW, lineH) {
    const words = text.split(' ');
    let line = '';
    let cy = y;
    for (const word of words) {
        const test = line + word + ' ';
        if (ctx.measureText(test).width > maxW && line) {
            ctx.fillText(line.trim(), x, cy);
            line = word + ' ';
            cy += lineH;
            if (cy > y + lineH * 7) { ctx.fillText('…', x, cy); break; }
        } else { line = test; }
    }
    if (line) ctx.fillText(line.trim(), x, cy);
}

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new window.Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
        setTimeout(() => reject(new Error('timeout')), 8000);
    });
}

// ─── Script Editor ─────────────────────────────────────────────────────────────

const SCRIPT_HINTS = [
    'What is the opening visual? What does the viewer see first?',
    'Who is speaking — narrator, character, voiceover artist?',
    'What emotion should each scene evoke?',
    'What is the call-to-action or final line?',
];

const FIRST_SCENE = [{ id: 1, scene: '1', voiceover: '', action: '' }];
const FIRST_SHOT = [{ id: 1, scene: '1', description: '', angle: 'Wide', duration: '', notes: '', image: null, imageLoading: false }];

function ScriptEditor({ scenes, setScenes, onToFactory }) {
    const { plan, setProjectScript } = usePlan();

    // Generate-from-brief state
    const [brief, setBrief] = useState('');
    const [briefImage, setBriefImage] = useState(null);  // { base64, type, preview }
    const [listening, setListening] = useState(false);
    const recognitionRef = useRef(null);
    const [generating, setGenerating] = useState(false);
    const [genError, setGenError] = useState(null);
    const [toFactoryBusy, setToFactoryBusy] = useState(false);
    const [toFactoryError, setToFactoryError] = useState(null);
    const hasScript = scenes.some(s => s.voiceover?.trim() || s.action?.trim());

    const turnIntoShotList = async () => {
        setToFactoryError(null); setToFactoryBusy(true);
        try { await onToFactory?.(scenes); }
        catch (e) { setToFactoryError(e.message); }
        finally { setToFactoryBusy(false); }
    };

    const addScene = () => setScenes(p => [...p, { id: Date.now(), scene: String(p.length + 1), voiceover: '', action: '' }]);
    const removeScene = id => setScenes(p => p.filter(s => s.id !== id));
    const update = (id, field, val) => setScenes(p => p.map(s => s.id === id ? { ...s, [field]: val } : s));

    const handleBriefImage = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const { base64, type } = await fileToBase64(file);
        setBriefImage({ base64, type, preview: URL.createObjectURL(file) });
    };

    const toggleVoice = () => {
        if (!('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)) {
            alert('Voice input is not supported in this browser. Try Chrome.');
            return;
        }
        if (listening) {
            recognitionRef.current?.stop();
            setListening(false);
            return;
        }
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        const rec = new SR();
        rec.continuous = true;
        rec.interimResults = false;
        rec.onresult = e => {
            const transcript = Array.from(e.results).map(r => r[0].transcript).join(' ');
            setBrief(prev => (prev ? prev + ' ' : '') + transcript);
        };
        rec.onend = () => setListening(false);
        rec.start();
        recognitionRef.current = rec;
        setListening(true);
    };

    const generateFromBrief = async () => {
        if (!brief.trim() && !briefImage) { setGenError('Enter a brief or upload an image.'); return; }
        setGenError(null); setGenerating(true);
        try {
            const raw = await geminiRefine(null, 'script', brief, briefImage?.base64, briefImage?.type);
            const parsed = parseAIScript(raw);
            if (parsed.length) {
                setScenes(parsed);
                const scriptText = parsed.map(s => `Scene ${s.scene}:\nVO: ${s.voiceover}\nAction: ${s.action}`).join('\n\n');
                setProjectScript(scriptText);
            }
            else setGenError('Could not parse AI output — try a clearer brief.');
        } catch (e) { setGenError(e.message); }
        finally { setGenerating(false); }
    };

    const exportText = () => {
        const body = scenes.map(s => `SCENE ${s.scene}\nV/O: ${s.voiceover || '—'}\nACTION: ${s.action || '—'}`).join('\n\n');
        const a = Object.assign(document.createElement('a'), {
            href: URL.createObjectURL(new Blob([body], { type: 'text/plain' })),
            download: 'vidacut_script.txt',
        });
        a.click();
    };

    return (
        <div className="sb-section">
            {/* ─── Generate from Brief panel ─── */}
            <div className={`generate-brief-panel glass-panel ${plan !== 'pro' ? 'locked' : ''}`}>
                <div className="gbp-header">
                    <div>
                        <p className="gbp-title"><Sparkles size={15} /> Generate from Brief</p>
                        <p className="gbp-sub text-muted">Describe your idea — add an image or voice note for richer context.</p>
                    </div>
                    {plan !== 'pro' && <span className="badge-danger"><Lock size={11} /> Pro</span>}
                </div>

                <textarea
                    className="ai-raw-input"
                    placeholder="e.g. A 30-second promo for a new running shoe. Energetic, urban, shot at golden hour…"
                    value={brief}
                    onChange={e => setBrief(e.target.value)}
                    rows={3}
                    disabled={plan !== 'pro'}
                />

                <div className="gbp-inputs">
                    {/* Image upload */}
                    <label className={`gbp-attach-btn ${plan !== 'pro' ? 'disabled' : ''}`}>
                        <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleBriefImage} disabled={plan !== 'pro'} />
                        <ImageIcon size={14} /> {briefImage ? 'Change Image' : 'Attach Image'}
                    </label>
                    {briefImage && (
                        <div className="gbp-img-preview">
                            <img src={briefImage.preview} alt="brief" />
                            <button onClick={() => setBriefImage(null)}><X size={12} /></button>
                        </div>
                    )}

                    {/* Voice input */}
                    <button
                        className={`gbp-attach-btn ${listening ? 'recording' : ''} ${plan !== 'pro' ? 'disabled' : ''}`}
                        onClick={toggleVoice}
                        disabled={plan !== 'pro'}
                    >
                        {listening ? <MicOff size={14} /> : <Mic size={14} />}
                        {listening ? 'Stop' : 'Voice Note'}
                    </button>
                    {listening && <span className="recording-dot" />}
                </div>

                {genError && <p className="ai-error">{genError}</p>}

                {plan === 'pro' ? (
                    <button className="btn-ai-refine" onClick={generateFromBrief} disabled={generating}>
                        {generating ? <Loader size={14} className="spin-slow" /> : <Sparkles size={14} />}
                        {generating ? 'Writing Script…' : '✨ Generate Industry Script'}
                    </button>
                ) : (
                    <p className="text-muted" style={{ fontSize: '0.8rem' }}>Switch to Pro in ⚙️ Settings to enable AI script generation.</p>
                )}
            </div>

            <StarterHints questions={SCRIPT_HINTS} />

            {/* ─── Scene table ─── */}
            <div className="script-table">
                <div className="script-table-header">
                    <span className="col-scene">Scene</span>
                    <span className="col-vo">Voiceover / Narration</span>
                    <span className="col-action">On-Screen Action</span>
                    <span className="col-del" />
                </div>
                {scenes.map(s => (
                    <div key={s.id} className="script-row glass-panel">
                        <span className="col-scene scene-num">{s.scene}</span>
                        <textarea className="script-cell col-vo" placeholder="What the narrator says…" value={s.voiceover} onChange={e => update(s.id, 'voiceover', e.target.value)} rows={3} />
                        <textarea className="script-cell col-action" placeholder="What happens visually…" value={s.action} onChange={e => update(s.id, 'action', e.target.value)} rows={3} />
                        <button className="btn-del" onClick={() => removeScene(s.id)} disabled={scenes.length === 1}><Trash2 size={14} /></button>
                    </div>
                ))}
            </div>

            {onToFactory && (
                <div className="to-factory glass-panel">
                    <div>
                        <p className="gbp-title"><Clapperboard size={15} /> Ready for the factory?</p>
                        <p className="gbp-sub text-muted">One press sends these scenes to the factory, which turns them into its shot list: a hook of 8 words or fewer, a beat for each scene, and Higgsfield prompts with a credit estimate. Nothing is generated and no credits are spent.</p>
                    </div>
                    <button className="btn-primary" onClick={turnIntoShotList} disabled={toFactoryBusy || !hasScript} title={hasScript ? '' : 'Write at least one scene first'}>
                        {toFactoryBusy ? <Loader size={16} className="spin-slow" /> : <Clapperboard size={16} />}
                        {toFactoryBusy ? 'Sending to the factory…' : 'Send to the factory for a shot list'}
                    </button>
                    {toFactoryError && <p className="ai-error">{toFactoryError}</p>}
                </div>
            )}

            <div className="sb-actions">
                <button className="btn-secondary" onClick={addScene}><Plus size={16} /> Add Scene</button>
                <button className="btn-secondary" onClick={exportText}><Download size={16} /> Export TXT</button>
                <button
                    className="btn-primary export-jpg-btn"
                    onClick={() => exportAsJPEG(scenes)}
                    title="Export as JPEG storyboard with AI sketches"
                >
                    <ImageIcon size={16} /> Export Storyboard JPG
                </button>
            </div>
        </div>
    );
}

// ─── Creative Treatment ────────────────────────────────────────────────────────

const TREATMENT_HINTS = [
    'What is the single most important emotion you want the audience to feel?',
    'Name 3 films or ads that share the visual feel you are going for.',
    'Describe your color palette in one sentence.',
    'Who is your audience and what do they care most about?',
];

const TREATMENT_FIELDS = [
    { key: 'vision', label: 'Creative Vision', placeholder: 'What is the big idea?', rows: 4 },
    { key: 'tone', label: 'Tone & Voice', placeholder: 'e.g. Cinematic and aspirational…', rows: 3 },
    { key: 'references', label: 'Visual References', placeholder: 'Films, ads, directors, URLs…', rows: 3 },
    { key: 'palette', label: 'Color Palette & Look', placeholder: 'Desaturated teal tones…', rows: 3 },
    { key: 'music', label: 'Music & Sound', placeholder: 'Genre, tempo, reference track…', rows: 2 },
    { key: 'audience', label: 'Target Audience', placeholder: 'Who is this for?', rows: 2 },
];

function CreativeTreatment({ values, setValues }) {
    const [aiRaw, setAiRaw] = useState('');
    const [aiResult, setAiResult] = useState('');
    const { plan } = usePlan();
    const update = (key, val) => setValues(p => ({ ...p, [key]: val }));

    const exportTreatment = () => {
        const body = aiResult
            ? `AI-REFINED CREATIVE TREATMENT\n\n${aiResult}`
            : TREATMENT_FIELDS.map(f => `${f.label.toUpperCase()}\n${values[f.key] || '—'}`).join('\n\n');
        const a = Object.assign(document.createElement('a'), {
            href: URL.createObjectURL(new Blob([body], { type: 'text/plain' })),
            download: 'vidacut_creative_treatment.txt',
        });
        a.click();
    };

    return (
        <div className="sb-section">
            <StarterHints questions={TREATMENT_HINTS} />
            <div className="treatment-grid">
                {TREATMENT_FIELDS.map(f => (
                    <div key={f.key} className="treatment-field glass-panel">
                        <label className="field-label">{f.label}</label>
                        <textarea className="field-textarea" placeholder={f.placeholder} value={values[f.key]} onChange={e => update(f.key, e.target.value)} rows={f.rows} />
                    </div>
                ))}
            </div>
            {plan === 'pro' && (
                <div className="ai-section glass-panel">
                    <p className="ai-section-label"><Sparkles size={13} /> Drop your rough ideas for AI to elevate:</p>
                    <textarea className="ai-raw-input" placeholder="e.g. dark moody feel, like Fincher. target young professionals…" value={aiRaw} onChange={e => setAiRaw(e.target.value)} rows={3} />
                    <AIRefineBtn type="treatment" content={aiRaw} onResult={setAiResult} />
                    {aiResult && (
                        <>
                            <p className="ai-result-label">✅ AI-Refined — edit freely:</p>
                            <textarea className="ai-result-textarea" value={aiResult} onChange={e => setAiResult(e.target.value)} rows={8} />
                        </>
                    )}
                </div>
            )}
            <div className="sb-actions">
                <button className="btn-primary" onClick={exportTreatment}><Download size={16} /> Export Treatment</button>
            </div>
        </div>
    );
}

// ─── Shot List ─────────────────────────────────────────────────────────────────

const SHOT_HINTS = [
    'For each scene, what is the first shot that establishes the location?',
    'Which shots show emotion vs. action?',
    'Do you need drone or movement shots?',
    'How long should each shot hold?',
];

const ANGLES = ['Wide', 'Medium', 'Close-Up', 'Extreme Close-Up', 'Over-the-Shoulder', 'POV', 'Low Angle', 'High Angle', 'Drone / Aerial'];

function ShotList({ shots, setShots }) {
    const { plan } = usePlan();

    const addShot = () => setShots(p => [...p, { id: Date.now(), scene: '', description: '', angle: 'Wide', duration: '', notes: '', image: null, imageLoading: false }]);
    const removeShot = id => setShots(p => p.filter(s => s.id !== id));
    const update = (id, field, val) => setShots(p => p.map(s => s.id === id ? { ...s, [field]: val } : s));

    const handleImageUpload = (id, e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        update(id, 'image', URL.createObjectURL(file));
    };

    const handleGenerateImage = (id, description) => {
        if (!description.trim()) return;
        update(id, 'imageLoading', true);
        update(id, 'image', generateStoryboardImage(description));
    };

    const exportShots = () => {
        const header = 'Scene\tShot Description\tAngle\tDuration (s)\tNotes\n';
        const rows = shots.map(s => `${s.scene}\t${s.description}\t${s.angle}\t${s.duration}\t${s.notes}`).join('\n');
        const a = Object.assign(document.createElement('a'), {
            href: URL.createObjectURL(new Blob([header + rows], { type: 'text/tab-separated-values' })),
            download: 'vidacut_shot_list.tsv',
        });
        a.click();
    };

    return (
        <div className="sb-section">
            <StarterHints questions={SHOT_HINTS} />
            <div className="shot-list-rows">
                {shots.map(s => (
                    <div key={s.id} className="shot-card glass-panel">
                        <div className="shot-card-meta">
                            <div className="shot-meta-field">
                                <label className="shot-meta-label">Scene</label>
                                <input className="shot-cell" placeholder="1A" value={s.scene} onChange={e => update(s.id, 'scene', e.target.value)} />
                            </div>
                            <div className="shot-meta-field" style={{ flex: 3 }}>
                                <label className="shot-meta-label">Shot Description</label>
                                <input className="shot-cell" placeholder="Hero walks through fog…" value={s.description} onChange={e => update(s.id, 'description', e.target.value)} />
                            </div>
                            <div className="shot-meta-field">
                                <label className="shot-meta-label">Angle</label>
                                <select className="shot-cell shot-select" value={s.angle} onChange={e => update(s.id, 'angle', e.target.value)}>
                                    {ANGLES.map(a => <option key={a} value={a}>{a}</option>)}
                                </select>
                            </div>
                            <div className="shot-meta-field">
                                <label className="shot-meta-label">Duration (s)</label>
                                <input className="shot-cell" type="number" placeholder="5" value={s.duration} onChange={e => update(s.id, 'duration', e.target.value)} />
                            </div>
                            <div className="shot-meta-field" style={{ flex: 2 }}>
                                <label className="shot-meta-label">Notes</label>
                                <input className="shot-cell" placeholder="Handheld, golden hour…" value={s.notes} onChange={e => update(s.id, 'notes', e.target.value)} />
                            </div>
                            <button className="btn-del" onClick={() => removeShot(s.id)} disabled={shots.length === 1} style={{ alignSelf: 'flex-end', marginBottom: '2px' }}><Trash2 size={14} /></button>
                        </div>
                        <div className="shot-image-row">
                            {s.image ? (
                                <div className="shot-img-wrap">
                                    <img src={s.image} alt="Shot" className="shot-img" onLoad={() => update(s.id, 'imageLoading', false)} onError={() => update(s.id, 'imageLoading', false)} />
                                    {s.imageLoading && <div className="shot-img-loading"><Loader size={20} className="spin-slow" /></div>}
                                    <button className="shot-img-remove" onClick={() => update(s.id, 'image', null)}><X size={13} /> Remove</button>
                                </div>
                            ) : (
                                <div className="shot-image-actions">
                                    <label className="shot-img-btn">
                                        <input type="file" accept="image/*" style={{ display: 'none' }} onChange={e => handleImageUpload(s.id, e)} />
                                        <Upload size={13} /> Upload Reference
                                    </label>
                                    {plan === 'pro' ? (
                                        <button className="shot-img-btn pro" onClick={() => handleGenerateImage(s.id, s.description)} disabled={!s.description.trim()}>
                                            <Sparkles size={13} /> Generate AI Sketch
                                        </button>
                                    ) : (
                                        <span className="pro-lock-badge"><Lock size={11} /> AI Sketch — Pro</span>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                ))}
            </div>
            <div className="sb-actions">
                <button className="btn-secondary" onClick={addShot}><Plus size={16} /> Add Shot</button>
                <button className="btn-primary" onClick={exportShots}><Download size={16} /> Export Shot List</button>
            </div>
        </div>
    );
}

// ─── Main ──────────────────────────────────────────────────────────────────────

const TABS = [
    { id: 'factory', label: 'Factory skeleton', icon: Clapperboard },
    { id: 'script', label: 'Script', icon: FileText },
    { id: 'treatment', label: 'Treatment', icon: Film },
    { id: 'shotlist', label: 'Shot List', icon: List },
];

export default function ScriptBrief({ onBack, onUseInEdit }) {
    const [activeTab, setActiveTab] = useState('factory');
    const { plan, setProjectScript } = usePlan();
    // Kept here so switching tabs never loses work, and the factory path can fill every tab.
    const [scenes, setScenes] = useState(FIRST_SCENE);
    const [shots, setShots] = useState(FIRST_SHOT);
    const [sk, setSk] = useState(() => loadSkeleton());
    const [brief, setBrief] = useState(() => {
        // A brief handed over from the GTB intranet or another site: ?brief=… opens here, filled in.
        const q = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('brief') : null;
        return q ? q.slice(0, 1500) : '';
    });
    const [treatment, setTreatment] = useState(emptyTreatment);
    const [shotsReady, setShotsReady] = useState(false);
    const [hooks, setHooks] = useState([]);
    const [busy, setBusy] = useState(null);
    const [flowNote, setFlowNote] = useState(null);
    // The one step waiting on the factory: { id, step, createdAt }, kept on the device across visits.
    const [pending, setPendingState] = useState(() => loadPending());
    const [queue, setQueue] = useState(null);       // { ahead, typicalMinutes, recentAnswers } for the wait estimate
    const [offerPlain, setOfferPlain] = useState(null); // a step the factory couldn't take, to do the plain way
    const setPending = p => { savePending(p); setPendingState(p); };

    useEffect(() => { saveSkeleton(sk); }, [sk]);

    // The answer lands on whatever is on the page when it arrives, so keep the latest plan at hand.
    const live = useRef({});
    live.current = { brief, sk, scenes, treatment };

    const fillScript = (rows) => {
        setScenes(rows);
        setProjectScript(rows.map(s => `Scene ${s.scene}:\nVO: ${s.voiceover}\nAction: ${s.action}`).join('\n\n'));
    };
    const sendScenes = (rows) => { if (!rows.length) return; fillScript(rows); setActiveTab('script'); };
    const sendShots = (rows) => { if (rows.length) { setShots(rows); setActiveTab('shotlist'); } };

    const state = stepState({ brief, sk, scenes, treatment, shotsReady });
    const say = (text, tone = 'ok') => setFlowNote({ text, tone });
    const label = id => STEPS.find(s => s.id === id)?.label.toLowerCase() || id;

    const openEdit = () => {
        const kit = getKit(sk.kitId);
        onUseInEdit?.({ brief: toEditBrief(sk), kitId: kit.id, lengthS: Math.max(kit.lengthS[0], Math.min(kit.lengthS[1], Number(sk.lengthS) || 20)) });
    };

    // Fills a step, from the factory's answer (raw) or, with no answer, the plain way from what's already written.
    const fill = (id, raw) => {
        const { brief: b, sk: k, scenes: sc } = live.current;
        const ctx = planText(b, k, sc);
        const fromFactory = raw != null;
        if (id === 'hook') {
            const list = fromFactory ? hooksFromAnswer(raw, ctx, k) : plainHookList(ctx, k);
            setHooks(list);
            setSk(p => ({ ...p, hook: list[0], beats: p.beats.map((x, i) => (i === 0 ? { ...x, text: list[0] } : x)) }));
            setActiveTab('factory');
            say(fromFactory ? `The factory wrote ${list.length} hooks. The first is in; tap another to use it instead.` : 'Hooks made from your brief. Tap one to use it.');
        } else if (id === 'script') {
            const next = fromFactory ? scriptFromAnswer(raw, b || ctx, k) : plainScript(b || ctx, k);
            setSk(next);
            fillScript(toScenes(next));
            setShotsReady(false);
            setActiveTab('script');
            say(fromFactory ? `The factory wrote ${next.beats.length} scenes around your hook. Edit them, then make the shot list.` : 'Scenes made from your brief. Edit them, then make the shot list.');
        } else if (id === 'shots') {
            const next = fromFactory ? fromScenesAnswer(raw, sc, k) : plainFromScenes(sc, k);
            setSk(next);
            setShots(toShotRows(next));
            setShotsReady(true);
            setActiveTab('factory');
            const n = next.shots.length;
            say(`${fromFactory ? 'The factory turned your scenes into' : 'Your scenes are now'} the shot list, with ${n} Higgsfield prompt${n === 1 ? '' : 's'} and an estimate. The Shot List tab has them too.`);
        } else if (id === 'treatment') {
            setTreatment(fromFactory ? treatmentFromAnswer(raw, k) : plainTreatment(k));
            setActiveTab('treatment');
            say(fromFactory ? 'The factory wrote the treatment. Change anything, then open the AI edit.' : 'Treatment made from your plan. Change anything, then open the AI edit.');
        }
    };

    const requestFor = (id) => {
        const { brief: b, sk: k, scenes: sc } = live.current;
        const ctx = planText(b, k, sc);
        if (id === 'hook') return hookRequest(ctx, k);
        if (id === 'script') return scriptRequest(b || ctx, k);
        if (id === 'shots') return scenesRequest(sc, k);
        return treatmentRequest(ctx, k);
    };

    // One step of the factory path: sent to the factory (Claude or Avoni), which fills it when it answers.
    const runStep = async (id) => {
        setFlowNote(null); setOfferPlain(null);
        if (id === 'brief') { setActiveTab('factory'); say('Write a line or two in the brief below, or start from a factory trend or job.'); return; }
        if (id === 'edit') {
            if (!onUseInEdit) return;
            if (!state.done.script && !state.done.hook) { say('Make at least a hook or a script first.', 'warn'); return; }
            openEdit(); return;
        }
        if (pending) { say(`The factory is still writing the ${label(pending.step)}. Wait for it, or stop waiting first.`, 'warn'); return; }
        setBusy(id);
        try {
            const { sk: k, brief: b, scenes: sc } = live.current;
            const kit = getKit(k.kitId);
            const req = requestFor(id);
            const plan = {
                brief: b, title: k.title, page: k.page, hook: k.hook, trendId: k.trendId || null, jobId: k.jobId || null,
                kit: { id: kit.id, name: kit.name, maxWords: kit.maxWords, lengthS: kit.lengthS }, formatVariant: k.formatVariant, lengthS: k.lengthS,
                scenes: sc.filter(x => x.voiceover?.trim() || x.action?.trim()).map(x => ({ voiceover: x.voiceover, action: x.action })),
            };
            const row = await askFactory(id, req, plan);
            setPending({ id: row.id, step: id, createdAt: row.created_at });
            setQueue(await queueStats(row.created_at));
            say(`Sent to the factory. Trev's Claude or Avoni will write the ${label(id)}; it fills in here when it's ready.`);
        } catch (e) {
            if (e.code) setOfferPlain(id);
            say(`${e.message}${e.code ? ` You can make the ${label(id)} from what's already written instead.` : ''}`, 'warn');
        } finally { setBusy(null); }
    };

    const runPlain = (id) => {
        setOfferPlain(null);
        try { fill(id, null); } catch (e) { say(e.message, 'warn'); }
    };

    const stopWaiting = async ({ andPlain = false } = {}) => {
        const p = pending;
        setPending(null); setQueue(null);
        if (p) { try { await stopRequest(p.id); } catch { /* the row stays; the factory may still answer */ } }
        if (andPlain && p) runPlain(p.step);
        else say('Stopped waiting for the factory.');
    };

    // While a step waits, look for the answer every 15 seconds (and refresh the wait estimate). A hidden tab doesn't
    // ask; it looks again as soon as it's shown.
    useEffect(() => {
        if (!pending) return undefined;
        let stopped = false;
        let signinShown = false;
        const check = async () => {
            if (stopped || document.hidden) return;
            let row;
            try {
                row = await readRequest(pending.id);
            } catch (e) {
                // Signed out: the request is safe in the queue, but its answer can't be read until they sign in again.
                if (!stopped && e?.code === 'signin' && !signinShown) { signinShown = true; say("Sign in to Glad To Build again to see the factory's answer. Your request is still in the queue.", 'warn'); }
                return; // offline for a moment: try again next time
            }
            if (stopped) return;
            if (signinShown) { signinShown = false; setFlowNote(null); }
            if (!row) { setPending(null); setQueue(null); say('That request is gone from the factory queue.', 'warn'); return; }
            if (row.status === 'answered') {
                setPending(null); setQueue(null);
                try { fill(row.step, row.answer || {}); }
                catch (e) { setOfferPlain(row.step); say(`The factory answered, but the ${label(row.step)} couldn't be filled in (${e.message}). You can make it from what's already written instead.`, 'warn'); }
                return;
            }
            if (row.status === 'failed' || row.status === 'cancelled') {
                setPending(null); setQueue(null); setOfferPlain(row.step);
                say(`The factory couldn't write the ${label(row.step)}${row.note ? `: ${String(row.note).trim().replace(/[.!?]?$/, '.')}` : '.'} You can make it from what's already written instead.`, 'warn');
                return;
            }
            const stats = await queueStats(pending.createdAt);
            if (!stopped) setQueue(stats);
        };
        check();
        const t = setInterval(check, 15000);
        const onShow = () => { if (!document.hidden) check(); };
        document.addEventListener('visibilitychange', onShow);
        return () => { stopped = true; clearInterval(t); document.removeEventListener('visibilitychange', onShow); };
    }, [pending?.id]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <div className="sb-container">
            <div className="sb-topbar">
                <button className="btn-back" onClick={onBack}><ChevronLeft size={18} /> Pre-Production</button>
                <span className={`plan-badge ${plan}`}>{plan === 'pro' ? '✨ Pro' : 'Free'}</span>
            </div>
            <div className="sb-head">
                <h2>Script <span className="gradient-text">&</span> Brief</h2>
                <p className="text-muted">Follow the factory path, or work in any tab yourself. Every tab shares the same plan.</p>
            </div>
            <FactoryFlow
                state={state} busy={busy} note={flowNote} hooks={hooks} hook={sk.hook}
                pending={pending} queue={queue} offerPlain={offerPlain}
                onRun={runStep} onPlain={runPlain} onStopWaiting={stopWaiting} onOpen={setActiveTab}
                onPickHook={h => setSk(p => ({ ...p, hook: h, beats: p.beats.map((b, i) => (i === 0 ? { ...b, text: h } : b)) }))}
            />
            <div className="sb-tabs">
                {TABS.map(t => {
                    const Icon = t.icon;
                    return (
                        <button key={t.id} className={`sb-tab ${activeTab === t.id ? 'active' : ''}`} onClick={() => setActiveTab(t.id)}>
                            <Icon size={15} />{t.label}
                        </button>
                    );
                })}
            </div>
            <div className="sb-panel glass-panel">
                {activeTab === 'factory' && <FactorySkeleton sk={sk} setSk={setSk} brief={brief} setBrief={setBrief} onShotsEdited={() => setShotsReady(true)} onToScript={sendScenes} onToShots={sendShots} onUseInEdit={onUseInEdit} />}
                {activeTab === 'script' && <ScriptEditor scenes={scenes} setScenes={setScenes} onToFactory={() => runStep('shots')} />}
                {activeTab === 'treatment' && <CreativeTreatment values={treatment} setValues={setTreatment} />}
                {activeTab === 'shotlist' && <ShotList shots={shots} setShots={setShots} />}
            </div>
        </div>
    );
}
