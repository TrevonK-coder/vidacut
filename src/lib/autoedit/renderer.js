// Renders an edit plan with ffmpeg.wasm, entirely in the browser.
// Each segment is cut, framed to the format, colour-graded and captioned in the kit's
// font; then segments are joined, the end card added and the music laid under it.
import { fetchFile } from '@ffmpeg/util';
import { getFFmpeg } from '../ffmpeg/core';
import { DEFAULT_SETTINGS, toFFmpegVF } from '../editing/effectsProcessor';

const even = n => Math.max(2, Math.round(n / 2) * 2);
const hex = c => '0x' + String(c).replace('#', '');
const light = c => {
  const n = parseInt(String(c).replace('#', ''), 16);
  return (0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) > 160;
};
// Average glyph width as a share of font size, to wrap lines before ffmpeg draws them.
const GLYPH = { 'BebasNeue.ttf': 0.42, 'PlayfairDisplayBold.ttf': 0.52, 'ArchivoBlack.ttf': 0.66, 'InterExtraBold.ttf': 0.58 };

function wrap(text, maxChars) {
  const lines = [];
  for (const w of String(text).split(/\s+/).filter(Boolean)) {
    const last = lines[lines.length - 1];
    if (last && (last + ' ' + w).length <= maxChars) lines[lines.length - 1] = last + ' ' + w;
    else lines.push(w);
  }
  return lines.join('\n');
}

/** Builds the drawtext filter for one caption, or '' when there's nothing to draw. */
function captionFilter({ kit, W, H, file, text, hook }) {
  if (!text) return '';
  const m = Math.min(W, H);
  const size = Math.round(m * (hook ? 0.078 : 0.06));
  const caps = kit.caps ? text.toUpperCase() : text;
  const maxChars = Math.max(8, Math.floor((W * 0.84) / (size * (GLYPH[kit.font] || 0.58))));
  const pos = hook && kit.caption.pos === 'lower' ? 'top' : kit.caption.pos;
  const y = pos === 'top' ? `${Math.round(H * 0.13)}` : pos === 'center' ? '(h-text_h)/2' : `h*0.72-text_h`;
  const box = kit.caption.style === 'box';
  const boxColor = hook ? kit.palette.accent : kit.palette.base;
  const color = box && hook && light(kit.palette.accent) ? kit.palette.base : kit.palette.text;
  const style = box
    ? `box=1:boxcolor=${hex(boxColor)}@${hook ? 0.95 : 0.78}:boxborderw=${Math.round(size * 0.32)}`
    : `borderw=${Math.max(2, Math.round(size * 0.07))}:bordercolor=black@0.85:shadowx=0:shadowy=${Math.round(size * 0.05)}:shadowcolor=black@0.5`;
  return { file, body: wrap(caps, maxChars), filter: `drawtext=fontfile=${kit.font}:textfile=${file}:expansion=none:fontsize=${size}:line_spacing=${Math.round(size * 0.28)}:fontcolor=${hex(color)}:x=(w-text_w)/2:y=${y}:${style}` };
}

async function probeAudio(ff, name) {
  const lines = [];
  const h = ({ message }) => lines.push(message);
  ff.on('log', h);
  try { await ff.exec(['-hide_banner', '-i', name]); } catch { /* exits non-zero with no output file; we only want the log */ }
  ff.off('log', h);
  return /Stream #\d+:\d+.*Audio:/.test(lines.join('\n'));
}

/**
 * @param {object} p
 * @param {object} p.plan     from makePlan
 * @param {object} p.kit
 * @param {{w:number,h:number}} p.format
 * @param {number} p.scale    1 for HD, 2/3 for fast
 * @param {File[]} p.files    clips, indexed like plan.segments[].clip
 * @param {File|null} p.music
 * @param {object|null} p.grade  overrides the kit's grade (from the effects panel)
 * @param {(n:number)=>void} p.onProgress  0-100
 * @param {(s:string)=>void} p.onStatus
 * @returns {Promise<string>} object URL of the finished MP4
 */
export async function renderPlan({ plan, kit, format, scale = 1, files, music, grade, onProgress = () => {}, onStatus = () => {} }) {
  onStatus('Loading the video engine…');
  const ff = await getFFmpeg();
  const W = even(format.w * scale), H = even(format.h * scale);
  const temp = [];
  const write = async (name, data) => { await ff.writeFile(name, data); temp.push(name); };

  let step = 0;
  const steps = plan.segments.length + (plan.endS ? 1 : 0) + 2;
  const onProg = ({ progress }) => onProgress(Math.min(98, Math.round(((step + Math.max(0, Math.min(1, progress))) / steps) * 100)));
  ff.on('progress', onProg);

  try {
    onStatus('Loading fonts and clips…');
    await write(kit.font, await fetchFile(`${import.meta.env.BASE_URL}fonts/${kit.font}`));
    const used = [...new Set(plan.segments.map(s => s.clip))];
    const hasAudio = {};
    for (const i of used) {
      await write(`in_${i}`, await fetchFile(files[i]));
      hasAudio[i] = await probeAudio(ff, `in_${i}`);
    }
    const musicName = music ? `music_in${(music.name.match(/\.[a-z0-9]+$/i) || ['.mp3'])[0]}` : null;
    if (music) await write(musicName, await fetchFile(music));

    const look = toFFmpegVF({ ...DEFAULT_SETTINGS, ...(grade || kit.grade) }).split(',').slice(1).join(','); // drop its scale; we frame below
    const frame = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=30`;
    const parts = [];

    for (let n = 0; n < plan.segments.length; n++) {
      const seg = plan.segments[n];
      onStatus(`Cutting shot ${n + 1} of ${plan.segments.length}…`);
      const cap = captionFilter({ kit, W, H, file: `cap_${n}.txt`, text: seg.caption, hook: seg.hook });
      if (cap) await write(cap.file, cap.body);
      const fade = kit.transition === 'fade' ? `fade=t=in:st=0:d=0.18` : '';
      const vf = [frame, look, fade, cap && cap.filter].filter(Boolean).join(',');
      const useClip = !music && hasAudio[seg.clip];
      const out = `seg_${n}.mp4`;
      await ff.exec([
        '-ss', String(seg.start), '-t', String(seg.dur), '-i', `in_${seg.clip}`,
        '-f', 'lavfi', '-t', String(seg.dur), '-i', 'anullsrc=r=44100:cl=stereo',
        '-filter_complex', `[0:v]${vf}[v]`, '-map', '[v]', '-map', useClip ? '0:a:0' : '1:a',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', '30',
        '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k', '-t', String(seg.dur), out,
      ]);
      temp.push(out); parts.push(out); step++;
    }

    if (plan.endS) {
      onStatus('Adding the end card…');
      const title = captionFilter({ kit: { ...kit, caption: { pos: 'center', style: kit.caption.style } }, W, H, file: 'end_t.txt', text: plan.endTitle, hook: true });
      await write(title.file, title.body);
      let vf = `${title.filter},fade=t=in:st=0:d=0.25`;
      if (plan.endSub) {
        const size = Math.round(Math.min(W, H) * 0.042);
        await write('end_s.txt', plan.endSub);
        vf += `,drawtext=fontfile=${kit.font}:textfile=end_s.txt:expansion=none:fontsize=${size}:fontcolor=${hex(kit.palette.text)}@0.85:x=(w-text_w)/2:y=h*0.62`;
      }
      await ff.exec([
        '-f', 'lavfi', '-t', String(plan.endS), '-i', `color=c=${hex(kit.palette.base)}:s=${W}x${H}:r=30`,
        '-f', 'lavfi', '-t', String(plan.endS), '-i', 'anullsrc=r=44100:cl=stereo',
        '-filter_complex', `[0:v]${vf}[v]`, '-map', '[v]', '-map', '1:a',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', '30',
        '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k', 'seg_end.mp4',
      ]);
      temp.push('seg_end.mp4'); parts.push('seg_end.mp4'); step++;
    }

    onStatus('Joining the shots…');
    await write('list.txt', parts.map(p => `file '${p}'`).join('\n'));
    await ff.exec(['-f', 'concat', '-safe', '0', '-i', 'list.txt', '-c', 'copy', 'joined.mp4']);
    temp.push('joined.mp4'); step++;

    const total = plan.total;
    if (music) {
      onStatus('Laying the music under it…');
      await ff.exec([
        '-i', 'joined.mp4', '-stream_loop', '-1', '-i', musicName, '-map', '0:v', '-map', '1:a',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k',
        '-af', `afade=t=out:st=${Math.max(0, total - 1.2).toFixed(2)}:d=1.2`,
        '-t', String(total), '-movflags', '+faststart', 'final.mp4',
      ]);
    } else {
      await ff.exec(['-i', 'joined.mp4', '-c', 'copy', '-movflags', '+faststart', 'final.mp4']);
    }
    temp.push('final.mp4'); step++;

    const data = await ff.readFile('final.mp4');
    if (!data?.length) throw new Error('The render came out empty. Try fewer or shorter clips, or the Fast quality.');
    onProgress(100);
    return URL.createObjectURL(new Blob([data.buffer], { type: 'video/mp4' }));
  } finally {
    ff.off('progress', onProg);
    for (const f of temp) { try { await ff.deleteFile(f); } catch { /* already gone */ } }
  }
}
