// Reads what the planner needs from the user's files, in the browser.

/** Duration, size and one small JPEG frame (for the AI to see) of a video file. */
export function inspectClip(file, frameAt = 0.35) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    let done = false;
    const finish = (info) => { if (done) return; done = true; URL.revokeObjectURL(url); resolve(info); };
    const fallback = setTimeout(() => finish({ duration: v.duration || 0, width: v.videoWidth || 0, height: v.videoHeight || 0, thumb: null }), 8000);
    v.onerror = () => { clearTimeout(fallback); finish({ duration: 0, width: 0, height: 0, thumb: null, unreadable: true }); };
    v.onloadedmetadata = () => {
      const d = isFinite(v.duration) ? v.duration : 0;
      v.currentTime = Math.max(0, Math.min(d - 0.1, d * frameAt));
    };
    v.onseeked = () => {
      clearTimeout(fallback);
      let thumb = null;
      try {
        const w = 256, h = Math.round(256 * (v.videoHeight / v.videoWidth || 1));
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        c.getContext('2d').drawImage(v, 0, 0, w, h);
        thumb = c.toDataURL('image/jpeg', 0.6);
      } catch { /* frame not readable; the planner works without it */ }
      finish({ duration: isFinite(v.duration) ? v.duration : 0, width: v.videoWidth, height: v.videoHeight, thumb });
    };
  });
}

/**
 * Beat times (seconds) in a music file: energy onsets, at least minGap apart.
 * Returns { duration, beats }. Empty beats when the file can't be decoded.
 */
export async function findBeats(file, minGap = 0.25) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    return { duration: buf.duration, beats: beatsFromBuffer(buf, minGap) };
  } catch {
    return { duration: 0, beats: [] };
  } finally {
    ctx.close?.();
  }
}

/** Beat times in a decoded AudioBuffer (energy onsets, at least minGap apart). */
export function beatsFromBuffer(buf, minGap = 0.25) {
  {
    const data = buf.getChannelData(0), sr = buf.sampleRate, hop = 512, win = 1024;
    const energy = [];
    for (let i = 0; i + win < data.length; i += hop) {
      let s = 0; for (let j = i; j < i + win; j++) s += data[j] * data[j];
      energy.push(Math.sqrt(s / win));
    }
    const flux = energy.map((e, i) => Math.max(0, e - (energy[i - 1] ?? e)));
    const mean = flux.reduce((a, b) => a + b, 0) / (flux.length || 1);
    const sd = Math.sqrt(flux.reduce((a, b) => a + (b - mean) ** 2, 0) / (flux.length || 1));
    const thr = mean + sd * 1.2, gapFrames = Math.ceil((minGap * sr) / hop);
    const beats = []; let last = -gapFrames;
    for (let i = 1; i < flux.length - 1; i++) {
      if (flux[i] > thr && flux[i] >= flux[i - 1] && flux[i] >= flux[i + 1] && i - last >= gapFrames) {
        beats.push((i * hop) / sr); last = i;
      }
    }
    return beats;
  }
}

/**
 * Cut points for a video of `total` seconds: each gap falls inside [min, max],
 * and lands on a beat whenever one is close enough.
 */
export function cutTimes(total, [min, max], beats = []) {
  const cuts = [0];
  let t = 0, k = 0;
  while (total - t > min * 1.2) {
    // Alternate shorter and longer gaps so it doesn't feel mechanical.
    const want = t + (k++ % 2 ? max - (max - min) * 0.3 : min + (max - min) * 0.3);
    const near = beats.filter(b => b >= t + min && b <= t + max);
    const next = near.length ? near.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)) : want;
    if (total - next < min * 0.8) break;
    cuts.push(next); t = next;
  }
  cuts.push(total);
  return cuts;
}
