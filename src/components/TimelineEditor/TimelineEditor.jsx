import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  ChevronLeft, Play, Pause, SkipBack, Scissors, Trash2, Undo2, Redo2, ZoomIn, ZoomOut, Maximize2,
  Download, Type, Save, RefreshCw, X, AlertTriangle, CheckCircle2, Cloud, FolderOpen, Search, Magnet,
  Mic, Square, Activity, Bookmark, Sparkles, Gauge, SlidersHorizontal, Code2, AudioLines,
} from 'lucide-react';
import * as W from '../../lib/timeline/words';
import { transcribe } from '../../lib/speech/transcribe';
import * as T from '../../lib/timeline/timeline';
import * as A from '../../lib/timeline/actions';
import { retention, storyLanes, beatTimes, zoomAt, mergeLook, ZOOMS, TRANSITION_INFO } from '../../lib/timeline/pro';
import { toOTIO, toEDL, toJSON, fromJSON, download as downloadText } from '../../lib/timeline/interop';
import { filmstrip, stillStrip, soundOf } from '../../lib/timeline/analyse';
import { Assistant, savedKey, storeKey } from '../../lib/assistant/claude';
import { historyReducer, initHistory } from '../../lib/timeline/history';
import { saveProject, loadProject, dropProject, slotFor } from '../../lib/timeline/store';
import { cloudSave, cloudLoad, cloudList, cloudUser, cloudSlotFor } from '../../lib/timeline/cloud';
import { inspectClip } from '../../lib/autoedit/media';
import { renderPlan } from '../../lib/autoedit/renderer';
import { getKit, getFormat, QUALITIES, KITS, FORMATS } from '../../lib/autoedit/kits';
import { PRESETS, DEFAULT_SETTINGS, toCSSFilter } from '../../lib/editing/effectsProcessor';
import Preview from './Preview';
import Timeline from './Timeline';
import Inspector from './Inspector';
import CommandBar from './CommandBar';
import Scopes from './Scopes';
import { LensPanel, ClaudePanel, CodePanel } from './Panels';
import WordsPanel from './Words';
import * as AC from '../../lib/timeline/autocut';
import './TimelineEditor.css';

const fmtTime = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const isTyping = el => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
const kindOfFile = f => (f.type?.startsWith('audio/') || /\.(mp3|m4a|wav|aac|ogg|opus|weba)$/i.test(f.name) ? 'audio'
  : f.type?.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|avif)$/i.test(f.name) ? 'image' : 'video');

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
async function readFiles(fileList, { durations = {} } = {}) {
  const items = [], files = {};
  for (const f of fileList) {
    const kind = kindOfFile(f);
    const id = T.newId('m');
    if (kind === 'audio') items.push({ id, name: f.name, duration: durations[f.name] || await audioDuration(f), thumb: null, kind });
    else if (kind === 'image') {
      const s = await stillStrip(f);
      if (!s.length) continue;
      items.push({ id, name: f.name, duration: 0, thumb: s[0].src, kind });
    } else {
      const info = await inspectClip(f);
      if (info.unreadable || !(info.duration > 0)) continue;
      items.push({ id, name: f.name, duration: Math.round(info.duration * 1000) / 1000, thumb: info.thumb, kind });
    }
    files[id] = f;
  }
  return { items, files };
}

/** The picture at timeline time `at`, as base64 JPEG (for Claude). Reads the file directly; the preview isn't touched. */
async function grabFrame(p, at, urls, fmt) {
  const hit = T.locate(p, at);
  if (!hit || hit.endCard) return null;
  const ov = [...(p.overlays || [])].reverse().find(o => o.mode !== 'pip' && at >= o.start && at < o.start + T.itemLen(o));
  const src = ov ? { mediaId: ov.mediaId, t: ov.in + (at - ov.start), zoom: null } : { mediaId: hit.clip.mediaId, t: hit.source, zoom: zoomAt(hit.clip.zoom, hit.offset, T.clipLen(hit.clip), hit.clip.trans) };
  const url = urls[src.mediaId];
  const m = p.media.find(x => x.id === src.mediaId);
  if (!url || !m) return null;
  const el = await new Promise(resolve => {
    if (m.kind === 'image') { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => resolve(null); i.src = url; return; }
    const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = url;
    const t = setTimeout(() => resolve(null), 8000);
    v.onloadedmetadata = () => { v.currentTime = Math.min(src.t, Math.max(0, v.duration - 0.05)); };
    v.onseeked = () => { clearTimeout(t); resolve(v); };
    v.onerror = () => { clearTimeout(t); resolve(null); };
  });
  if (!el) return null;
  const scale = 640 / Math.max(fmt.w, fmt.h), W = Math.round(fmt.w * scale), H = Math.round(fmt.h * scale);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const iw = el.videoWidth || el.naturalWidth, ih = el.videoHeight || el.naturalHeight;
  const cover = Math.max(W / iw, H / ih), z = src.zoom || { s: 1, x: 0, y: 0 };
  const dw = iw * cover, dh = ih * cover;
  // Same framing as the renderer: cover-crop to the frame, then the zoom's crop.
  g.drawImage(el, (W - dw) / 2 - z.x * W * z.s, (H - dh) / 2 - z.y * H * z.s, dw * z.s, dh * z.s);
  try { return c.toDataURL('image/jpeg', 0.8).split(',')[1]; } catch { return null; }
}

/**
 * Vidacut's timeline editor. Opens:
 *  - an AI plan (initial.project + initial.files), to fine-tune the AI's cut;
 *  - a set of clips (initialFiles), e.g. a factory reel from TrendSync;
 *  - or the last edit saved on this device.
 * Export renders exactly what the timeline shows, with the same engine as the AI edit.
 * Every edit is a named action (lib/timeline/actions.js) shared by the keyboard, the command bar, Claude,
 * JSON edit scripts and window.vidacut.
 */
export default function TimelineEditor({ onBack, initial = null, initialFiles = [], jobId = null, jobTitle = '', onExported }) {
  const [hist, dispatch] = useReducer(historyReducer, null, () => initHistory(initial?.project ? T.withId(initial.project) : T.emptyProject({ name: jobTitle || 'Untitled edit' })));
  const project = hist.present;
  const commit = useCallback((update, merge) => dispatch({ type: 'commit', update, merge }), []);
  const filesRef = useRef(initial?.files || {});
  const [urls, setUrls] = useState({});
  const [assets, setAssets] = useState({}); // mediaId → { strip, sound } (filmstrip, waveform, beats)
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);       // J/K/L shuttle speed
  const [sel, setSel] = useState(null);
  const [px, setPx] = useState(40);
  const [snapOn, setSnapOn] = useState(true);
  const [range, setRange] = useState(null);  // [in, out] from I / O
  const [tab, setTab] = useState('edit');    // side panel: edit | lens | claude | code
  const [palette, setPalette] = useState(false);
  const [scopes, setScopes] = useState(false);
  const [toast, setToast] = useState(null);
  const [rec, setRec] = useState(null);      // voice-over recording: { start, t0 }
  const [busy, setBusy] = useState(initialFiles.length ? 'Reading your clips…' : '');
  const [saved, setSaved] = useState(null); // { at } | { error }
  const [cloud, setCloud] = useState({ user: null, at: null, error: null }); // saving to the person's account
  const [library, setLibrary] = useState(null); // { list, error } while "Your saved edits" is open
  const cloudSlotRef = useRef(null); // set when an edit is opened from the account list
  const [resume, setResume] = useState(null);
  const [exp, setExp] = useState(null); // { stage, pct, status, url, error, quality }
  const importRef = useRef(null);
  const importKind = useRef('video');
  const tlScroll = useRef(null);
  const elsRef = useRef(null);
  const slot = slotFor(jobId);
  const cloudSlot = cloudSlotRef.current || cloudSlotFor(jobId, project);
  const kit = getKit(project.kitId);
  const total = T.totalLen(project);
  const projectRef = useRef(project);
  useEffect(() => { projectRef.current = project; });

  const say = useCallback((text, bad = false) => { setToast({ text, bad, at: Date.now() }); }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.bad ? 5000 : 2200); return () => clearTimeout(t); }, [toast]);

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

  // Look inside each file once: filmstrip frames, waveform, and the music's beats.
  const analysing = useRef(new Set());
  useEffect(() => {
    for (const m of project.media) {
      const f = filesRef.current[m.id];
      if (!f || analysing.current.has(m.id)) continue;
      analysing.current.add(m.id);
      (async () => {
        const strip = m.kind === 'video' ? await filmstrip(f, m.duration) : m.kind === 'image' ? await stillStrip(f) : null;
        if (strip) setAssets(a => ({ ...a, [m.id]: { ...a[m.id], strip } }));
        const sound = m.kind === 'image' ? null : await soundOf(f, { beats: m.kind === 'audio' });
        if (sound) setAssets(a => ({ ...a, [m.id]: { ...a[m.id], sound } }));
      })().catch(() => {});
    }
  }, [project.media, urls]);

  const musicSound = project.music ? assets[project.music.mediaId]?.sound : null;
  const musicDur = project.music ? project.media.find(m => m.id === project.music.mediaId)?.duration || musicSound?.duration || 0 : 0;
  const beats = useMemo(() => (musicSound?.beats?.length ? beatTimes(musicSound.beats, musicDur, total) : []), [musicSound, musicDur, total]);
  const lens = useMemo(() => retention(project, kit, { beats, hasVoice: (project.audios || []).length > 0 }), [project, kit, beats]);
  const lanes = useMemo(() => storyLanes(project, kit), [project, kit]);
  // Waveform peaks by media id: how loud each moment is (punch-ins and Shorts use it to find stressed lines).
  const sound = useMemo(() => Object.fromEntries(Object.entries(assets).filter(([, a]) => a?.sound?.peaks).map(([id, a]) => [id, a.sound])), [assets]);

  // ── One way to edit: named actions ──
  const ctx = () => ({ time, sel, kit, beats, range, sound });
  const act = useCallback((name, args = {}) => {
    try {
      const r = A.run(projectRef.current, name, args, ctx());
      if (r.p !== projectRef.current) commit(r.p);
      if (r.select) setSel(r.select);
      if (r.note) say(r.note);
      return r;
    } catch (e) { say(e.message, true); return null; }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [time, sel, kit, beats, range, sound, commit, say]);
  const runScript = steps => {
    const r = A.runScript(projectRef.current, steps, ctx());
    commit(r.p);
    if (r.select) setSel(r.select);
    return r.notes;
  };

  const addFiles = useCallback(async (list, { replace = false, as = null, at = null, durations } = {}) => {
    setBusy('Reading your files…');
    try {
      const { items, files } = await readFiles(list, { durations });
      if (!items.length) { setBusy(''); say('Those files couldn\'t be read here.', true); return []; }
      if (replace) {
        filesRef.current = { ...filesRef.current, ...files };
        syncUrls();
        dispatch({ type: 'reset', present: T.addMedia(T.emptyProject({ name: jobTitle || 'Untitled edit' }), items) });
        return items;
      }
      // Files that belong to an edit opened from another device go back into their place.
      const has = id => !!filesRef.current[id];
      const r = T.relink(projectRef.current, items, files, has);
      const extra = Object.fromEntries(r.rest.map(it => [it.id, files[it.id]]));
      filesRef.current = { ...filesRef.current, ...r.files, ...extra };
      syncUrls();
      const placeAt = at ?? time;
      commit(p => {
        let q = r.p === projectRef.current ? p : { ...p, media: p.media.map(m => r.p.media.find(x => x.id === m.id) || m) };
        if (!r.rest.length) return q;
        if (!as) return T.addMedia(q, r.rest);
        // Placed somewhere other than the end of the main track: into the bin, then onto that track.
        q = { ...q, media: [...q.media, ...r.rest] };
        let t = placeAt;
        for (const it of r.rest) {
          if (as === 'broll' && it.kind !== 'audio') { const o = T.addOverlay(q, it.id, t, { dur: Math.min(3, it.kind === 'image' ? 3 : it.duration) }); q = o.p; t += T.itemLen(o.p.overlays.at(-1)); }
          else if ((as === 'sound' || as === 'voice') && it.kind === 'audio') { const o = T.addAudio(q, it.id, t, { kind: as === 'voice' ? 'voice' : 'voice' }); q = o.p; }
          else if (as === 'music' && it.kind === 'audio') q = { ...q, music: { volume: 0.8, fadeOut: 1.2, duck: true, ...(q.music || {}), mediaId: it.id } };
          else if (as === 'clips' && it.kind !== 'audio') q = T.insertFromBin(q, it.id);
        }
        return q;
      });
      return r.rest;
    } finally { setBusy(''); }
  }, [commit, jobTitle, syncUrls, time, say]);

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
      const files = Object.fromEntries(Object.entries(filesRef.current).filter(([id]) => project.media.some(m => m.id === id)));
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
    const gone = (type, list) => sel?.type === type && !(list || []).some(x => x.id === sel.id);
    if (gone('clip', project.clips) || gone('text', project.texts) || gone('overlay', project.overlays) || gone('audio', project.audios) || gone('marker', project.markers)) setSel(null);
  }, [project, sel]);

  const seek = t => { setPlaying(false); setRate(1); setTime(Math.max(0, Math.min(total, t))); };
  const jumpEdit = dir => {
    const pts = T.editPoints(project);
    const t = dir > 0 ? pts.find(x => x > time + 1e-3) : [...pts].reverse().find(x => x < time - 1e-3);
    if (t != null) seek(t);
  };
  const fitZoom = () => { const w = tlScroll.current?.clientWidth || 800; setPx(Math.max(4, Math.min(240, (w - 60) / Math.max(total, 1)))); };

  // ── Voice-over: record while the edit plays ──
  const recRef = useRef(null);
  const startRec = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { say('This browser can\'t record sound.', true); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mr = new MediaRecorder(stream);
      const chunks = [];
      mr.ondataavailable = e => e.data.size && chunks.push(e.data);
      const start = time, t0 = performance.now();
      mr.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        const secs = (performance.now() - t0) / 1000;
        const type = mr.mimeType || 'audio/webm';
        const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
        const name = `voice-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${ext}`;
        const file = new File(chunks, name, { type });
        if (secs < 0.3) return;
        await addFiles([file], { as: 'voice', at: start, durations: { [name]: Math.round(secs * 1000) / 1000 } });
        say(`Voice-over added at ${start.toFixed(1)}s`);
      };
      recRef.current = mr;
      mr.start();
      setRec({ start, t0 });
      setPlaying(true);
    } catch { say('Microphone not available. Allow it in the browser to record a voice-over.', true); }
  };
  const stopRec = () => { recRef.current?.state === 'recording' && recRef.current.stop(); recRef.current = null; setRec(null); setPlaying(false); };
  useEffect(() => { if (rec && !playing) stopRec(); }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Claude ──
  const [claudeKey, setClaudeKey] = useState(() => savedKey());
  const [chat, setChat] = useState({ log: [], busy: false });
  const [pendingAsk, setPendingAsk] = useState('');
  const assistantRef = useRef(null);
  const abortRef = useRef(null);
  // ── Speech to text: writes out each main-track clip once, kept with the edit ──
  const [speech, setSpeech] = useState({ busy: false });
  const transcribeRef = useRef(null);
  const transcribeAll = async ({ model, language } = {}) => {
    const ids = W.untranscribed(projectRef.current).filter(id => filesRef.current[id]);
    if (!ids.length) { say(W.untranscribed(projectRef.current).length ? 'Add the missing clips first.' : 'Every clip is written out already.', true); return; }
    const dl = {};
    let wrote = 0;
    try {
      for (let k = 0; k < ids.length; k++) {
        const id = ids[k], name = projectRef.current.media.find(m => m.id === id)?.name || 'clip';
        setSpeech({ busy: true, text: `Clip ${k + 1} of ${ids.length}: reading…`, pct: null });
        const r = await transcribe(filesRef.current[id], {
          model, language,
          onEvent: ev => {
            if (ev.type === 'progress') {
              dl[ev.file] = ev; const all = Object.values(dl);
              const pct = Math.round(100 * all.reduce((a, x) => a + x.loaded, 0) / Math.max(1, all.reduce((a, x) => a + x.total, 0)));
              setSpeech({ busy: true, text: `Downloading the speech model ${pct}%`, pct });
            } else if (ev.type === 'status') setSpeech(v => ({ ...v, busy: true, text: `Clip ${k + 1} of ${ids.length} (${name}): ${ev.text.replace(/…$/, '').toLowerCase()}…`, pct: null }));
          },
        });
        commit(p => ({ ...p, transcripts: { ...(p.transcripts || {}), [id]: { words: r.words, model, lang: language || 'auto' } } }));
        wrote += r.words.length;
      }
      setSpeech({ busy: false });
      say(`Wrote out ${wrote} words. Pick words and press Delete to cut them.`);
    } catch (e) {
      setSpeech({ busy: false, error: `Couldn't write out the speech: ${e.message}` });
    }
  };
  transcribeRef.current = transcribeAll;

  const workRef = useRef(null);   // the edit as Claude changes it within one request
  const turnKey = useRef(null);
  const live = useRef({});
  useEffect(() => { live.current = { time, sel, kit, beats, range, urls, lens, sound }; });
  const host = useMemo(() => ({
    beginTurn: () => { workRef.current = projectRef.current; turnKey.current = `claude-${Date.now()}`; dispatch({ type: 'endMerge' }); },
    endTurn: () => { dispatch({ type: 'endMerge' }); turnKey.current = null; },
    describe: () => A.describe(workRef.current, { kit: getKit(workRef.current.kitId), time: live.current.time, sel: live.current.sel, beats: live.current.beats }),
    apply: (name, input) => {
      const { time: t, sel: s, beats: b, range: rg, sound: snd } = live.current;
      const r = A.run(workRef.current, name, input, { time: t, sel: s, kit: getKit(workRef.current.kitId), beats: b, range: rg, sound: snd });
      workRef.current = r.p;
      dispatch({ type: 'commit', update: r.p, merge: turnKey.current });
      if (r.select) setSel(r.select);
      return r.note || 'Done';
    },
    transcript: ({ from, to } = {}) => W.transcriptForAI(workRef.current, { from: from ?? -Infinity, to: to ?? Infinity }),
    reviewCuts: ({ pace } = {}) => {
      const plan = AC.tightenPlan(workRef.current, { pace: pace || 'natural' });
      if (!W.timelineWords(workRef.current).length) return 'No transcript yet. Ask the person to press "Write out the speech" in the Words tab.';
      const lines = plan.items.map(i => (i.kind === 'pause' ? `pauses: ${i.text} over the pace, ${i.seconds}s` : `${i.id} @${i.t0.toFixed(2)}s ${i.reason}: "${i.text}" (words ${i.words[0]}-${i.words.at(-1)})`));
      return `Tighten would cut ${plan.seconds}s in all.\n${lines.join('\n') || 'Nothing to cut.'}`;
    },
    shortParts: ({ min, max } = {}) => {
      const parts = AC.shortCandidates(workRef.current, { min: min ?? 30, max: max ?? 45, sound: live.current.sound });
      return parts.length ? parts.map((x, k) => `part ${k + 1}: ${x.t0.toFixed(2)}–${x.t1.toFixed(2)}s (${(x.t1 - x.t0).toFixed(0)}s) score ${x.score}. Hook: "${x.hook}". Why: ${x.why.join(', ') || 'dense speech'}`).join('\n') : 'No transcript yet, so no parts to suggest.';
    },
    frame: at => grabFrame(workRef.current, at, live.current.urls, getFormat(workRef.current.kitId && workRef.current.formatId)),
    retention: () => {
      const l = retention(workRef.current, getKit(workRef.current.kitId), { beats: live.current.beats, hasVoice: (workRef.current.audios || []).length > 0 });
      return `Score ${l.score}/100. ${JSON.stringify(l.stats)}\n` + (l.flags.map(f => `- [${f.level}] at ${f.t.toFixed(2)}s: ${f.title}. ${f.fix}`).join('\n') || 'No flags.');
    },
  }), []);
  const connectClaude = key => { setClaudeKey(key); assistantRef.current = null; };
  const disconnectClaude = () => { storeKey('', false); setClaudeKey(''); assistantRef.current = null; setChat({ log: [], busy: false }); };
  const askClaude = async text => {
    if (!claudeKey) { setTab('claude'); setPendingAsk(text); return; }
    setTab('claude');
    if (!assistantRef.current) assistantRef.current = new Assistant(claudeKey, host);
    setChat(c => ({ log: [...c.log, { kind: 'user', text }], busy: true }));
    const ac = new AbortController(); abortRef.current = ac;
    setPlaying(false);
    try {
      await assistantRef.current.ask(text, step => setChat(c => ({ ...c, log: [...c.log, step] })), { signal: ac.signal });
    } catch (e) {
      setChat(c => ({ ...c, log: [...c.log, { kind: 'error', text: e.message }] }));
    } finally { setChat(c => ({ ...c, busy: false })); abortRef.current = null; }
  };

  // ── window.vidacut: the same actions for code (console, extensions, tests, other apps on this page) ──
  useEffect(() => {
    const api = {
      get project() { return T.serialise(projectRef.current); },
      describe: () => A.describe(projectRef.current, { kit: getKit(projectRef.current.kitId), beats: live.current.beats }),
      run: (name, args) => { const r = A.run(projectRef.current, name, args, live.current); commit(r.p); if (r.select) setSel(r.select); return r.note; },
      script: steps => { const r = A.runScript(projectRef.current, steps, live.current); commit(r.p); return r.notes; },
      actions: A.ACTIONS.map(a => ({ name: a.name, label: a.label, args: Object.fromEntries(Object.entries(a.args).map(([k, v]) => [k, v.desc])) })),
      retention: () => retention(projectRef.current, getKit(projectRef.current.kitId), { beats: live.current.beats }),
      transcript: () => W.timelineWords(projectRef.current).map(({ w, t0, t1, filler }, i) => ({ i, w, t0, t1, filler })),
      transcribe: opts => transcribeRef.current?.(opts),
      reviewCuts: opts => AC.tightenPlan(projectRef.current, opts),
      shortParts: opts => AC.shortCandidates(projectRef.current, { ...opts, sound: live.current.sound }),
      seek: t => setTime(Math.max(0, +t || 0)), play: () => setPlaying(true), pause: () => setPlaying(false),
      undo: () => dispatch({ type: 'undo' }), redo: () => dispatch({ type: 'redo' }),
      export: { otio: () => toOTIO(projectRef.current), edl: () => toEDL(projectRef.current), json: () => toJSON(projectRef.current) },
    };
    window.vidacut = api;
    return () => { if (window.vidacut === api) delete window.vidacut; };
  }, [commit]);

  // ── Commands: everything for the command bar ──
  const openImport = kind => {
    importKind.current = kind;
    importRef.current.accept = kind === 'audio' || kind === 'sound' ? 'audio/*' : kind === 'json' ? '.json,application/json' : 'video/*,image/*';
    importRef.current.click();
  };
  const addMarkerHere = () => act('add_marker', { at: time });
  const commands = useMemo(() => {
    const c = A.ACTIONS.filter(a => !['trim_clip', 'move_clip', 'edit_text', 'delete_text', 'edit_broll', 'delete_broll', 'edit_sound', 'delete_sound', 'add_sound', 'add_clip', 'delete_marker', 'set_project', 'zoom', 'clip_color', 'set_clip', 'add_broll', 'slip_clip'].includes(a.name))
      .map(a => ({ id: a.name, label: a.label, group: a.group, keys: a.keys, run: () => act(a.name, {}) }));
    T.SPEEDS.forEach(s => c.push({ id: `speed-${s}`, label: `Speed ${s}×`, group: 'Clips', hint: `${s}x slow fast`, run: () => act('set_clip', { speed: s }) }));
    c.push({ id: 'mute', label: 'Mute clip sound', group: 'Clips', run: () => act('set_clip', { volume: 0 }) }, { id: 'unmute', label: 'Clip sound on', group: 'Clips', run: () => act('set_clip', { volume: 1 }) });
    ZOOMS.forEach(z => c.push({ id: `zoom-${z.id}`, label: z.id === 'none' ? 'Remove zoom' : z.label, group: 'Motion', hint: 'ken burns zoom', run: () => act('zoom', { preset: z.id }) }));
    T.TRANSITIONS.forEach(t => c.push({ id: `tr-${t}`, label: `Enter with ${TRANSITION_INFO[t].label.toLowerCase()}`, group: 'Transitions', hint: t, run: () => act('set_clip', { transition: t }) }));
    PRESETS.forEach(pr => c.push({ id: `look-${pr.id}`, label: `Look: ${pr.label.replace(/^\S+\s/, '')}`, group: 'Colour', hint: pr.id, run: () => act('set_project', { look: pr.id }) }));
    c.push({ id: 'look-kit', label: 'Look: the kit\'s own', group: 'Colour', run: () => act('set_project', { look: 'kit' }) });
    c.push({ id: 'clip-warm', label: 'Warm this clip', group: 'Colour', run: () => act('clip_color', { temperature: 30 }) }, { id: 'clip-cool', label: 'Cool this clip', group: 'Colour', run: () => act('clip_color', { temperature: -30 }) },
      { id: 'clip-bright', label: 'Brighten this clip', group: 'Colour', run: () => act('clip_color', { brightness: 15 }) }, { id: 'clip-reset', label: 'Reset clip colour', group: 'Colour', run: () => act('clip_color', { reset: true }) });
    FORMATS.forEach(f => c.push({ id: `fmt-${f.id}`, label: `Shape ${f.id} (${f.label})`, group: 'Project', run: () => act('set_project', { format: f.id }) }));
    KITS.forEach(k => c.push({ id: `kit-${k.id}`, label: `Style kit: ${k.name}`, group: 'Project', run: () => act('set_project', { kit: k.id }) }));
    c.push(
      { id: 'pip', label: 'Make B-roll picture-in-picture', group: 'B-roll', run: () => act('edit_broll', { mode: 'pip' }) },
      { id: 'cover', label: 'Make B-roll full frame', group: 'B-roll', run: () => act('edit_broll', { mode: 'cover' }) },
      { id: 'imp-clips', label: 'Add clips or photos', group: 'Media', run: () => openImport('video') },
      { id: 'imp-broll', label: 'Add B-roll at playhead', group: 'Media', keys: 'B', run: () => openImport('broll') },
      { id: 'imp-music', label: 'Add music', group: 'Media', run: () => openImport('audio') },
      { id: 'imp-sound', label: 'Add a voice or sound file at playhead', group: 'Media', run: () => openImport('sound') },
      { id: 'rec', label: 'Record a voice-over', group: 'Sound', hint: 'microphone narrate', run: () => startRec() },
      { id: 'duck-on', label: 'Duck music under speech', group: 'Music', run: () => act('set_music', { duck: true }) },
      { id: 'duck-off', label: 'Stop ducking the music', group: 'Music', run: () => act('set_music', { duck: false }) },
      { id: 'play', label: 'Play / pause', group: 'Playback', keys: 'Space', run: () => setPlaying(v => !v) },
      { id: 'mark-in', label: 'Mark in', group: 'Playback', keys: 'I', run: () => setRange(r => [time, r?.[1] ?? total]) },
      { id: 'mark-out', label: 'Mark out', group: 'Playback', keys: 'O', run: () => setRange(r => [r?.[0] ?? 0, time]) },
      { id: 'clear-range', label: 'Clear in / out', group: 'Playback', run: () => setRange(null) },
      { id: 'snap', label: snapOn ? 'Turn snapping off' : 'Turn snapping on', group: 'Timeline', keys: 'N', run: () => setSnapOn(v => !v) },
      { id: 'fit', label: 'Zoom timeline to fit', group: 'Timeline', keys: '\\', run: fitZoom },
      { id: 'words', label: 'Write out the speech / edit by words', group: 'Words', hint: 'transcript transcribe text', run: () => setTab('words') },
      { id: 'tighten', label: 'Tighten: cut retakes, ums and pauses', group: 'Words', hint: 'auto cut mistakes false start silence dead air filler', run: () => act('tighten', {}) },
      { id: 'tighten-fast', label: 'Tighten at a fast pace', group: 'Words', hint: 'auto cut jump cut silence', run: () => act('tighten', { pace: 'fast' }) },
      { id: 'deadair', label: 'Remove dead air and ums only', group: 'Words', hint: 'silence pauses filler jump cut', run: () => act('remove_dead_air', { punch: true }) },
      { id: 'punch-auto', label: 'Auto punch-ins on stressed lines', group: 'Motion', hint: 'zoom camera move emphasis', run: () => act('auto_punch', {}) },
      { id: 'punch-off', label: 'Remove auto punch-ins', group: 'Motion', hint: 'zoom', run: () => act('auto_punch', { remove: true }) },
      { id: 'short', label: 'Make a Short from the best part', group: 'Words', hint: 'reel tiktok clip vertical highlight', run: () => setTab('words') },
      { id: 'caps-on', label: 'Captions from speech: on', group: 'Words', hint: 'subtitles karaoke auto captions', run: () => act('set_captions', { on: true }) },
      { id: 'caps-off', label: 'Captions from speech: off', group: 'Words', hint: 'subtitles', run: () => act('set_captions', { on: false }) },
      ...W.CAPTION_STYLES.map(st => ({ id: `caps-${st}`, label: `Caption style: ${st}`, group: 'Words', hint: 'subtitles karaoke pop', run: () => act('set_captions', { on: true, style: st }) })),
      { id: 'scopes', label: scopes ? 'Hide colour scopes' : 'Show colour scopes', group: 'Colour', run: () => setScopes(v => !v) },
      { id: 'lens', label: 'Open the Retention lens', group: 'Panels', run: () => setTab('lens') },
      { id: 'claude', label: 'Open Claude', group: 'Panels', run: () => setTab('claude') },
      { id: 'code', label: 'Edit with code / export to other software', group: 'Panels', run: () => setTab('code') },
      { id: 'otio', label: 'Export OpenTimelineIO for DaVinci Resolve', group: 'Export', run: () => exportFile('otio') },
      { id: 'edl', label: 'Export EDL for Premiere', group: 'Export', run: () => exportFile('edl') },
      { id: 'mp4', label: 'Export MP4', group: 'Export', run: () => setExp({ stage: 'choose' }) },
      { id: 'undo', label: 'Undo', group: 'Edit', keys: 'Ctrl+Z', run: () => dispatch({ type: 'undo' }) },
      { id: 'redo', label: 'Redo', group: 'Edit', keys: 'Ctrl+Shift+Z', run: () => dispatch({ type: 'redo' }) },
    );
    return c;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [act, snapOn, scopes, time, total]);

  // Keyboard shortcuts, like desktop editors (Premiere / Resolve layout where it makes sense).
  const keys = useRef({});
  useEffect(() => { keys.current = { act, time, total, sel, range, jumpEdit, fitZoom, addMarkerHere }; });
  useEffect(() => {
    const onKey = e => {
      const mod = e.metaKey || e.ctrlKey, k = e.key;
      if (mod && k.toLowerCase() === 'k') { e.preventDefault(); setPalette(v => !v); return; }
      if (isTyping(e.target) || exp || palette) return;
      const { act: run, time: t } = keys.current;
      if (k === ' ') { e.preventDefault(); setRate(1); setPlaying(v => !v); }
      else if (mod && k.toLowerCase() === 'z') { e.preventDefault(); dispatch({ type: e.shiftKey ? 'redo' : 'undo' }); }
      else if (mod && k.toLowerCase() === 'y') { e.preventDefault(); dispatch({ type: 'redo' }); }
      else if (mod && k.toLowerCase() === 'd') { e.preventDefault(); run('duplicate_clip', {}); }
      else if (mod) return;
      else if (k === 'l' || k === 'L') { e.preventDefault(); setRate(r => (playingRef.current && r > 0 ? Math.min(8, r * 2) : 1)); setPlaying(true); }
      else if (k === 'k' || k === 'K') { e.preventDefault(); setPlaying(false); setRate(1); }
      else if (k === 'j' || k === 'J') { e.preventDefault(); setPlaying(false); setRate(1); shuttleBack(); }
      else if (k === 's' || k === 'S') { e.preventDefault(); run('split', {}); }
      else if (k === 'q' || k === 'Q') { e.preventDefault(); run('ripple_trim_start', {}); }
      else if (k === 'w' || k === 'W') { e.preventDefault(); run('ripple_trim_end', {}); }
      else if (k === 't' || k === 'T') { e.preventDefault(); run('add_text', {}); }
      else if (k === 'm' || k === 'M') { e.preventDefault(); keys.current.addMarkerHere(); }
      else if (k === 'b' || k === 'B') { e.preventDefault(); openImport('broll'); }
      else if (k === 'n' || k === 'N') { e.preventDefault(); setSnapOn(v => !v); }
      else if (k === 'i' || k === 'I') { e.preventDefault(); setRange(r => [t, r?.[1] ?? keys.current.total]); }
      else if (k === 'o' || k === 'O') { e.preventDefault(); setRange(r => [r?.[0] ?? 0, t]); }
      else if (k === 'x' || k === 'X') { e.preventDefault(); setRange(null); }
      else if (k === '\\') { e.preventDefault(); keys.current.fitZoom(); }
      else if ((k === 'Delete' || k === 'Backspace') && e.shiftKey) { e.preventDefault(); run('delete_range', {}); setRange(null); }
      else if (k === 'Delete' || k === 'Backspace') {
        e.preventDefault();
        const s = keys.current.sel;
        const map = { clip: ['delete_clip', 'clip'], text: ['delete_text', 'id'], overlay: ['delete_broll', 'id'], audio: ['delete_sound', 'id'], marker: ['delete_marker', 'id'] };
        if (s && map[s.type]) { run(map[s.type][0], { [map[s.type][1]]: s.id }); setSel(null); }
      }
      else if (k === 'ArrowLeft') { e.preventDefault(); seek(t - (e.shiftKey ? 1 : 1 / 30)); }
      else if (k === 'ArrowRight') { e.preventDefault(); seek(t + (e.shiftKey ? 1 : 1 / 30)); }
      else if (k === 'ArrowUp') { e.preventDefault(); keys.current.jumpEdit(-1); }
      else if (k === 'ArrowDown') { e.preventDefault(); keys.current.jumpEdit(1); }
      else if (k === 'Home') { e.preventDefault(); seek(0); }
      else if (k === 'End') { e.preventDefault(); seek(keys.current.total); }
      else if (k === '+' || k === '=') setPx(v => Math.min(240, v * 1.25));
      else if (k === '-' || k === '_') setPx(v => Math.max(4, v / 1.25));
      else if (k === 'Escape') setSel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exp, palette]);
  const playingRef = useRef(false);
  useEffect(() => { playingRef.current = playing; });
  // J: step backwards through the edit (browsers can't play video in reverse), faster each press.
  const backRef = useRef(null);
  const shuttleBack = () => {
    const speed = backRef.current ? Math.min(8, backRef.current.speed * 2) : 1;
    clearInterval(backRef.current?.id);
    const id = setInterval(() => setTime(v => { const n = v - speed / 10; if (n <= 0) { clearInterval(id); backRef.current = null; return 0; } return n; }), 100);
    backRef.current = { id, speed };
  };
  useEffect(() => { if (playing && backRef.current) { clearInterval(backRef.current.id); backRef.current = null; } }, [playing]);
  useEffect(() => {
    const stop = e => { if (!['j', 'J'].includes(e.key) && backRef.current && !isTyping(e.target)) { clearInterval(backRef.current.id); backRef.current = null; } };
    window.addEventListener('keydown', stop);
    return () => { window.removeEventListener('keydown', stop); clearInterval(backRef.current?.id); };
  }, []);

  // Releasing a drag ends its undo step.
  useEffect(() => {
    const up = () => dispatch({ type: 'endMerge' });
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);

  const onImportFiles = e => {
    const list = Array.from(e.target.files || []);
    e.target.value = '';
    if (!list.length) return;
    const kind = importKind.current;
    if (kind === 'audio') addFiles([list.find(x => kindOfFile(x) === 'audio') || list[0]], { as: 'music' });
    else if (kind === 'sound') addFiles(list.filter(f => kindOfFile(f) === 'audio'), { as: 'sound' });
    else if (kind === 'broll') addFiles(list.filter(f => kindOfFile(f) !== 'audio'), { as: 'broll' });
    else addFiles(list.filter(f => kindOfFile(f) !== 'audio'));
  };
  // Media dragged from the bin or the desktop onto a track.
  const onDrop = (track, t, mediaId, files) => {
    if (files?.length) {
      const as = track === 'overlays' ? 'broll' : track === 'audios' ? 'sound' : track === 'music' ? 'music' : 'clips';
      addFiles(files, { as, at: t });
      return;
    }
    const m = mediaId && project.media.find(x => x.id === mediaId);
    if (!m) return;
    if (track === 'overlays') act('add_broll', { media: m.id, start: t });
    else if (track === 'audios') act('add_sound', { media: m.id, start: t });
    else if (track === 'music') act('set_music', { media: m.id });
    else if (m.kind === 'audio') act('add_sound', { media: m.id, start: t });
    else {
      const starts = T.clipStarts(project);
      let after = starts.filter(s => s < t).length; // insert at the cut nearest to where it was dropped
      if (after > 0 && t - starts[after - 1] < T.clipLen(project.clips[after - 1]) / 2) after--;
      act('add_clip', { media: m.id, after });
    }
  };
  const onDropFiles = e => {
    if (!e.dataTransfer?.files?.length || e.defaultPrevented) return;
    e.preventDefault();
    addFiles([...e.dataTransfer.files].filter(f => kindOfFile(f) !== 'audio'));
    const audio = [...e.dataTransfer.files].filter(f => kindOfFile(f) === 'audio');
    if (audio.length) addFiles(audio, { as: projectRef.current.music ? 'sound' : 'music' });
  };

  // ── Export: the same engine as the AI edit, fed the timeline ──
  const problems = T.problems(project);
  const startExport = async quality => {
    setPlaying(false);
    const used = T.usedMedia(project);
    const list = used.map(id => filesRef.current[id]);
    if (list.some(f => !f)) { setExp({ stage: 'error', error: 'Some clips have lost their file. Add them again from your device.' }); return; }
    const plan = T.toRenderPlan(project, id => used.indexOf(id));
    if (project.captions?.on) plan.captions = { ...project.captions, cues: W.captionCues(project) };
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
  const safeName = (project.name || 'vidacut').replace(/[^\w-]+/g, '_').slice(0, 40);
  const exportFile = kind => {
    if (kind === 'otio') downloadText(toOTIO(project), `${safeName}.otio`, 'application/json');
    else if (kind === 'edl') downloadText(toEDL(project), `${safeName}.edl`);
    else downloadText(toJSON(project), `${safeName}.vidacut.json`, 'application/json');
    say(`Saved ${kind.toUpperCase()} file`);
  };
  const importJSON = text => {
    try { const p = fromJSON(text); openSaved(p, {}); say('Edit opened. Add its media files to put them back in place.'); }
    catch (e) { say(e.message, true); }
  };

  const canUndo = hist.past.length > 0, canRedo = hist.future.length > 0;
  const savedText = useMemo(() => {
    if (cloud.user && cloud.at && !cloud.error) return 'Saved to your account';
    if (saved?.error) return 'Not saved on this device';
    return saved?.at ? 'Saved on this device' : '';
  }, [saved, cloud]);
  const savedTitle = cloud.error ? `Couldn't save to your account: ${cloud.error}` : saved?.error || '';
  const missing = T.missingMedia(project, id => !!filesRef.current[id]);
  const fixFlag = f => {
    if (f.cmd === 'text') act('add_text', { text: 'Your hook here', start: 0, end: 1.8, hook: true });
    else if (f.cmd === 'zoom:punch') act('zoom', { clip: '1', preset: 'punch' });
    else if (f.cmd === 'split') { seek(f.t + 1.5); act('split', { at: f.t + 1.5 }); }
    else if (f.cmd === 'music') openImport('audio');
    else if (f.cmd === 'beatsync') act('beat_sync', {});
    else if (f.cmd === 'endcard') act('end_card', {});
  };
  const scopeFilter = useMemo(() => {
    const hit = T.locate(project, time);
    const base = { ...DEFAULT_SETTINGS, ...(Object.keys(project.look || {}).length ? project.look : kit.grade) };
    return toCSSFilter(mergeLook(base, hit?.clip?.look));
  }, [project, time, kit.grade]);
  const getScopeEl = useCallback(() => elsRef.current?.cover || elsRef.current?.main, []);

  return (
    <div className="te-root" onDragOver={e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); }} onDrop={onDropFiles}>
      <header className="te-top">
        <button className="te-icon" onClick={onBack} aria-label="Back"><ChevronLeft size={18} /></button>
        <input className="te-name" value={project.name} maxLength={80} aria-label="Project name"
          onChange={e => commit(p => ({ ...p, name: e.target.value }), 'name')} />
        <span className={`te-saved ${saved?.error || cloud.error ? 'bad' : ''}`} title={savedTitle}>
          {savedText && <>{savedText === 'Saved to your account' ? <Cloud size={12} /> : <Save size={12} />} {savedText}</>}
        </span>
        <div className="te-top-actions">
          <button className={`te-pill ${lens.score >= 80 ? 'good' : lens.score >= 60 ? 'ok' : 'low'}`} onClick={() => setTab('lens')} title="Retention lens" disabled={!project.clips.length}>
            <Gauge size={14} /> {project.clips.length ? lens.score : '–'}
          </button>
          <button className="te-cmdbtn" onClick={() => setPalette(true)} title="Command bar (Ctrl+K)"><Search size={14} /><span>Search edits</span><kbd>Ctrl K</kbd></button>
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
          <Preview project={project} kit={kit} urls={urls} time={time} setTime={setTime} playing={playing} setPlaying={setPlaying} rate={rate} muted={!!rec}
            selectedText={sel?.type === 'text' ? sel.id : null} onSelectText={id => setSel(id ? { type: 'text', id } : null)} elsRef={elsRef}>
            {scopes && <Scopes getEl={getScopeEl} filter={scopeFilter} />}
          </Preview>
          <div className="te-transport">
            <button className="te-icon" onClick={() => seek(0)} aria-label="Go to start"><SkipBack size={16} /></button>
            <button className="te-play" onClick={() => { setRate(1); setPlaying(v => !v); }} disabled={!project.clips.length} aria-label={playing ? 'Pause' : 'Play'}>
              {playing ? <Pause size={20} /> : <Play size={20} />}
            </button>
            <span className="te-clock">{fmtTime(time)} / {fmtTime(total)}{rate !== 1 ? ` · ${rate}×` : ''}</span>
            {range && <button className="te-chip" onClick={() => setRange(null)} title="Clear in / out (X)">In {Math.min(...range).toFixed(1)}s · Out {Math.max(...range).toFixed(1)}s <X size={11} /></button>}
            <span className="te-spacer" />
            <button className="te-icon" onClick={() => act('split', {})} disabled={!project.clips.length} title="Split at playhead (S)" aria-label="Split"><Scissors size={16} /></button>
            <button className="te-icon" onClick={() => act('add_text', {})} disabled={!project.clips.length} title="Add text at playhead (T)" aria-label="Add text"><Type size={16} /></button>
            <button className="te-icon" onClick={addMarkerHere} disabled={!project.clips.length} title="Add marker (M)" aria-label="Add marker"><Bookmark size={16} /></button>
            <button className={`te-icon ${rec ? 'rec' : ''}`} onClick={rec ? stopRec : startRec} disabled={!project.clips.length} title={rec ? 'Stop recording' : 'Record a voice-over from the playhead'} aria-label={rec ? 'Stop recording' : 'Record voice-over'}>{rec ? <Square size={15} /> : <Mic size={16} />}</button>
            <button className="te-icon" onClick={() => {
              const s = sel;
              const map = { clip: ['delete_clip', 'clip'], text: ['delete_text', 'id'], overlay: ['delete_broll', 'id'], audio: ['delete_sound', 'id'], marker: ['delete_marker', 'id'] };
              if (s && map[s.type]) { act(map[s.type][0], { [map[s.type][1]]: s.id }); setSel(null); }
            }} disabled={!sel || sel.type === 'music' || sel.type === 'end'} title="Delete (Del)" aria-label="Delete"><Trash2 size={16} /></button>
            <span className="te-sep" />
            <button className={`te-icon ${snapOn ? 'on' : ''}`} onClick={() => setSnapOn(v => !v)} title={`Snapping ${snapOn ? 'on' : 'off'} (N)`} aria-label="Snapping" aria-pressed={snapOn}><Magnet size={16} /></button>
            <button className={`te-icon ${scopes ? 'on' : ''}`} onClick={() => setScopes(v => !v)} title="Colour scopes" aria-label="Colour scopes" aria-pressed={scopes}><Activity size={16} /></button>
            <button className="te-icon" onClick={() => setPx(v => Math.max(4, v / 1.25))} aria-label="Zoom out"><ZoomOut size={16} /></button>
            <button className="te-icon" onClick={fitZoom} aria-label="Fit timeline" title="Fit (\)"><Maximize2 size={15} /></button>
            <button className="te-icon" onClick={() => setPx(v => Math.min(240, v * 1.25))} aria-label="Zoom in"><ZoomIn size={16} /></button>
          </div>
        </div>

        <aside className="te-side">
          <nav className="te-tabs" role="tablist">
            {[['edit', <SlidersHorizontal size={14} key="i" />, 'Edit'], ['lens', <Gauge size={14} key="i" />, 'Lens'], ['words', <AudioLines size={14} key="i" />, 'Words'], ['claude', <Sparkles size={14} key="i" />, 'Claude'], ['code', <Code2 size={14} key="i" />, 'Code']].map(([id, icon, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{icon} {label}</button>
            ))}
          </nav>
          {tab === 'edit' && <Inspector project={project} sel={sel} setSel={setSel} commit={commit} act={act} time={time} kit={kit} onImport={openImport} assets={assets} />}
          {tab === 'words' && <WordsPanel project={project} time={time} onSeek={seek} act={act} speech={speech} onTranscribe={transcribeAll} sound={sound} />}
          {tab === 'lens' && <LensPanel lens={lens} onSeek={seek} onFix={fixFlag} onAskClaude={askClaude} canAsk />}
          {tab === 'claude' && <ClaudePanel key={pendingAsk || 'claude'} connected={!!claudeKey} chat={chat} send={askClaude} stop={() => abortRef.current?.abort()} connect={connectClaude} disconnect={disconnectClaude} pending={pendingAsk} />}
          {tab === 'code' && <CodePanel runScript={runScript} project={project} actions={A.ACTIONS} onExport={exportFile} onImport={importJSON} />}
        </aside>
      </div>

      <Timeline project={project} px={px} time={time} onSeek={seek} sel={sel} setSel={setSel} commit={commit} assets={assets} beats={beats}
        lanes={lanes} flags={lens.flags} range={range} snapOn={snapOn} onDrop={onDrop} scrollRef={tlScroll} />

      {busy && <div className="te-busy"><RefreshCw size={15} className="spin" /> {busy}</div>}
      {rec && <div className="te-busy rec"><span className="te-recdot" /> Recording from {rec.start.toFixed(1)}s. Press stop when you're done.</div>}
      {toast && <div className={`te-toast ${toast.bad ? 'bad' : ''}`} role="status">{toast.text}</div>}
      {!project.clips.length && !busy && !resume && (
        <div className="te-start">
          <p>Add the clips and photos you want to cut. They stay on your device. You can also drop files anywhere here.</p>
          <button className="te-export" onClick={() => openImport('video')}>Add clips</button>
        </div>
      )}

      {palette && <CommandBar commands={commands} onClose={() => setPalette(false)} onAskClaude={askClaude} />}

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
              <p className="te-muted">Finishing in DaVinci Resolve or Premiere? <button className="te-link" onClick={() => { setExp(null); setTab('code'); }}>Export the timeline instead</button>.</p>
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
