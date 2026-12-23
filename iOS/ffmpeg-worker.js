/* MACENG: local FFmpeg re-encode worker (bundled @ffmpeg/core, 100% offline).
   Loaded from the content script with chrome.runtime.getURL('ffmpeg-worker.js').
   One job per worker instance: the caller terminates it after the result/error. */
'use strict';

let corePromise = null;
let core = null;
let busy = false;
let logs = [];
let currentId = null;

const INPUT_TOKEN = '__INPUT__';
const OUTPUT_TOKEN = '__OUTPUT__';
const DEFAULT_ARGS = [
  '-i', INPUT_TOKEN, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
  '-c:v', 'libx264', '-preset', 'faster', '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
  '-movflags', '+faststart', '-y', OUTPUT_TOKEN,
];
function encodeArgs(raw, inputName, outputName) {
  const list = Array.isArray(raw) && raw.length && raw.every((a) => typeof a === 'string') ? raw : DEFAULT_ARGS;
  return list.map((a) => (a === INPUT_TOKEN ? inputName : a === OUTPUT_TOKEN ? outputName : a));
}

function send(msg, transfer) {
  if (transfer && transfer.length) self.postMessage(msg, transfer);
  else self.postMessage(msg);
}

function versionedUrls() {
  // The worker script lives next to vendor/ in the extension root; use its own
  // location so no path is ever hard-coded or fetched from a CDN.
  const coreUrl = new URL('vendor/ffmpeg/ffmpeg-core.js', self.location.href).href;
  const wasmUrl = new URL('vendor/ffmpeg/ffmpeg-core.wasm', self.location.href).href;
  const workerUrl = new URL('vendor/ffmpeg/ffmpeg-core.worker.js', self.location.href).href;
  return { coreUrl, wasmUrl, workerUrl };
}

async function getCore() {
  if (core) return core;
  if (!corePromise) {
    corePromise = (async () => {
      const { coreUrl, wasmUrl, workerUrl } = versionedUrls();
      importScripts(coreUrl);
      const factory = self.createFFmpegCore;
      if (typeof factory !== 'function') throw new Error('FFmpeg core tidak tersedia. FFmpeg core unavailable.');
      // The 0.12 UMD glue reads wasmURL/workerURL from the JSON fragment of
      // mainScriptUrlOrBlob (the same mechanism @ffmpeg/ffmpeg uses).
      const loc = btoa(JSON.stringify({ wasmURL: wasmUrl, workerURL: workerUrl }));
      const mod = await factory({ mainScriptUrlOrBlob: coreUrl + '#' + loc });
      if (!mod || !mod.FS || typeof mod.exec !== 'function') {
        throw new Error('FFmpeg core tidak lengkap. FFmpeg core incomplete.');
      }
      mod.setLogger((entry) => {
        if (!entry || typeof entry.message !== 'string') return;
        const line = entry.message.trim();
        if (!line) return;
        logs.push(line);
        if (logs.length > 40) logs.shift();
      });
      mod.setProgress((p) => {
        if (currentId == null || !p) return;
        if (typeof p.progress !== 'number' || !isFinite(p.progress)) return;
        send({ type: 'progress', id: currentId, progress: p.progress, time: p.time });
      });
      core = mod;
      return mod;
    })().catch((err) => { corePromise = null; throw err; });
  }
  return corePromise;
}

function failMessage(err, ret) {
  const base = String((err && err.message) || err || 'Encode ulang gagal. Re-encode failed.');
  if (typeof ret === 'number' && ret !== 0) {
    const tail = logs.length ? logs[logs.length - 1] : '';
    return 'FFmpeg gagal (exit ' + ret + '). FFmpeg failed (exit ' + ret + ').' + (tail ? ' ' + tail : '');
  }
  return base;
}

self.onmessage = async (e) => {
  const data = e && e.data;
  if (!data || data.type !== 'run') return;
  const id = data.id;
  if (busy) { send({ type: 'error', id, message: 'Worker sibuk. Worker busy.' }); return; }
  busy = true;
  let ret;
  try {
    if (Object.prototype.toString.call(data.input) !== '[object ArrayBuffer]' || !data.input.byteLength) {
      throw new Error('Input kosong. Empty input.');
    }
    const mod = await getCore();
    currentId = id;
    logs = [];
    // The input name carries the source container so FFmpeg's probe picks the
    // matching demuxer for formats with weak magic (MPEG-PS, MPEG-TS, FLV).
    const safeExt = typeof data.sourceExt === 'string' && /^\.[a-z0-9]{2,5}$/i.test(data.sourceExt)
      ? data.sourceExt.toLowerCase() : '.mp4';
    const inputName = 'input' + safeExt;
    const outputName = 'output.mp4';
    const args = encodeArgs(data.args, inputName, outputName);
    for (const name of [inputName, outputName]) { try { mod.FS.unlink(name); } catch (_) {} }
    mod.FS.writeFile(inputName, new Uint8Array(data.input));
    // MEMFS now owns its copy; drop the JS-side buffer so a large input is not
    // kept alive twice while x264 runs.
    try { data.input = null; } catch (_) {}
    mod.setTimeout(-1);
    ret = mod.exec(...args);
    if (ret !== 0) throw new Error('Encode ulang gagal. Re-encode failed.');
    let out;
    try { out = mod.FS.readFile(outputName); } catch (_) {
      throw new Error('Output FFmpeg tidak ditemukan. FFmpeg produced no output.');
    }
    if (!out || !out.byteLength) throw new Error('Output FFmpeg kosong. FFmpeg output is empty.');
    const buf = out.byteOffset === 0 && out.byteLength === out.buffer.byteLength
      ? out.buffer : out.slice().buffer;
    // Drop the MEMFS copies before transferring the result out.
    for (const name of [inputName, outputName]) { try { mod.FS.unlink(name); } catch (_) {} }
    currentId = null;
    busy = false;
    send({ type: 'done', id, output: buf }, [buf]);
  } catch (err) {
    currentId = null;
    busy = false;
    send({ type: 'error', id, message: failMessage(err, ret), logs: logs.slice(-8) });
  }
};
