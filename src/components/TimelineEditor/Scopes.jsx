import React, { useEffect, useRef } from 'react';

/**
 * Live colour scopes for the picture on screen: an RGB histogram and a luma waveform (brightness by column),
 * like the scopes in a grading app. Reads the element the preview is showing a few times a second.
 * filter: the CSS filter the preview applies, so the scopes read the graded picture.
 */
export default function Scopes({ getEl, filter }) {
  const hist = useRef(null), wave = useRef(null);
  useEffect(() => {
    const src = document.createElement('canvas'); src.width = 160; src.height = 90;
    const g = src.getContext('2d', { willReadFrequently: true });
    let timer;
    const draw = () => {
      timer = setTimeout(draw, 160);
      const el = getEl();
      if (!el || !hist.current || !wave.current) return;
      if (el.tagName === 'VIDEO' && el.readyState < 2) return;
      if (el.tagName === 'IMG' && !el.complete) return;
      try { g.filter = filter || 'none'; g.drawImage(el, 0, 0, 160, 90); } catch { return; }
      let px; try { px = g.getImageData(0, 0, 160, 90).data; } catch { return; }
      // Histogram
      const r = new Uint32Array(64), gg = new Uint32Array(64), b = new Uint32Array(64);
      for (let i = 0; i < px.length; i += 4) { r[px[i] >> 2]++; gg[px[i + 1] >> 2]++; b[px[i + 2] >> 2]++; }
      const top = Math.max(1, ...r, ...gg, ...b);
      const h = hist.current.getContext('2d'), W = hist.current.width, H = hist.current.height;
      h.clearRect(0, 0, W, H); h.globalCompositeOperation = 'lighter';
      [[r, '#ff3b3b'], [gg, '#3bff6a'], [b, '#3b8bff']].forEach(([arr, col]) => {
        h.fillStyle = col; h.globalAlpha = 0.7;
        for (let k = 0; k < 64; k++) { const v = Math.sqrt(arr[k] / top) * H; h.fillRect((k / 64) * W, H - v, W / 64 + 0.5, v); }
      });
      h.globalCompositeOperation = 'source-over'; h.globalAlpha = 1;
      // Luma waveform
      const w = wave.current.getContext('2d'), WW = wave.current.width, WH = wave.current.height;
      w.fillStyle = '#05050a'; w.fillRect(0, 0, WW, WH);
      w.fillStyle = 'rgba(140,255,170,0.22)';
      for (let y = 0; y < 90; y += 2) for (let x = 0; x < 160; x++) {
        const i = (y * 160 + x) * 4;
        const l = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
        w.fillRect((x / 160) * WW, WH - (l / 255) * WH, 1.5, 1.5);
      }
      w.strokeStyle = 'rgba(255,255,255,0.15)';
      [0.1, 0.5, 0.9].forEach(f => { w.beginPath(); w.moveTo(0, WH * f); w.lineTo(WW, WH * f); w.stroke(); });
    };
    draw();
    return () => clearTimeout(timer);
  }, [getEl, filter]);
  return (
    <div className="te-scopes" aria-label="Colour scopes">
      <div><canvas ref={wave} width={200} height={84} /><span>Waveform</span></div>
      <div><canvas ref={hist} width={200} height={84} /><span>Histogram</span></div>
    </div>
  );
}
