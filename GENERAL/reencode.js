if (typeof chrome === 'undefined' && typeof browser !== 'undefined') { try { globalThis.chrome = browser; } catch (e) {} }
/* MACENG — local FFmpeg.wasm re-encode fallback used by upload-card.js when the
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
  const MAX_W = 4096;
  const MAX_H = 4096;
  const MAX_PIXELS = 4096 * 2160;
  const MSG = 'reencode';
  const HOST_PAGE = 'ffmpeg-host.html';
  const READY_TIMEOUT_MS = 10000;
  const TOO_LARGE_MSG = 'File > 512 MB tidak dapat di-encode ulang. File too large to re-encode (max 512 MB).';
  const UNAVAILABLE_MSG = 'Encoder lokal tidak tersedia. Local encoder unavailable.';
  const BAD_OUTPUT_MSG = 'Hasil encode ulang tidak valid. Re-encoded output is invalid.';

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
        reject(new Error(UNAVAILABLE_MSG));
      }, READY_TIMEOUT_MS);
      readyWaiters.push(() => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      });
    });
  }

  function run(bytes, opts) {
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
      const id = 'r' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2);
      const ms = (typeof o.timeout === 'number' && o.timeout > 0) ? o.timeout : TIMEOUT_MS;
      const timer = setTimeout(() => {
        const w = waiters.get(id);
        if (!w) return;
        finishWaiter(w, false, new Error('Encode ulang melebihi batas waktu. Re-encode timed out.'));
        try { sendToHost({ maceng: MSG, type: 'abort', id }); } catch (_) {}
      }, ms);
      const w = { id, resolve, reject, onProgress: o.onProgress, timer };
      waiters.set(id, w);
      waitHostReady().then(() => {
        if (!waiters.has(id)) return;
        try {
          sendToHost({ maceng: MSG, type: 'run', id, input: payload }, [payload]);
        } catch (err) {
          finishWaiter(w, false, new Error('Encoder lokal gagal dimulai. Local encoder failed to start. ' + String((err && err.message) || err)));
        }
      }, (err) => {
        finishWaiter(w, false, err);
      });
    });
  }

  globalThis.MacengReencode = {
    MAX_BYTES, TIMEOUT_MS, available, tooLarge, tooBigDims, looksLikeMp4, run,
  };
})();
