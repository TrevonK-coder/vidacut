import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';

// One shared ffmpeg.wasm instance for the whole app (the core is ~30 MB, load it once).
const CORE = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm';
let ffmpeg = null, loading = null;

export async function getFFmpeg() {
  if (ffmpeg?.loaded) return ffmpeg;
  if (!loading) {
    loading = (async () => {
      const ff = new FFmpeg();
      await ff.load({
        coreURL: await toBlobURL(`${CORE}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${CORE}/ffmpeg-core.wasm`, 'application/wasm'),
      });
      ffmpeg = ff;
      return ff;
    })().finally(() => { loading = null; });
  }
  return loading;
}
