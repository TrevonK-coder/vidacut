import React, { useEffect, useState } from 'react';
import { Send, Link2, CheckCircle2, X } from 'lucide-react';
import { uploadCut, submitCut, isHttps, CUT_MAX_BYTES, STUDIO } from '../../lib/studio/studio';
import './StudioJob.css';

/**
 * Hand the finished cut back to the factory job. Up to 50 MB: send the file itself.
 * Any size: paste a SwissTransfer / WeTransfer / Drive link (best for high-quality finals).
 */
export default function SendCut({ job, videoUrl, onClose }) {
  const [blob, setBlob] = useState(null);
  const [link, setLink] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const inEdit = ['claimed', 'needs-tweak'].includes(job.status);

  useEffect(() => {
    let live = true;
    if (videoUrl) fetch(videoUrl).then((r) => r.blob()).then((b) => live && setBlob(b)).catch(() => {});
    return () => { live = false; };
  }, [videoUrl]);

  const mb = blob ? (blob.size / 1048576).toFixed(1) : null;
  const fits = blob && blob.size <= CUT_MAX_BYTES;

  const go = async (kind) => {
    setBusy(kind); setError('');
    try {
      const url = kind === 'file' ? await uploadCut(job, blob) : link.trim();
      if (kind === 'link' && !isHttps(url)) throw new Error('Paste an https link (SwissTransfer, WeTransfer, Drive…).');
      await submitCut(job, url, note);
      setDone(true);
    } catch (e) { setError(e.message || String(e)); }
    finally { setBusy(''); }
  };

  return (
    <div className="sj-send glass-panel" role="dialog" aria-label="Send the cut to Trev">
      {onClose && <button className="sj-x" onClick={onClose} aria-label="Close"><X size={16} /></button>}
      <h3><Send size={18} /> Send this cut to Trev</h3>
      <p className="text-muted text-sm">{job.title} · {job.page}</p>
      {done ? (
        <p className="sj-ok"><CheckCircle2 size={18} /> Sent. The reel shows “Cut sent” in TrendSync. <a href={STUDIO}>Open TrendSync</a></p>
      ) : !inEdit ? (
        <p className="text-muted text-sm">This reel is not in edit for you right now (it is “{job.status}”). Take it in TrendSync first.</p>
      ) : (
        <>
          <label className="sj-field">Note for Trev (optional)<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="What you changed, music used…" /></label>
          {videoUrl && (
            <button className="btn-primary" disabled={!fits || !!busy} onClick={() => go('file')}>
              <Send size={16} /> {busy === 'file' ? 'Sending…' : blob ? (fits ? `Send the file (${mb} MB)` : `Too big to send here (${mb} MB)`) : 'Preparing…'}
            </button>
          )}
          <p className="text-muted text-sm">For high-quality or large finals, download the MP4, send it with SwissTransfer or WeTransfer, and paste the link:</p>
          <div className="sj-linkrow">
            <input type="url" inputMode="url" placeholder="https://www.swisstransfer.com/d/…" value={link} onChange={(e) => setLink(e.target.value)} />
            <button className="btn-secondary" disabled={!link.trim() || !!busy} onClick={() => go('link')}><Link2 size={16} /> {busy === 'link' ? 'Sending…' : 'Send link'}</button>
          </div>
        </>
      )}
      {error && <p className="error-detail" role="alert">{error}</p>}
    </div>
  );
}
