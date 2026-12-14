import React, { useEffect, useState } from 'react';
import { Clapperboard, Sparkles, Scissors, LogIn, RefreshCw, ArrowLeft } from 'lucide-react';
import { currentSession, signIn, signOut, fetchJob, fetchClips, briefFromJob, kitForJob, STUDIO } from '../../lib/studio/studio';
import './StudioJob.css';

/**
 * Opens a factory reel sent from TrendSync. Sign in with the studio account, then the clips and brief
 * load into the editor the person picks: Manual (do it yourself) or AI Assisted (content pipeline).
 * onReady({ mode, files, brief, kitId, job, stills })
 */
export default function StudioJob({ link, onReady, onCancel }) {
  const [stage, setStage] = useState('checking'); // checking | signin | loading | choose | error
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState([0, 0]);
  const [loaded, setLoaded] = useState(null);

  const load = async (session) => {
    setStage('loading'); setError('');
    try {
      const job = await fetchJob(link.id);
      const { files, stills } = await fetchClips(job, session.access_token, (d, n) => setProgress([d, n]));
      if (!files.length) throw new Error('This reel has no video clips yet. Its stills are in the zip in TrendSync.');
      const ready = { job, files, stills, brief: briefFromJob(job), kitId: kitForJob(job) };
      if (link.mode) onReady({ ...ready, mode: link.mode });
      else { setLoaded(ready); setStage('choose'); }
    } catch (e) { setError(e.message || String(e)); setStage('error'); }
  };

  useEffect(() => {
    let live = true;
    currentSession().then((s) => { if (!live) return; if (s) load(s); else setStage('signin'); })
      .catch(() => live && setStage('signin'));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link.id]);

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await load(await signIn(email, password)); }
    catch (err) { setError(err.message || String(err)); }
    finally { setBusy(false); }
  };

  return (
    <div className="start-modal-overlay">
      <div className="start-modal glass-panel sj">
        <div className="start-modal-header">
          <h2 className="gradient-text"><Clapperboard size={22} /> Factory reel</h2>
          {loaded?.job && <p className="text-muted">{loaded.job.title} · {loaded.job.page}</p>}
        </div>

        {stage === 'checking' && <p className="text-muted sj-center"><RefreshCw size={16} className="spin" /> Checking your sign-in…</p>}

        {stage === 'signin' && (
          <form className="sj-form" onSubmit={submit}>
            <p className="text-muted text-sm">Sign in with your studio account (the one you use on TrendSync). You only see reels that are yours.</p>
            <label>Email<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            {error && <p className="error-detail" role="alert">{error}</p>}
            <div className="btn-group">
              <button type="button" className="btn-secondary" onClick={onCancel}><ArrowLeft size={16} /> Just open Vidacut</button>
              <button className="btn-primary" disabled={busy}>{busy ? 'Signing in…' : <><LogIn size={16} /> Sign in</>}</button>
            </div>
            <p className="text-muted text-sm">Forgot it? Reset it on <a href={STUDIO} target="_blank" rel="noopener noreferrer">TrendSync</a>.</p>
          </form>
        )}

        {stage === 'loading' && (
          <p className="text-muted sj-center"><RefreshCw size={16} className="spin" /> Loading clips{progress[1] ? ` ${progress[0]} of ${progress[1]}` : ''}…</p>
        )}

        {stage === 'choose' && loaded && (
          <>
            <p className="text-muted text-sm sj-center">{loaded.files.length} clips and the brief are ready{loaded.stills ? ` (${loaded.stills} stills stay in the TrendSync zip)` : ''}. How do you want to edit?</p>
            <div className="start-modal-cards">
              <button className="start-card start-card-ai" onClick={() => onReady({ ...loaded, mode: 'ai' })}>
                <div className="start-card-icon"><Sparkles size={28} /></div>
                <div><h3>AI pipeline</h3><p>The brief (hook, script, page style) is filled in. Pick a look, plan, then fine-tune.</p></div>
              </button>
              <button className="start-card start-card-manual" onClick={() => onReady({ ...loaded, mode: 'manual' })}>
                <div className="start-card-icon"><Scissors size={28} /></div>
                <div><h3>Do it yourself</h3><p>Every clip on the timeline. Cut, grade and add text by hand.</p></div>
              </button>
            </div>
          </>
        )}

        {stage === 'error' && (
          <div className="sj-form">
            <p className="error-detail" role="alert">{error}</p>
            <div className="btn-group">
              <button className="btn-secondary" onClick={async () => { await signOut(); setStage('signin'); }}>Use another account</button>
              <button className="btn-secondary" onClick={onCancel}>Just open Vidacut</button>
              <a className="btn-primary" href={STUDIO}>Back to TrendSync</a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
