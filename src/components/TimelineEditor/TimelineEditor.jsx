import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  ChevronLeft, Play, Pause, SkipBack, Scissors, Trash2, Undo2, Redo2, ZoomIn, ZoomOut,
  Download, Type, Save, RefreshCw, X, AlertTriangle, CheckCircle2, Cloud, FolderOpen,
} from 'lucide-react';
import * as T from '../../lib/timeline/timeline';
import { historyReducer, initHistory } from '../../lib/timeline/history';
import { saveProject, loadProject, dropProject, slotFor } from '../../lib/timeline/store';
import { cloudSave, cloudLoad, cloudList, cloudUser, cloudSlotFor } from '../../lib/timeline/cloud';
import { inspectClip } from '../../lib/autoedit/media';
import { renderPlan } from '../../lib/autoedit/renderer';
import { getKit, getFormat, QUALITIES } from '../../lib/autoedit/kits';
import Preview from './Preview';
import Timeline from './Timeline';
import Inspector from './Inspector';
import './TimelineEditor.css';

const fmtTime = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const isTyping = el => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);

function audioDuration(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const a = new Audio(); a.preload = 'metadata'; a.src = url;
    const done = d => { URL.revokeObjectURL(url); resolve(isFinite(d) ? d : 0); };
    a.onloadedmetadata = () => done(a.duration);
    a.onerror = () => done(0);
    setTimeout(() => done(a.duration), 8000);
  });
}

/** Reads files into bin items: { id, name, duration, thumb, kind } plus a { [id]: File } map. */
async function readFiles(fileList) {
  const items = [], files = {};
  for (const f of fileList) {
    const kind = f.type?.startsWith('audio/') || /\.(mp3|m4a|wav|aac|ogg)$/i.test(f.name) ? 'audio' : 'video';
    const id = T.newId('m');
    if (kind === 'audio') items.push({ id, name: f.name, duration: await audioDuration(f), thumb: null, kind });
    else {
      const info = await inspectClip(f);
      if (info.unreadable || !(info.duration > 0)) continue;
      items.push({ id, name: f.name, duration: Math.round(info.duration * 1000) / 1000, thumb: info.thumb, kind });
    }
    files[id] = f;
  }
  return { items, files };
}

/**
 * Vidacut's timeline editor. Opens:
 *  - an AI plan (initial.project + initial.files), to fine-tune the AI's cut;
 *  - a set of clips (initialFiles), e.g. a factory reel from TrendSync;
 *  - or the last edit saved on this device.
 * Export renders exactly what the timeline shows, with the same engine as the AI edit.
 */
export default function TimelineEditor({ onBack, initial = null, initialFiles = [], jobId = null, jobTitle = '', onExported }) {
  const [hist, dispatch] = useReducer(historyReducer, null, () => initHistory(initial?.project ? T.withId(initial.project) : T.emptyProject({ name: jobTitle || 'Untitled edit' })));
  const project = hist.present;
  const commit = useCallback((update, merge) => dispatch({ type: 'commit', update, merge }), []);
  const filesRef = useRef(initial?.files || {});
  const [urls, setUrls] = useState({});
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [sel, setSel] = useState(null);
  const [px, setPx] = useState(40);
  const [busy, setBusy] = useState(initialFiles.length ? 'Reading your clips…' : '');
  const [saved, setSaved] = useState(null); // { at } | { error }
  const [cloud, setCloud] = useState({ user: null, at: null, error: null }); // saving to the person's account
  const [library, setLibrary] = useState(null); // { list, error } while "Your saved edits" is open
  const cloudSlotRef = useRef(null); // set when an edit is opened from the account list
  const [resume, setResume] = useState(null);
  const [exp, setExp] = useState(null); // { stage, pct, status, url, error, quality }
  const importRef = useRef(null);
  const importKind = useRef('video');
  const slot = slotFor(jobId);
  const cloudSlot = cloudSlotRef.current || cloudSlotFor(jobId, project);
  const kit = getKit(project.kitId);
  const total = T.totalLen(project);
  const ops = T;

  // Object URLs for the preview, kept in step with the files in the bin.
  const syncUrls = useCallback(() => {
    setUrls(prev => {
      const next = {};
      for (const [id, f] of Object.entries(filesRef.current)) next[id] = prev[id] || URL.createObjectURL(f);
      for (const [id, u] of Object.entries(prev)) if (!next[id]) URL.revokeObjectURL(u);
      return next;
    });
  }, []);
  useEffect(() => { syncUrls(); }, [syncUrls]);
  useEffect(() => () => setUrls(prev => { Object.values(prev).forEach(u => URL.revokeObjectURL(u)); return {}; }), []);

  const addFiles = useCallback(async (list, { replace = false } = {}) => {
    setBusy('Reading your clips…');
    try {
      const { items, files } = await readFiles(list);
      if (!items.length) { setBusy(''); return; }
      if (replace) {
        filesRef.current = { ...filesRef.current, ...files };
        syncUrls();
        dispatch({ type: 'reset', present: T.addMedia(T.emptyProject({ name: jobTitle || 'Untitled edit' }), items) });
        return;
      }
      // Files that belong to an edit opened from another device go back into their place.
      const has = id => !!filesRef.current[id];
      const r = T.relink(projectRef.current, items, files, has);
      const extra = Object.fromEntries(r.rest.map(it => [it.id, files[it.id]]));
      filesRef.current = { ...filesRef.current, ...r.files, ...extra };
      syncUrls();
      commit(p => {
        const linked = r.p === projectRef.current ? p : { ...p, media: p.media.map(m => r.p.media.find(x => x.id === m.id) || m) };
        return r.rest.length ? T.addMedia(linked, r.rest) : linked;
      });
    } finally { setBusy(''); }
  }, [commit, jobTitle, syncUrls]);
  const projectRef = useRef(project);
  useEffect(() => { projectRef.current = project; });

  // First open: clips handed in, or offer the last saved edit.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; started.current = true;
    cloudUser().then(user => setCloud(c => ({ ...c, user }))).catch(() => {});
    if (initial?.project) return;
    const local = loadProject(slot).catch(() => null);
    // A factory reel may have been edited on another device: use whichever copy is newer.
    const remote = jobId ? cloudLoad(`job:${jobId}`).catch(() => null) : Promise.resolve(null);
    Promise.all([local, remote]).then(([rec, cl]) => {
      let pick = rec?.project?.clips?.length ? rec : null;
      if (cl?.project?.clips?.length && (!pick || cl.savedAt > pick.savedAt + 1000)) {
        const sameEdit = pick && pick.project.id && pick.project.id === cl.project.id;
        pick = { project: cl.project, files: sameEdit ? pick.files : {}, savedAt: cl.savedAt, fromAccount: true };
      }
      if (pick) {
        if (initialFiles.length && !jobId) { addFiles(initialFiles, { replace: true }); return; }
        setResume(pick);
      }
      if (initialFiles.length) addFiles(initialFiles, { replace: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Opens a saved edit. Files it lost (opened on another device) are taken from clips already loaded here,
  // such as a factory reel's clips, when the names match; anything else asks to be added again.
  const openSaved = (savedProject, savedFiles = {}) => {
    const loaded = project.media.filter(m => filesRef.current[m.id])
      .map(m => ({ ...m, id: `x-${m.id}`, file: filesRef.current[m.id] }));
    let p = T.withId(savedProject);
    const files = { ...savedFiles };
    if (loaded.length) {
      const r = T.relink(p, loaded, Object.fromEntries(loaded.map(m => [m.id, m.file])), id => !!files[id]);
      p = r.p; Object.assign(files, r.files);
    }
    filesRef.current = files;
    syncUrls();
    dispatch({ type: 'reset', present: p });
    setTime(0); setSel(null);
  };
  const resumeSaved = () => { openSaved(resume.project, resume.files); setResume(null); };

  const openLibrary = () => {
    setLibrary({ list: null });
    cloudList().then(list => setLibrary(l => l && { list })).catch(e => setLibrary(l => l && { list: [], error: e.message }));
  };
  const openFromAccount = async row => {
    setLibrary(null); setBusy('Opening your edit…');
    try {
      const rec = await cloudLoad(row.slot);
      if (rec?.project) { cloudSlotRef.current = row.slot; openSaved(rec.project); }
    } catch (e) { setCloud(c => ({ ...c, error: e.message })); }
    finally { setBusy(''); }
  };

  // Save on this device a moment after each change.
  useEffect(() => {
    if (!project.clips.length || resume) return;
    const t = setTimeout(() => {
      const used = new Set([...project.clips.map(c => c.mediaId), project.music?.mediaId, ...project.media.map(m => m.id)]);
      const files = Object.fromEntries(Object.entries(filesRef.current).filter(([id]) => used.has(id)));
      saveProject(slot, T.serialise(project), files).then(() => setSaved({ at: Date.now() })).catch(e => setSaved({ error: e.message }));
    }, 1200);
    return () => clearTimeout(t);
  }, [project, slot, resume]);

  // Save to the person's account a little later, when signed in (edit data only, no video).
  useEffect(() => {
    if (!cloud.user || !project.clips.length || resume) return;
    const t = setTimeout(() => {
      cloudSave(cloudSlot, T.serialise(project))
        .then(r => r && setCloud(c => ({ ...c, at: r.at, error: null })))
        .catch(e => setCloud(c => ({ ...c, error: e.message })));
    }, 4000);
    return () => clearTimeout(t);
  }, [project, cloudSlot, cloud.user, resume]);

  // Keep the playhead and selection valid as the edit changes.
  useEffect(() => { if (time > total) setTime(total); }, [total, time]);
  useEffect(() => {
    if (sel?.type === 'clip' && !project.clips.some(c => c.id === sel.id)) setSel(null);
    if (sel?.type === 'text' && !project.texts.some(t => t.id === sel.id)) setSel(null);
  }, [project, sel]);

  const seek = t => { setPlaying(false); setTime(Math.max(0, Math.min(total, t))); };
  const addTextHere = () => {
    if (!project.clips.length) return;
    const r = T.addText(project, { start: time });
    commit(r.p);
    setSel({ type: 'text', id: r.id });
  };
  const deleteSelected = () => {
    if (sel?.type === 'clip') commit(p => T.removeClip(p, sel.id));
    else if (sel?.type === 'text') commit(p => T.removeText(p, sel.id));
    else return;
    setSel(null);
  };
  const splitHere = () => {
    const hit = T.locate(project, time);
    commit(p => T.splitAt(p, time));
    if (hit?.clip) setSel({ type: 'clip', id: hit.clip.id });
  };

  // Keyboard shortcuts, like desktop editors.
  const keys = useRef({});
  useEffect(() => { keys.current = { sel, time, total, splitHere, addTextHere, deleteSelected }; });
  useEffect(() => {
    const onKey = e => {
      if (isTyping(e.target) || exp) return;
      const k = e.key, mod = e.metaKey || e.ctrlKey;
      const { time: t } = keys.current;
      if (k === ' ') { e.preventDefault(); setPlaying(v => !v); }
      else if (mod && k.toLowerCase() === 'z') { e.preventDefault(); dispatch({ type: e.shiftKey ? 'redo' : 'undo' }); }
      else if (mod && k.toLowerCase() === 'y') { e.preventDefault(); dispatch({ type: 'redo' }); }
      else if (mod && k.toLowerCase() === 'd') { e.preventDefault(); if (keys.current.sel?.type === 'clip') commit(p => T.duplicateClip(p, keys.current.sel.id)); }
      else if (k === 's' || k === 'S') { if (!mod) { e.preventDefault(); keys.current.splitHere(); } }
      else if (k === 't' || k === 'T') { if (!mod) { e.preventDefault(); keys.current.addTextHere(); } }
      else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); keys.current.deleteSelected(); }
      else if (k === 'ArrowLeft') { e.preventDefault(); seek(t - (e.shiftKey ? 1 : 1 / 30)); }
      else if (k === 'ArrowRight') { e.preventDefault(); seek(t + (e.shiftKey ? 1 : 1 / 30)); }
      else if (k === 'Home') { e.preventDefault(); seek(0); }
      else if (k === 'End') { e.preventDefault(); seek(keys.current.total); }
      else if (k === '+' || k === '=') setPx(v => Math.min(240, v * 1.25));
      else if (k === '-' || k === '_') setPx(v => Math.max(6, v / 1.25));
      else if (k === 'Escape') setSel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exp]);

  // Releasing a drag ends its undo step.
  useEffect(() => {
    const up = () => dispatch({ type: 'endMerge' });
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);

  const openImport = kind => { importKind.current = kind; importRef.current.accept = kind === 'audio' ? 'audio/*' : 'video/*'; importRef.current.click(); };
  const onImportFiles = e => {
    const list = Array.from(e.target.files || []);
    e.target.value = '';
    if (!list.length) return;
    if (importKind.current === 'audio') {
      const f = list.find(x => x.type.startsWith('audio/')) || list[0];
      addFiles([new File([f], f.name, { type: f.type || 'audio/mpeg' })]);
    } else addFiles(list.filter(f => !f.type || f.type.startsWith('video/')));
  };

  // ── Export: the same engine as the AI edit, fed the timeline ──
  const problems = T.problems(project);
  const startExport = async quality => {
    setPlaying(false);
    const used = [...new Set(project.clips.map(c => c.mediaId))];
    const list = used.map(id => filesRef.current[id]);
    if (list.some(f => !f)) { setExp({ stage: 'error', error: 'Some clips have lost their file. Add them again from your device.' }); return; }
    const plan = T.toRenderPlan(project, id => used.indexOf(id));
    const music = project.music ? filesRef.current[project.music.mediaId] : null;
    setExp({ stage: 'render', pct: 0, status: 'Starting…', quality });
    try {
      const url = await renderPlan({
        plan, kit, format: getFormat(project.formatId),
        scale: (QUALITIES.find(q => q.id === quality) || QUALITIES[0]).scale,
        files: list, music: music || null,
        grade: Object.keys(project.look || {}).length ? project.look : null,
        onProgress: pct => setExp(x => x && { ...x, pct }), onStatus: status => setExp(x => x && { ...x, status }),
      });
      setExp({ stage: 'done', url, quality });
      onExported?.(url);
    } catch (e) {
      setExp({ stage: 'error', error: e.message || 'The render failed.' });
    }
  };
  const download = () => {
    const a = Object.assign(document.createElement('a'), { href: exp.url, download: `${(project.name || 'vidacut').replace(/[^\w-]+/g, '_').slice(0, 40)}.mp4` });
    document.body.appendChild(a); a.click(); a.remove();
  };

  const canUndo = hist.past.length > 0, canRedo = hist.future.length > 0;
  const savedText = useMemo(() => {
    if (cloud.user && cloud.at && !cloud.error) return 'Saved to your account';
    if (saved?.error) return 'Not saved on this device';
    return saved?.at ? 'Saved on this device' : '';
  }, [saved, cloud]);
  const savedTitle = cloud.error ? `Couldn't save to your account: ${cloud.error}` : saved?.error || '';
  const missing = T.missingMedia(project, id => !!filesRef.current[id]);

  return (
    <div className="te-root">
      <header className="te-top">
        <button className="te-icon" onClick={onBack} aria-label="Back"><ChevronLeft size={18} /></button>
        <input className="te-name" value={project.name} maxLength={80} aria-label="Project name"
          onChange={e => commit(p => ({ ...p, name: e.target.value }), 'name')} />
        <span className={`te-saved ${saved?.error || cloud.error ? 'bad' : ''}`} title={savedTitle}>
          {savedText && <>{savedText === 'Saved to your account' ? <Cloud size={12} /> : <Save size={12} />} {savedText}</>}
        </span>
        <div className="te-top-actions">
          {cloud.user && <button className="te-icon" onClick={openLibrary} aria-label="Your saved edits" title="Your saved edits"><FolderOpen size={17} /></button>}
          <button className="te-icon" disabled={!canUndo} onClick={() => dispatch({ type: 'undo' })} aria-label="Undo" title="Undo (Ctrl+Z)"><Undo2 size={17} /></button>
          <button className="te-icon" disabled={!canRedo} onClick={() => dispatch({ type: 'redo' })} aria-label="Redo" title="Redo (Ctrl+Shift+Z)"><Redo2 size={17} /></button>
          <button className="te-export" disabled={!!problems.length || !!busy || !!missing.length} title={problems[0] || (missing.length ? 'Add the missing clips first' : 'Export MP4')} onClick={() => setExp({ stage: 'choose' })}>
            <Download size={15} /> Export
          </button>
        </div>
      </header>

      {resume && (
        <div className="te-banner">
          <span>You have an unfinished edit{resume.fromAccount ? ' in your account' : ' here'}: <b>{resume.project.name}</b>, saved {new Date(resume.savedAt).toLocaleString()}.</span>
          <button className="te-btn" onClick={resumeSaved} disabled={!!busy}>Open it</button>
          <button className="te-btn" onClick={() => { dropProject(slot).catch(() => {}); setResume(null); }}>Start fresh</button>
        </div>
      )}

      {!resume && missing.length > 0 && (
        <div className="te-banner">
          <span><AlertTriangle size={14} /> {missing.length} file{missing.length > 1 ? 's' : ''} for this edit {missing.length > 1 ? 'aren\'t' : 'isn\'t'} on this device: {missing.slice(0, 3).map(m => m.name).join(', ')}{missing.length > 3 ? '…' : ''}. Add {missing.length > 1 ? 'them' : 'it'} again and {missing.length > 1 ? 'they' : 'it'} will go back into place.</span>
          <button className="te-btn" onClick={() => openImport(missing.every(m => m.kind === 'audio') ? 'audio' : 'video')}>Add files</button>
        </div>
      )}

      <div className="te-main">
        <div className="te-view">
          <Preview project={project} kit={kit} urls={urls} time={time} setTime={setTime} playing={playing} setPlaying={setPlaying}
            selectedText={sel?.type === 'text' ? sel.id : null} onSelectText={id => setSel(id ? { type: 'text', id } : null)} />
          <div className="te-transport">
            <button className="te-icon" onClick={() => seek(0)} aria-label="Go to start"><SkipBack size={16} /></button>
            <button className="te-play" onClick={() => setPlaying(v => !v)} disabled={!project.clips.length} aria-label={playing ? 'Pause' : 'Play'}>
              {playing ? <Pause size={20} /> : <Play size={20} />}
            </button>
            <span className="te-clock">{fmtTime(time)} / {fmtTime(total)}</span>
            <span className="te-spacer" />
            <button className="te-icon" onClick={splitHere} disabled={!project.clips.length} title="Split at playhead (S)" aria-label="Split"><Scissors size={16} /></button>
            <button className="te-icon" onClick={addTextHere} disabled={!project.clips.length} title="Add text at playhead (T)" aria-label="Add text"><Type size={16} /></button>
            <button className="te-icon" onClick={deleteSelected} disabled={!sel || sel.type === 'music' || sel.type === 'end'} title="Delete (Del)" aria-label="Delete"><Trash2 size={16} /></button>
            <button className="te-icon" onClick={() => setPx(v => Math.max(6, v / 1.25))} aria-label="Zoom out"><ZoomOut size={16} /></button>
            <button className="te-icon" onClick={() => setPx(v => Math.min(240, v * 1.25))} aria-label="Zoom in"><ZoomIn size={16} /></button>
          </div>
        </div>

        <aside className="te-side">
          <Inspector project={project} sel={sel} setSel={setSel} commit={commit} ops={ops} time={time} kit={kit}
            onImport={openImport} onAddText={addTextHere} />
        </aside>
      </div>

      <Timeline project={project} media={project.media} px={px} time={time} onSeek={seek} sel={sel}
        setSel={setSel} commit={commit} ops={ops} />

      {busy && <div className="te-busy"><RefreshCw size={15} className="spin" /> {busy}</div>}
      {!project.clips.length && !busy && !resume && (
        <div className="te-start">
          <p>Add the clips you want to cut. They stay on your device.</p>
          <button className="te-export" onClick={() => openImport('video')}>Add clips</button>
        </div>
      )}

      {exp && (
        <div className="te-modal" role="dialog" aria-modal="true" aria-label="Export">
          <div className="te-sheet">
            <button className="te-icon te-close" onClick={() => { if (exp.stage !== 'render') { if (exp.url && !onExported) URL.revokeObjectURL(exp.url); setExp(null); } }} disabled={exp.stage === 'render'} aria-label="Close"><X size={16} /></button>
            {exp.stage === 'choose' && <>
              <h3>Export {fmtTime(total)} · {project.formatId}</h3>
              <p className="te-muted">Rendered on this device, exactly as the timeline plays. Keep this tab open while it runs.</p>
              <div className="te-actions">
                {QUALITIES.map(q => <button key={q.id} className="te-btn" onClick={() => startExport(q.id)}>{q.label}</button>)}
              </div>
            </>}
            {exp.stage === 'render' && <>
              <h3>Rendering… {exp.pct || 0}%</h3>
              <div className="te-bar"><i style={{ width: `${exp.pct || 0}%` }} /></div>
              <p className="te-muted">{exp.status}</p>
            </>}
            {exp.stage === 'done' && <>
              <h3><CheckCircle2 size={18} /> Your video is ready</h3>
              <video className="te-result" src={exp.url} controls playsInline />
              <div className="te-actions">
                <button className="te-export" onClick={download}><Download size={15} /> Download MP4</button>
                <button className="te-btn" onClick={() => setExp(null)}>Keep editing</button>
              </div>
              {onExported && <p className="te-muted">To send it to the reel's job, close this and use Send cut.</p>}
            </>}
            {exp.stage === 'error' && <>
              <h3><AlertTriangle size={18} /> Export didn't finish</h3>
              <p className="te-muted">{exp.error}</p>
              <p className="te-muted">Fast quality and shorter edits use less memory, which helps on phones.</p>
              <div className="te-actions"><button className="te-btn" onClick={() => setExp({ stage: 'choose' })}>Try again</button></div>
            </>}
          </div>
        </div>
      )}

      {library && (
        <div className="te-modal" role="dialog" aria-modal="true" aria-label="Your saved edits">
          <div className="te-sheet">
            <button className="te-icon te-close" onClick={() => setLibrary(null)} aria-label="Close"><X size={16} /></button>
            <h3>Your saved edits</h3>
            <p className="te-muted">Saved to your Glad To Build account. The video files stay on the device you added them on.</p>
            {!library.list && <p className="te-muted"><RefreshCw size={14} className="spin" /> Loading…</p>}
            {library.error && <p className="te-muted">Couldn't load your edits: {library.error}</p>}
            {library.list && !library.list.length && !library.error && <p className="te-muted">Nothing saved to your account yet.</p>}
            {library.list?.length > 0 && (
              <ul className="te-library">
                {library.list.map(row => (
                  <li key={row.slot}>
                    <button className="te-btn" onClick={() => openFromAccount(row)} disabled={row.slot === cloudSlot}>
                      <b>{row.name}</b>
                      <span className="te-muted">{row.slot.startsWith('job:') ? 'Factory reel · ' : ''}{new Date(row.savedAt).toLocaleString()}{row.slot === cloudSlot ? ' · open now' : ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <input ref={importRef} type="file" multiple hidden onChange={onImportFiles} />
    </div>
  );
}
