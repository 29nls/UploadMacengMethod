if (typeof chrome === 'undefined' && typeof browser !== 'undefined') { try { globalThis.chrome = browser; } catch (e) {} }
/* MACENG: local FFmpeg.wasm re-encode fallback used by upload-card.js when the
   FastStart patcher rejects a file. Everything is bundled inside the extension
   (assets/vendor/ffmpeg/) and resolved via chrome.runtime.getURL; nothing is
   fetched from a CDN.

   A content script cannot construct a Worker from a chrome-extension:// URL
   (Chrome rejects it as cross-origin for the page), so this module embeds the
   web-accessible extension page ffmpeg-host.html in a hidden iframe. That page
   runs on the extension origin, creates ffmpeg-worker.js, and relays one job at
   a time over postMessage. */
(() => {
  'use strict';
  if (globalThis.MacengReencode) return;

  // Single-thread wasm libx264 copies the whole input into MEMFS: keep the input
  // well below browser memory limits and bounded in time (worker hard cap).
  const MAX_BYTES = 512 * 1024 * 1024;
  const TIMEOUT_MS = 15 * 60 * 1000;
  const HDR_TIMEOUT_MS = 30 * 60 * 1000;
  const MAX_W = 4096;
  const MAX_H = 4096;
  const MAX_PIXELS = 4096 * 2160;
  const MSG = 'reencode';
  const HOST_PAGE = 'ffmpeg-host.html';
  const READY_TIMEOUT_MS = 10000;
  const TOO_LARGE_MSG = 'File > 512 MB tidak dapat di-encode ulang. File too large to re-encode (max 512 MB).';
  const UNAVAILABLE_MSG = 'Encoder lokal tidak tersedia. Local encoder unavailable.';
  const BAD_OUTPUT_MSG = 'Hasil encode ulang tidak valid. Re-encoded output is invalid.';
  const STALL_MSG = 'File terlalu besar untuk encode lokal / terlalu lama tanpa progres. Aktifkan Server di Pengaturan atau perkecil file. Too large for the local encoder. Enable Server in Settings or use a smaller file.';

  // Encode targets derived from source metadata: downscale so the short edge is at most `shortEdge` and keep dimensions even for x264.
  function scaleFilter(shortEdge) {
    const e = Math.round(shortEdge) || 1080;
    return `scale=w='if(gt(min(iw\\,ih)\\,${e})\\,if(gt(iw\\,ih)\\,trunc(iw*${e}/ih/2)*2\\,${e})\\,trunc(iw/2)*2)':h='if(gt(min(iw\\,ih)\\,${e})\\,if(gt(iw\\,ih)\\,${e}\\,trunc(ih*${e}/iw/2)*2)\\,trunc(ih/2)*2)'`;
  }
  const SCALE_FILTER = scaleFilter(1080);
  const MAX_BITRATE_KBPS = 15000;
  const AUTO_MIN_BITRATE_KBPS = 1200;
  const HQ_MIN_BITRATE_KBPS = 6000;
  const DEFAULT_HQ_BITRATE_KBPS = 10000;
  const DEFAULT_CRF = 20;
  const MAX_ENCODE_FPS = 60.001;
  // TikTok-safe profiles: normalize SDR delivery to the documented TikTok
  // envelope (<=60 fps CFR, <=4096 px per side). Bitrate scales with pixel area
  // from the 1080p window (12-15 Mbps) and is capped so a 10-minute post stays
  // under the 4 GB Content Posting API limit.
  const SAFE_FPS = 60;
  const SAFE_AUDIO_KBPS = 192;
  const SAFE_PROFILES = {
    safe: { shortEdge: 1080, level: '4.2', minKbps: 12000, maxKbps: 15000 },
    safe2k: { shortEdge: 1440, level: '5.1', minKbps: 20000, maxKbps: 26000 },
    safe4k: { shortEdge: 2160, level: '5.2', minKbps: 40000, maxKbps: 52000 },
  };
  function isSafeMode(mode) { return Object.prototype.hasOwnProperty.call(SAFE_PROFILES, mode); }
  function safeProfile(mode) { return isSafeMode(mode) ? SAFE_PROFILES[mode] : SAFE_PROFILES.safe; }
  const INPUT_TOKEN = '__INPUT__';
  const OUTPUT_TOKEN = '__OUTPUT__';

  function available() {
    try {
      return typeof document === 'object' && typeof window === 'object' &&
        typeof chrome !== 'undefined' && !!chrome.runtime &&
        typeof chrome.runtime.getURL === 'function' && typeof URL === 'function';
    } catch (_) { return false; }
  }
  function tooLarge(bytes) { return !bytes || bytes.byteLength > MAX_BYTES; }
  function tooBigDims(w, h) {
    if (typeof w !== 'number' || typeof h !== 'number' || !(w > 0) || !(h > 0)) return false;
    return w > MAX_W || h > MAX_H || (w * h) > MAX_PIXELS;
  }
  function targetBitrateKbps(meta, mode) {
    const src = meta && Number.isFinite(meta.bitrate) ? meta.bitrate : 0;
    if (!(src > 0)) return mode === 'hq' ? DEFAULT_HQ_BITRATE_KBPS : 0;
    const scaled = Math.round((src * 0.877) / 1000);
    const floor = mode === 'hq' ? HQ_MIN_BITRATE_KBPS : AUTO_MIN_BITRATE_KBPS;
    return Math.max(floor, Math.min(MAX_BITRATE_KBPS, scaled));
  }
  function modeOf(mode) { return mode === 'hq' ? 'hq' : isSafeMode(mode) ? mode : 'auto'; }
  function fpsArg(meta) {
    if (!meta || !(meta.fps > 1)) return null;
    if (meta.fps > MAX_ENCODE_FPS) return '60000/1001';
    if (meta.fpsNum > 0 && meta.fpsDen > 0) return Math.round(meta.fpsNum) + '/' + Math.round(meta.fpsDen);
    return String(Math.round(meta.fps * 1000) / 1000);
  }
  function safeFpsArg(meta) {
    if (meta && meta.fps > MAX_ENCODE_FPS) return SAFE_FPS + '/1';
    if (meta && meta.fpsNum > 0 && meta.fpsDen > 0) return Math.round(meta.fpsNum) + '/' + Math.round(meta.fpsDen);
    if (meta && meta.fps > 1) return String(Math.round(meta.fps * 1000) / 1000);
    return SAFE_FPS + '/1';
  }
  function safeBitrateKbps(meta, mode) {
    const p = safeProfile(mode);
    const src = meta && Number.isFinite(meta.bitrate) ? meta.bitrate : 0;
    const scaled = src > 0 ? Math.round((src * 0.877) / 1000) : p.minKbps;
    return Math.max(p.minKbps, Math.min(p.maxKbps, scaled));
  }
  function safeGop(meta) {
    // 2 second keyframe interval at the output frame rate.
    const parts = String(safeFpsArg(meta)).split('/').map(Number);
    const fps = parts.length === 2 && parts[1] > 0 ? parts[0] / parts[1] : (parts[0] > 1 ? parts[0] : SAFE_FPS);
    return String(Math.max(2, Math.round(fps * 2)));
  }
  function colorArgs(hdrMode) {
    if (hdrMode === 'hlg') return ['-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', '-color_range', 'tv', '-x264-params', 'colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc'];
    if (hdrMode === 'pq') return ['-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc', '-color_range', 'tv', '-x264-params', 'colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc'];
    if (!hdrMode || hdrMode === 'sdr') return ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv'];
    return [];
  }
  function buildArgs(meta, mode) {
    if (isSafeMode(mode)) return buildSafeArgs(meta, false, mode);
    const m = meta && typeof meta === 'object' ? meta : null;
    const hq = mode === 'hq';
    // The scale filter stalls the multithread wasm core unless the filter graph
    // runs single-threaded; -filter_threads 1 keeps it working (verified in
    // Chromium and Brave on a >1080p source).
    const args = ['-filter_threads', '1', '-i', INPUT_TOKEN, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn'];
    args.push('-vf', SCALE_FILTER);
    const fps = fpsArg(m);
    if (fps) args.push('-r', fps);
    const kbps = targetBitrateKbps(m, hq ? 'hq' : 'auto');
    args.push('-c:v', 'libx264', '-preset', 'faster', '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p');
    if (kbps > 0) args.push('-b:v', kbps + 'k');
    else args.push('-crf', String(DEFAULT_CRF));
    args.push(...colorArgs(m ? m.hdrMode : 'sdr'));
    args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2');
    args.push('-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart', '-y', OUTPUT_TOKEN);
    return args;
  }
  // TikTok-safe profile: downscale to the profile short edge, 60 fps CFR ceiling,
  // H.264 High at the profile level with a 2 s GOP, the profile bitrate window
  // and AAC 192 kbps.
  function buildSafeArgs(meta, transcode, mode) {
    const m = meta && typeof meta === 'object' ? meta : null;
    const p = safeProfile(mode);
    // Single-thread the filter graph so the scale filter downscales larger
    // sources (MP4 and non-MP4 containers alike) without stalling the wasm core.
    const args = ['-filter_threads', '1', '-i', INPUT_TOKEN, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn'];
    args.push('-vf', scaleFilter(p.shortEdge));
    args.push('-r', safeFpsArg(m));
    args.push('-c:v', 'libx264', '-preset', 'faster', '-profile:v', 'high', '-level', p.level, '-pix_fmt', 'yuv420p');
    args.push('-b:v', safeBitrateKbps(m, mode) + 'k');
    args.push('-g', safeGop(m));
    args.push(...colorArgs('sdr'));
    args.push('-c:a', 'aac', '-b:a', SAFE_AUDIO_KBPS + 'k', '-ac', '2');
    args.push('-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart');
    if (transcode) args.push('-f', 'mp4');
    args.push('-y', OUTPUT_TOKEN);
    return args;
  }
  // Non-MP4 sources (AVI/FLV/WMV/MPEG/TS): the MP4 reader cannot parse them, so
  // they are decoded and re-encoded to H.264/AAC MP4 without the `scale`
  // filter -- that filter hangs inside the multithread wasm core.
  function buildTranscodeArgs(meta, mode) {
    if (isSafeMode(mode)) return buildSafeArgs(meta, true, mode);
    const m = meta && typeof meta === 'object' ? meta : null;
    const hq = mode === 'hq';
    const args = ['-i', INPUT_TOKEN, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn'];
    args.push('-vf', 'format=yuv420p');
    const fps = fpsArg(m);
    if (fps) args.push('-r', fps);
    const kbps = targetBitrateKbps(m, hq ? 'hq' : 'auto');
    args.push('-c:v', 'libx264', '-preset', 'faster', '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p');
    if (kbps > 0) args.push('-b:v', kbps + 'k');
    else args.push('-crf', String(DEFAULT_CRF));
    args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2');
    args.push('-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart', '-f', 'mp4', '-y', OUTPUT_TOKEN);
    return args;
  }

  // Software SDR->HDR fallback through libx265 10-bit (multithread FFmpeg core).
  // bframes=0 keeps samples in display order for the HDR metadata remux pass;
  // frame-threads=2 / pools=2 avoids the x265 thread-pool hang. zscale does the
  // scale (it writes the even dimensions itself); ffmpeg's own scale filter
  // stalls inside the multithread wasm build.
  const HDR_X265_TRC = { hlg: 'arib-std-b67', dv84: 'arib-std-b67', hdr10plus: 'smpte2084', dv81: 'smpte2084' };
  function hdrScaleTarget(m) {
    const w = m && m.w > 0 ? Math.floor(m.w) : 0;
    const h = m && m.h > 0 ? Math.floor(m.h) : 0;
    if (!w || !h) return '';
    const shortSide = Math.min(w, h);
    if (shortSide <= 1080) return '';
    const sw = w <= h ? 1080 : Math.round((w * 1080) / h);
    const sh = w <= h ? Math.round((h * 1080) / w) : 1080;
    return ':w=' + (sw - (sw % 2)) + ':h=' + (sh - (sh % 2));
  }
  function buildHdrArgs(meta, mode, hdr) {
    const m = meta && typeof meta === 'object' ? meta : null;
    const hq = mode === 'hq';
    const trc = HDR_X265_TRC[hdr] || 'arib-std-b67';
    const args = ['-i', INPUT_TOKEN, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn'];
    args.push('-vf', 'zscale=matrixin=bt709:transferin=bt709:primariesin=bt709:rangein=tv:matrix=bt2020nc:transfer=' + trc + ':primaries=bt2020:range=tv' + hdrScaleTarget(m) + ',format=yuv420p10le');
    const safe = isSafeMode(mode);
    const fps = safe ? safeFpsArg(m) : fpsArg(m);
    if (fps) args.push('-r', fps);
    const kbps = safe ? safeBitrateKbps(m, mode) : targetBitrateKbps(m, hq ? 'hq' : 'auto');
    args.push('-c:v', 'libx265', '-preset', 'ultrafast', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p10le');
    if (kbps > 0) args.push('-b:v', kbps + 'k');
    else args.push('-crf', String(DEFAULT_CRF));
    args.push('-color_primaries', 'bt2020', '-color_trc', trc, '-colorspace', 'bt2020nc', '-color_range', 'tv');
    args.push('-x265-params', 'log-level=error:pools=2:frame-threads=2:bframes=0:repeat-headers=1');
    args.push('-c:a', 'aac', '-b:a', (safe ? SAFE_AUDIO_KBPS + 'k' : '128k'), '-ac', '2');
    args.push('-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart', '-y', OUTPUT_TOKEN);
    return args;
  }
  function isArrayBuffer(x) {
    return !!x && Object.prototype.toString.call(x) === '[object ArrayBuffer]';
  }
  // Structural check on what the host returns: a non-empty ArrayBuffer whose
  // first box is ftyp. The real verification is the patcher run afterwards.
  function looksLikeMp4(buf) {
    if (!isArrayBuffer(buf) || buf.byteLength < 16) return false;
    const u = new Uint8Array(buf, 0, Math.min(buf.byteLength, 64));
    return u[4] === 0x66 && u[5] === 0x74 && u[6] === 0x79 && u[7] === 0x70;
  }
  function extOrigin() {
    // new URL('chrome-extension://…').origin is 'null' (non-special scheme), so
    // derive the origin prefix from the extension base URL directly.
    try {
      const m = /^(chrome-extension:\/\/[^/]+)/.exec(String(chrome.runtime.getURL('')));
      return m ? m[1] : null;
    } catch (_) { return null; }
  }

  let hostFrame = null;
  let frameReady = false;
  let readyWaiters = [];
  let listenerInstalled = false;
  const waiters = new Map(); // id -> { id, resolve, reject, onProgress, timer }

  function finishWaiter(w, ok, value) {
    if (!w || !waiters.has(w.id)) return;
    waiters.delete(w.id);
    clearTimeout(w.timer);
    if (w.stall) clearTimeout(w.stall.timer);
    if (ok) w.resolve(value); else w.reject(value);
  }
  function markHostReady() {
    if (frameReady) return;
    frameReady = true;
    const list = readyWaiters.splice(0);
    for (const fn of list) { try { fn(); } catch (_) {} }
  }
  function sendToHost(msg, transfer) {
    const win = hostFrame && hostFrame.contentWindow;
    const origin = extOrigin();
    if (!win || !origin) throw new Error(UNAVAILABLE_MSG);
    win.postMessage(msg, origin, transfer || []);
  }
  function installListener() {
    if (listenerInstalled) return;
    listenerInstalled = true;
    window.addEventListener('message', (e) => {
      const data = e && e.data;
      if (!data || data.maceng !== MSG) return;
      const frameWin = hostFrame && hostFrame.contentWindow;
      if (!frameWin || e.source !== frameWin) return;
      if (e.origin !== extOrigin()) return;
      if (data.type === 'ready') { markHostReady(); return; }
      const w = waiters.get(data.id);
      if (!w) return;
      if (data.type === 'progress') {
        if (w.stall) w.stall.touch();
        if (typeof w.onProgress === 'function' && typeof data.progress === 'number' && isFinite(data.progress)) {
          try { w.onProgress(Math.max(0, Math.min(1, data.progress))); } catch (_) {}
        }
        return;
      }
      if (data.type === 'done') {
        if (!looksLikeMp4(data.output)) { finishWaiter(w, false, new Error(BAD_OUTPUT_MSG)); return; }
        finishWaiter(w, true, new Uint8Array(data.output));
        return;
      }
      if (data.type === 'error') {
        finishWaiter(w, false, new Error(String(data.message || 'Encode ulang gagal. Re-encode failed.')));
      }
    });
  }
  function ensureHost() {
    if (hostFrame && hostFrame.isConnected) return;
    installListener();
    frameReady = false;
    hostFrame = document.createElement('iframe');
    hostFrame.setAttribute('aria-hidden', 'true');
    hostFrame.setAttribute('tabindex', '-1');
    hostFrame.style.display = 'none';
    hostFrame.src = chrome.runtime.getURL(HOST_PAGE);
    hostFrame.addEventListener('load', markHostReady);
    (document.documentElement || document.body).appendChild(hostFrame);
  }
  function waitHostReady() {
    if (frameReady && hostFrame && hostFrame.contentWindow) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const why = !hostFrame ? 'iframe host tidak bisa dibuat'
          : !hostFrame.isConnected ? 'iframe host dihapus dari halaman'
          : !hostFrame.contentWindow ? 'iframe host tidak punya window'
          : 'halaman host tidak merespons';
        reject(new Error(UNAVAILABLE_MSG + ' ' + why));
      }, READY_TIMEOUT_MS);
      readyWaiters.push(() => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      });
      // A page can remove our hidden iframe at any time; re-attach so the
      // handshake can still complete instead of waiting out the timeout.
      const reattach = (left) => {
        if (settled || left <= 0) return;
        setTimeout(() => {
          if (settled) return;
          if (!hostFrame || !hostFrame.isConnected) {
            try { ensureHost(); } catch (_) {}
          }
          reattach(left - 1);
        }, 400);
      };
      if (hostFrame && hostFrame.isConnected) reattach(Math.floor(READY_TIMEOUT_MS / 400));
    });
  }

  function runFfmpeg(bytes, opts) {
    const o = opts || {};
    return new Promise((resolve, reject) => {
      if (!available()) { reject(new Error(UNAVAILABLE_MSG)); return; }
      if (!bytes || !bytes.byteLength) { reject(new Error('Input kosong. Empty input.')); return; }
      if (bytes.byteLength > MAX_BYTES) { reject(new Error(TOO_LARGE_MSG)); return; }
      let payload;
      try {
        // Transfer the backing buffer when the view owns it whole (one copy
        // fewer); the caller must not touch `bytes` after this call.
        payload = (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength)
          ? bytes.buffer : bytes.slice().buffer;
      } catch (err) {
        reject(new Error(UNAVAILABLE_MSG + ' ' + String((err && err.message) || err)));
        return;
      }
      try { ensureHost(); } catch (err) {
        reject(new Error(UNAVAILABLE_MSG + ' ' + String((err && err.message) || err)));
        return;
      }
      const runMode = modeOf(o.mode);
      const hdrOn = !!(o.hdr && o.hdr !== 'off');
      const args = hdrOn
        ? buildHdrArgs(o.meta || null, runMode, String(o.hdr))
        : (o.transcode
          ? buildTranscodeArgs(o.meta || null, runMode)
          : buildArgs(o.meta || null, runMode));
      const id = 'r' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2);
      const ms = (typeof o.timeout === 'number' && o.timeout > 0) ? o.timeout
        : (o.hdr && o.hdr !== 'off' ? HDR_TIMEOUT_MS : TIMEOUT_MS);
      const timer = setTimeout(() => {
        const w = waiters.get(id);
        if (!w) return;
        finishWaiter(w, false, new Error('Encode ulang melebihi batas waktu. Re-encode timed out.'));
        try { sendToHost({ maceng: MSG, type: 'abort', id }); } catch (_) {}
      }, ms);
      // The wasm core reports no progress of its own, so a big file looks
      // frozen for the whole 15-minute budget. Fail early with an actionable
      // message instead of leaving the card on "Re-encoding…".
      // A real progress message (if the core ever sends one) re-arms it.
      const STALL_MS = 240000;
      const onStall = () => {
        const w = waiters.get(id);
        if (!w) return;
        finishWaiter(w, false, new Error(STALL_MSG));
        try { sendToHost({ maceng: MSG, type: 'abort', id }); } catch (_) {}
      };
      // A caller-supplied short timeout (tests, scripts) owns its own deadline.
      const stall = {
        timer: ms > STALL_MS ? setTimeout(onStall, STALL_MS) : null,
        touch() {
          if (!this.timer) return;
          clearTimeout(this.timer);
          this.timer = setTimeout(onStall, STALL_MS);
        },
      };
      const w = { id, resolve, reject, onProgress: o.onProgress, timer, stall };
      waiters.set(id, w);
      waitHostReady().then(() => {
        if (!waiters.has(id)) return;
        try {
          sendToHost({ maceng: MSG, type: 'run', id, input: payload, args, sourceExt: o.sourceExt || '' }, [payload]);
        } catch (err) {
          finishWaiter(w, false, new Error('Encoder lokal gagal dimulai. Local encoder failed to start. ' + String((err && err.message) || err)));
        }
      }, (err) => {
        finishWaiter(w, false, err);
      });
    });
  }

  // HDR runs through WebCodecs HEVC Main10 when the device has that encoder,
  // otherwise through the bundled FFmpeg.wasm libx265 10-bit path. probe() is
  // async and cached.
  async function hdrHardwareReady() {
    const W = globalThis.MacengWebCodecs;
    if (!W || typeof W.isSupported !== 'function' || !W.isSupported()) return false;
    if (typeof W.probeHdr === 'function') return !!(await W.probeHdr());
    if (typeof W.hdrReady === 'function') return W.hdrReady() !== false;
    return true;
  }
  function shouldUseHardware(opts) {
    const o = opts || {};
    // TikTok-safe is defined by exact x264 args (level, GOP, bitrate); only
    // FFmpeg produces them, so it never goes through WebCodecs.
    if (isSafeMode(o.mode)) return false;
    if (o.hdr && o.hdr !== 'off') return true;
    if (o.preferHardware === false) return false;
    const W = globalThis.MacengWebCodecs;
    if (!W || typeof W.isSupported !== 'function' || !W.isSupported()) return false;
    if (o.preferHardware === true) return true;
    return typeof W.prefersHardware === 'function' && W.prefersHardware();
  }
  function run(bytes, opts) {
    const o = opts || {};
    const hdr = o.hdr && o.hdr !== 'off' ? String(o.hdr) : 'off';
    const hdrOn = hdr !== 'off';
    if (!hdrOn && !shouldUseHardware(o)) return runFfmpeg(bytes, o);
    const checkOutput = (out) => {
      const view = (out instanceof Uint8Array || Object.prototype.toString.call(out) === '[object Uint8Array]')
        ? out : new Uint8Array(out);
      if (!looksLikeMp4(view.byteOffset === 0 && view.byteLength === view.buffer.byteLength
        ? view.buffer : view.slice().buffer)) {
        throw new Error(BAD_OUTPUT_MSG);
      }
      return view;
    };
    const runHardware = () => {
      const W = globalThis.MacengWebCodecs;
      if (!W || typeof W.encode !== 'function') return Promise.reject(new Error(UNAVAILABLE_MSG));
      return W.encode(bytes, {
        meta: o.meta || null,
        mode: modeOf(o.mode),
        hdr: hdrOn ? hdr : 'off',
        onProgress: o.onProgress,
        timeout: o.timeout
      });
    };
    const runFfmpegHdr = () => runFfmpeg(bytes, Object.assign({}, o, { hdr })).then((out) => {
      if (!HDR_X265_TRC[hdr]) throw new Error('Mode HDR tidak dikenal: ' + hdr);
      const W = globalThis.MacengWebCodecs;
      if (!W || typeof W.remuxHdr !== 'function') throw new Error('Modul remux HDR tidak tersedia. HDR remux module unavailable.');
      return W.remuxHdr(out, hdr);
    });
    if (hdrOn) {
      return Promise.resolve().then(async () => {
        if (!bytes || !bytes.byteLength) throw new Error('Input kosong. Empty input.');
        if (bytes.byteLength > MAX_BYTES) throw new Error(TOO_LARGE_MSG);
        // Non-MP4 sources (transcode) cannot be demuxed by the WebCodecs MP4 reader;
        // they go straight to the FFmpeg.wasm libx265 path, then the HDR remux.
        if (!o.transcode && await hdrHardwareReady()) {
          try { return checkOutput(await runHardware()); } catch (_) {}
        }
        return checkOutput(await runFfmpegHdr());
      });
    }
    return Promise.resolve().then(async () => {
      if (!bytes || !bytes.byteLength) throw new Error('Input kosong. Empty input.');
      if (bytes.byteLength > MAX_BYTES) throw new Error(TOO_LARGE_MSG);
      return checkOutput(await runHardware());
    }).catch((err) => {
      return runFfmpeg(bytes, o).then(checkOutput).catch((e2) => { throw err || e2; });
    });
  }

  // Decode + re-encode a non-MP4 source (AVI/FLV/WMV/MPEG/TS) to H.264/AAC MP4.
  // The `scale` filter is avoided (it stalls in the multithread wasm core), so
  // the source resolution is kept when it fits the encoder profile.
  function transcode(bytes, opts) {
    const o = opts || {};
    if (o.hdr && o.hdr !== 'off') return run(bytes, Object.assign({}, o, { transcode: true }));
    return runFfmpeg(bytes, Object.assign({}, o, { transcode: true, hdr: 'off' }));
  }

  globalThis.MacengReencode = {
    MAX_BYTES, TIMEOUT_MS, HDR_TIMEOUT_MS, available, tooLarge, tooBigDims, looksLikeMp4, run, transcode,
    buildArgs, buildHdrArgs, buildTranscodeArgs, SAFE_PROFILES, isSafeMode,
    shouldUseHardware, hdrHardwareReady,
  };
})();
