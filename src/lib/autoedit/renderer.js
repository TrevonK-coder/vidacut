// Renders an edit plan with ffmpeg.wasm, entirely in the browser.
// Each segment is cut, framed to the format, colour-graded and captioned in the kit's
// font; then segments are joined, the end card added and the music laid under it.
// Timeline edits add: stills, B-roll (covering the shot or picture-in-picture), per-clip colour,
// zoom keyframes, transitions into a clip, voice / sound items and music that ducks under speech.
import { fetchFile as fetchFileDefault } from '@ffmpeg/util';
import { getFFmpeg } from '../ffmpeg/core.js';
import { buildASS } from './ass.js';
import { DEFAULT_SETTINGS, toFFmpegVF } from '../editing/effectsProcessor.js';
import { zoomAt, isAnimated, mergeLook, resolveTrans, TRANSITION_INFO, PUNCH } from '../timeline/pro.js';

const BASE = import.meta.env?.BASE_URL ?? './';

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

const SIZES = { sm: 0.045, md: 0.06, lg: 0.078 };

/**
 * Builds the drawtext filter for one caption, or '' when there's nothing to draw.
 * pos / style / size fall back to the kit's caption rules ('auto' or missing).
 * enable: [from, to] in the shot's own seconds, to show the text for part of the shot.
 */
function captionFilter({ kit, W, H, file, text, hook, pos: wantPos, style: wantStyle, size: wantSize, enable }) {
  if (!text || !String(text).trim()) return '';
  const m = Math.min(W, H);
  const size = Math.round(m * (SIZES[wantSize] || (hook ? SIZES.lg : SIZES.md)));
  const caps = kit.caps ? text.toUpperCase() : text;
  const maxChars = Math.max(8, Math.floor((W * 0.84) / (size * (GLYPH[kit.font] || 0.58))));
  const kitPos = hook && kit.caption.pos === 'lower' ? 'top' : kit.caption.pos;
  const pos = ['top', 'center', 'lower'].includes(wantPos) ? wantPos : kitPos;
  const y = pos === 'top' ? `${Math.round(H * 0.13)}` : pos === 'center' ? '(h-text_h)/2' : `h*0.72-text_h`;
  const box = (['box', 'outline'].includes(wantStyle) ? wantStyle : kit.caption.style) === 'box';
  const boxColor = hook ? kit.palette.accent : kit.palette.base;
  const color = box && hook && light(kit.palette.accent) ? kit.palette.base : kit.palette.text;
  const style = box
    ? `box=1:boxcolor=${hex(boxColor)}@${hook ? 0.95 : 0.78}:boxborderw=${Math.round(size * 0.32)}`
    : `borderw=${Math.max(2, Math.round(size * 0.07))}:bordercolor=black@0.85:shadowx=0:shadowy=${Math.round(size * 0.05)}:shadowcolor=black@0.5`;
  const when = enable ? `:enable='between(t,${enable[0].toFixed(3)},${enable[1].toFixed(3)})'` : '';
  return { file, body: wrap(caps, maxChars), filter: `drawtext=fontfile=${kit.font}:textfile=${file}:expansion=none:fontsize=${size}:line_spacing=${Math.round(size * 0.28)}:fontcolor=${hex(color)}:x=(w-text_w)/2:y=${y}:${style}${when}` };
}

// atempo only takes 0.5-2 per filter; chain two for anything outside that.
function tempo(speed) {
  if (speed === 1) return '';
  if (speed > 2) return `atempo=2,atempo=${(speed / 2).toFixed(4)}`;
  if (speed < 0.5) return `atempo=0.5,atempo=${(speed / 0.5).toFixed(4)}`;
  return `atempo=${speed.toFixed(4)}`;
}

/**
 * The zoom (punch-in / Ken Burns) for one shot, as ffmpeg filters, or ''. Shots are already framed to W×H.
 * offset: where this shot starts inside its clip; len: the clip's length (keyframes span the whole clip).
 * Still zooms are a crop and scale; moving ones use zoompan, one output frame per input frame.
 */
export function zoomFilter(zoom, trans, offset, len, W, H) {
  if (!zoom && trans !== 'punch') return '';
  if (!isAnimated(zoom, trans)) {
    const z = zoomAt(zoom, 0, len, null);
    if (z.s <= 1.001) return '';
    return `crop=w=${even(W / z.s)}:h=${even(H / z.s)}:x=${Math.round(z.x * W)}:y=${Math.round(z.y * H)},scale=${W}:${H},setsar=1`;
  }
  const a = zoom?.from || { s: 1, x: 0, y: 0 }, b = zoom?.to || a;
  const tl = `(${offset.toFixed(3)}+on/30)`;
  const k = `(min(max(${tl}/${Math.max(0.001, len).toFixed(3)},0),1))`;
  const e = `(${k}*${k}*(3-2*${k}))`;
  const lerp = (p, q) => (p === q ? `${p}` : `(${p}+(${(q - p).toFixed(4)})*${e})`);
  let s = lerp(a.s, b.s);
  if (trans === 'punch') s = `(${s})*(1+${PUNCH.amount}*max(0,1-${tl}/${PUNCH.dur}))`;
  const fx = lerp(a.x, b.x), fy = lerp(a.y, b.y);
  return `zoompan=z='max(1,${s})':x='(iw-iw/zoom)*(0.5+(${fx})/2)':y='(ih-ih/zoom)*(0.5+(${fy})/2)':d=1:s=${W}x${H}:fps=30,setsar=1`;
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
 * @param {object} p.plan     from makePlan, or timeline.toRenderPlan (adds per-shot speed, volume and
 *                            timed texts, plus musicVolume / musicFadeOut)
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
export async function renderPlan({ plan, kit, format, scale = 1, files, music, grade, onProgress = () => {}, onStatus = () => {}, ffmpeg = null, fetchFile = fetchFileDefault }) {
  onStatus('Loading the video engine…');
  const ff = ffmpeg || await getFFmpeg();
  const W = even(format.w * scale), H = even(format.h * scale);
  const temp = [];
  const write = async (name, data) => { await ff.writeFile(name, data); temp.push(name); };

  let step = 0;
  const steps = plan.segments.length + (plan.endS ? 1 : 0) + 2;
  const onProg = ({ progress }) => onProgress(Math.min(98, Math.round(((step + Math.max(0, Math.min(1, progress))) / steps) * 100)));
  ff.on('progress', onProg);

  try {
    onStatus('Loading fonts and clips…');
    const fontData = await fetchFile(`${BASE}fonts/${kit.font}`);
    await write(kit.font, fontData.slice()); // writeFile hands the buffer to the worker, so each write gets its own copy
    if (plan.captions?.cues?.length) { try { await ff.createDir('/fonts'); } catch { /* already there */ } await write(`/fonts/${kit.font}`, fontData.slice()); }
    const used = [...new Set([...plan.segments.flatMap(s => [s.clip, s.overlay?.clip]), ...(plan.audios || []).map(a => a.file)].filter(i => i != null))];
    const kindOf = {};
    plan.segments.forEach(s => { kindOf[s.clip] = s.kind || 'video'; if (s.overlay) kindOf[s.overlay.clip] = s.overlay.kind || 'video'; });
    const hasAudio = {};
    for (const i of used) {
      await write(`in_${i}`, await fetchFile(files[i]));
      hasAudio[i] = kindOf[i] === 'image' ? false : await probeAudio(ff, `in_${i}`);
    }
    const musicName = music ? `music_in${(music.name.match(/\.[a-z0-9]+$/i) || ['.mp3'])[0]}` : null;
    if (music) await write(musicName, await fetchFile(music));

    const baseLook = { ...DEFAULT_SETTINGS, ...(grade || kit.grade) };
    const lookVF = adj => toFFmpegVF(mergeLook(baseLook, adj)).split(',').slice(1).join(','); // drop its scale; we frame below
    const frame = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=30`;
    // A source in: video seeks to its start; a still loops for the shot's length.
    const input = (i, kind, start, len) => (kind === 'image'
      ? ['-loop', '1', '-framerate', '30', '-t', String(+len.toFixed(3)), '-i', `in_${i}`]
      : ['-ss', String(start), '-t', String(+len.toFixed(3)), '-i', `in_${i}`]);
    const parts = [];
    let clipSound = false; // any shot kept its own sound (then the music is mixed under it)

    for (let n = 0; n < plan.segments.length; n++) {
      const seg = plan.segments[n];
      const speed = seg.kind === 'image' ? 1 : seg.speed || 1;
      const ov = seg.overlay || null;
      onStatus(`Cutting shot ${n + 1} of ${plan.segments.length}…`);
      const caps = [];
      if (seg.caption) caps.push(captionFilter({ kit, W, H, file: `cap_${n}.txt`, text: seg.caption, hook: seg.hook }));
      (seg.texts || []).forEach((t, k) => caps.push(captionFilter({
        kit, W, H, file: `cap_${n}_${k}.txt`, text: t.text, hook: t.hook, pos: t.pos, style: t.style, size: t.size,
        enable: t.from > 0.01 || t.to < seg.dur - 0.01 ? [t.from, t.to] : null,
      })));
      for (const cap of caps) if (cap) await write(cap.file, cap.body);
      // Auto captions from the speech (word by word), drawn by libass on top of everything in the shot.
      let assVF = '';
      if (plan.captions?.cues?.length) {
        const body = buildASS({ cues: plan.captions.cues, at: seg.at ?? 0, dur: seg.dur, W, H, kit, opts: plan.captions });
        if (body) { await write(`words_${n}.ass`, body); assVF = `ass=filename=words_${n}.ass:fontsdir=/fonts`; }
      }

      // How the shot enters: AI plans follow the kit; timeline clips choose (fade / flash / dip / punch / cut).
      const trans = seg.trans ? resolveTrans(seg.trans, kit, seg.at > 0 ? 1 : 0) : (kit.transition === 'fade' ? 'kitfade' : 'cut');
      const info = TRANSITION_INFO[trans];
      const wash = trans === 'kitfade' ? 'fade=t=in:st=0:d=0.18'
        : info?.dur ? `fade=t=in:st=0:d=${info.dur}${info.color === '#fff' ? ':color=white' : ''}` : '';
      const pts = speed !== 1 ? `setpts=PTS/${speed}` : '';
      const motion = zoomFilter(seg.zoom, trans, seg.offset || 0, seg.clipLen || seg.dur, W, H);

      // Inputs: 0 = the clip, 1 = silence, 2 = B-roll over it.
      const args = [...input(seg.clip, seg.kind, seg.start, seg.dur * speed), '-f', 'lavfi', '-t', String(seg.dur), '-i', 'anullsrc=r=44100:cl=stereo'];
      const graph = [];
      const mainV = [pts, frame, motion, lookVF(seg.look)].filter(Boolean).join(',');
      let v = '[0:v]';
      if (ov && ov.mode !== 'pip') {
        args.push(...input(ov.clip, ov.kind, ov.start, seg.dur));
        graph.push(`[2:v]${[frame, lookVF({})].filter(Boolean).join(',')}[pv]`);
        v = '[pv]';
      } else if (ov) {
        args.push(...input(ov.clip, ov.kind, ov.start, seg.dur));
        const pw = even(W * (ov.pip?.size || 0.38)), b = Math.max(2, Math.round(W * 0.006));
        graph.push(`[0:v]${mainV}[base]`, `[2:v]scale=${pw}:-2,setsar=1,fps=30,${lookVF({})},pad=iw+${b * 2}:ih+${b * 2}:${b}:${b}:color=white[pip]`,
          `[base][pip]overlay=x='(W-w)*${(ov.pip?.x ?? 0.92).toFixed(3)}':y='(H-h)*${(ov.pip?.y ?? 0.1).toFixed(3)}':eof_action=repeat[pv]`);
        v = '[pv]';
      } else {
        graph.push(`[0:v]${mainV}[pv]`); v = '[pv]';
      }
      const post = [wash, ...caps.filter(Boolean).map(c => c.filter), assVF].filter(Boolean).join(',');
      graph.push(`${v}${post || 'null'}[v]`);

      // Sound: the clip's own (at its volume), plus B-roll sound when it was turned up.
      // Old AI plans have no volume: keep clip sound only when there's no music.
      const vol = seg.volume ?? (music ? 0 : 1);
      const useClip = vol > 0 && hasAudio[seg.clip];
      const useOv = ov && ov.volume > 0 && hasAudio[ov.clip];
      const sounds = [];
      if (useClip) { graph.push(`[0:a:0]${[tempo(speed), `volume=${vol}`].filter(Boolean).join(',')},aresample=44100,aformat=channel_layouts=stereo[ca]`); sounds.push('[ca]'); }
      if (useOv) { graph.push(`[2:a:0]volume=${ov.volume},aresample=44100,aformat=channel_layouts=stereo[oa]`); sounds.push('[oa]'); }
      let aMap = '1:a';
      if (sounds.length === 1) aMap = sounds[0];
      else if (sounds.length > 1) { graph.push(`${sounds.join('')}amix=inputs=${sounds.length}:duration=longest:normalize=0[am]`); aMap = '[am]'; }
      const out = `seg_${n}.mp4`;
      await ff.exec([
        ...args,
        '-filter_complex', graph.join(';'),
        '-map', '[v]', '-map', aMap,
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', '30',
        '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k', '-t', String(seg.dur), out,
      ]);
      temp.push(out); parts.push(out); step++;
      clipSound ||= useClip || useOv;
    }

    if (plan.endS) {
      onStatus('Adding the end card…');
      const title = captionFilter({ kit: { ...kit, caption: { pos: 'center', style: kit.caption.style } }, W, H, file: 'end_t.txt', text: plan.endTitle, hook: true });
      if (title) await write(title.file, title.body);
      let vf = [title && title.filter, 'fade=t=in:st=0:d=0.25'].filter(Boolean).join(',');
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
    const extras = plan.audios || [];
    if (music || extras.length) {
      onStatus(music ? 'Mixing the music and voice…' : 'Mixing the voice…');
      // Inputs: 0 = the joined video (its sound is the clips' sound), 1 = music (looped), then each voice / sound file.
      const args = ['-i', 'joined.mp4'];
      if (music) args.push('-stream_loop', '-1', '-i', musicName);
      const graph = [];
      const bus = ['[0:a]'];
      extras.forEach((x, k) => {
        const idx = (music ? 2 : 1) + k;
        args.push('-i', `in_${x.file}`);
        const ms = Math.max(0, Math.round(x.start * 1000));
        graph.push(`[${idx}:a]atrim=start=${x.in}:duration=${x.dur},asetpts=PTS-STARTPTS,volume=${x.volume},aresample=44100,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[x${k}]`);
        bus.push(`[x${k}]`);
      });
      let speech = '[0:a]';
      if (bus.length > 1) { graph.push(`${bus.join('')}amix=inputs=${bus.length}:duration=first:dropout_transition=0:normalize=0[sp]`); speech = '[sp]'; }
      if (music) {
        const fadeOut = plan.musicFadeOut ?? 1.2;
        const mv = plan.musicVolume ?? 1;
        const mf = ['aresample=44100', 'aformat=channel_layouts=stereo', mv !== 1 ? `volume=${mv}` : '', fadeOut > 0 ? `afade=t=out:st=${Math.max(0, total - fadeOut).toFixed(2)}:d=${fadeOut}` : ''].filter(Boolean).join(',');
        graph.push(`[1:a]${mf}[mu]`);
        const speaks = clipSound || extras.length > 0;
        if (plan.duck && speaks) {
          // Ducking: the speech drives a compressor on the music, so the music dips whenever someone talks.
          graph.push(`${speech}asplit=2[sp1][sc]`, `[mu][sc]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400:makeup=1[mud]`, `[sp1][mud]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]`);
        } else if (speaks) {
          graph.push(`${speech}[mu]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]`);
        } else {
          graph.push(`[mu]anull[a]`);
        }
      } else {
        graph.push(`${speech}anull[a]`);
      }
      await ff.exec([
        ...args, '-filter_complex', graph.join(';'), '-map', '0:v', '-map', '[a]',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k',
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
