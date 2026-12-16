/* Speech to text in a background thread, so the editor stays smooth while Whisper runs.
 * The model downloads from Hugging Face the first time and the browser caches it after that.
 * in:  { id, audio: Float32Array (16 kHz mono), model, language? }
 * out: { id, type: 'progress', file, pct } | { id, type: 'status', text } | { id, type: 'done', words, text } | { id, type: 'error', message }
 */
import { pipeline, env } from '@huggingface/transformers';
// The ONNX runtime is served from Vidacut itself (not a CDN), so it loads under the page's isolation headers.
import ortMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';

env.allowLocalModels = false;
env.backends.onnx.wasm.wasmPaths = { mjs: new URL(ortMjs, self.location.href).href, wasm: new URL(ortWasm, self.location.href).href };
const loaded = {};

function load(model, id) {
  if (!loaded[model]) {
    loaded[model] = pipeline('automatic-speech-recognition', model, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: x => {
        if (x.status === 'progress' && x.total) self.postMessage({ id, type: 'progress', file: x.file, loaded: x.loaded, total: x.total });
      },
    }).catch(e => { delete loaded[model]; throw e; });
  }
  return loaded[model];
}

self.onmessage = async ({ data }) => {
  const { id, audio, model, language } = data;
  try {
    self.postMessage({ id, type: 'status', text: 'Loading the speech model…' });
    const asr = await load(model, id);
    self.postMessage({ id, type: 'status', text: 'Listening to the clip…' });
    const out = await asr(audio, {
      return_timestamps: 'word', chunk_length_s: 30, stride_length_s: 5,
      ...(language && language !== 'auto' ? { language, task: 'transcribe' } : {}),
    });
    const words = (out.chunks || [])
      .map(c => ({ w: String(c.text).trim(), s: +(+c.timestamp[0]).toFixed(3), e: +(+(c.timestamp[1] ?? c.timestamp[0] + 0.3)).toFixed(3) }))
      .filter(x => x.w && Number.isFinite(x.s) && Number.isFinite(x.e));
    self.postMessage({ id, type: 'done', words, text: out.text });
  } catch (e) {
    self.postMessage({ id, type: 'error', message: e?.message || String(e) });
  }
};
