// Looks inside media files for the timeline: a filmstrip of frames, a sound waveform and music beats.
// Runs in the background after files are added; results live beside the edit (never saved to the account).
import { beatsFromBuffer } from '../autoedit/media.js';

const MAX_DECODE = 300 * 1024 * 1024; // decoding sound reads the whole file into memory; skip very big ones

/** Small frames across a video: [{ t, src }] (data URLs, 54 px high). */
export function filmstrip(file, duration, count = Math.min(24, Math.max(4, Math.ceil(duration / 1.5)))) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    const frames = [];
    let i = 0, done = false;
    const finish = () => { if (done) return; done = true; URL.revokeObjectURL(url); v.removeAttribute('src'); resolve(frames); };
    const timer = setTimeout(finish, 20000);
    const canvas = document.createElement('canvas');
    const next = () => {
      if (i >= count) { clearTimeout(timer); finish(); return; }
      v.currentTime = Math.min(Math.max(0, duration - 0.05), ((i + 0.5) / count) * duration);
    };
    v.onloadeddata = () => {
      const h = 54, w = Math.max(24, Math.round(h * (v.videoWidth / v.videoHeight || 1)));
      canvas.width = w; canvas.height = h;
      next();
    };
    v.onseeked = () => {
      try {
        canvas.getContext('2d').drawImage(v, 0, 0, canvas.width, canvas.height);
        frames.push({ t: v.currentTime, src: canvas.toDataURL('image/jpeg', 0.55) });
      } catch { /* unreadable frame */ }
      i++; next();
    };
    v.onerror = () => { clearTimeout(timer); finish(); };
  });
}

/** A still as a one-frame filmstrip. */
export function stillStrip(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const h = 54, w = Math.round(h * (img.naturalWidth / img.naturalHeight || 1));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve([{ t: 0, src: c.toDataURL('image/jpeg', 0.6) }]);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve([]); };
    img.src = url;
  });
}

/** Sound peaks (0 … 1, `rate` per second) and, for music, its beats. null when the file has no readable sound. */
export async function soundOf(file, { rate = 40, beats = false } = {}) {
  if (!file || file.size > MAX_DECODE) return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const data = buf.getChannelData(0), step = Math.max(1, Math.floor(buf.sampleRate / rate));
    const peaks = new Array(Math.ceil(data.length / step));
    let top = 0.0001;
    for (let k = 0; k < peaks.length; k++) {
      let m = 0;
      for (let j = k * step, e = Math.min(data.length, j + step); j < e; j += 4) { const a = Math.abs(data[j]); if (a > m) m = a; }
      peaks[k] = m; if (m > top) top = m;
    }
    return { rate, duration: buf.duration, peaks: peaks.map(x => Math.round((x / top) * 100) / 100), beats: beats ? beatsFromBuffer(buf) : [] };
  } catch {
    return null;
  } finally {
    ctx.close?.();
  }
}

/** Reads the picture size of a still. */
export function imageSize(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve({ w: img.naturalWidth, h: img.naturalHeight }); };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}
