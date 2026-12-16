/**
 * Turns a clip's speech into words with start and end times (source seconds), in the browser.
 * Uses Whisper through transformers.js in a Web Worker. Nothing is uploaded: the model comes to the browser.
 */
export const SPEECH_MODELS = [
  { id: 'onnx-community/whisper-base_timestamped', label: 'Accurate', size: '77 MB' },
  { id: 'onnx-community/whisper-tiny_timestamped', label: 'Fast', size: '41 MB' },
];
export const SPEECH_LANGS = [['auto', 'Detect'], ['english', 'English'], ['swahili', 'Swahili'], ['french', 'French']];
const MAX_SECONDS = 20 * 60;

let worker = null, seq = 0;
const pending = new Map();
function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const job = pending.get(data.id);
      if (!job) return;
      if (data.type === 'done') { pending.delete(data.id); job.resolve(data); }
      else if (data.type === 'error') { pending.delete(data.id); job.reject(new Error(data.message)); }
      else job.onEvent?.(data);
    };
    worker.onerror = e => { for (const j of pending.values()) j.reject(new Error(e.message || 'The speech engine stopped.')); pending.clear(); worker = null; };
  }
  return worker;
}

/** Decodes any audio or video file the browser can play to 16 kHz mono. */
export async function speechAudio(file) {
  const buf = await file.arrayBuffer();
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  let decoded;
  try { decoded = await ctx.decodeAudioData(buf); }
  catch { throw new Error('This clip has no sound this browser can read.'); }
  finally { ctx.close?.(); }
  const secs = Math.min(decoded.duration, MAX_SECONDS);
  const off = new OfflineAudioContext(1, Math.ceil(secs * 16000), 16000);
  const src = off.createBufferSource();
  src.buffer = decoded; src.connect(off.destination); src.start();
  const out = await off.startRendering();
  return out.getChannelData(0);
}

/**
 * file → { words: [{ w, s, e }], text }. onEvent gets { type: 'status', text } and download { type: 'progress', loaded, total }.
 */
export async function transcribe(file, { model = SPEECH_MODELS[0].id, language = 'auto', onEvent } = {}) {
  onEvent?.({ type: 'status', text: 'Reading the sound…' });
  const audio = await speechAudio(file);
  if (audio.length < 16000 * 0.3) return { words: [], text: '' };
  const id = ++seq;
  // Watchdog: if the engine goes quiet for too long (a blocked download, a crashed runtime), say so instead of hanging.
  const quiet = Math.max(180, audio.length / 16000 * 3) * 1000;
  return new Promise((resolve, reject) => {
    let timer;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => { pending.delete(id); worker?.terminate(); worker = null; reject(new Error('The speech engine stopped responding. Check your connection and try again.')); }, quiet); };
    pending.set(id, {
      resolve: v => { clearTimeout(timer); resolve(v); },
      reject: e => { clearTimeout(timer); reject(e); },
      onEvent: ev => { arm(); onEvent?.(ev); },
    });
    arm();
    getWorker().postMessage({ id, audio, model, language }, [audio.buffer]);
  });
}
