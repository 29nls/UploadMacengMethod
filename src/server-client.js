/* MACENG: content-script client for the UploadMacengMethod server.
   Video bytes are handed to server-host.html (extension origin) and uploaded to
   the configured server; the server returns the processed MP4 and metadata. */
(() => {
  'use strict';
  if (globalThis.MacengServer) return;

  const HOST_PAGE = 'server-host.html';
  const MSG = 'server';
  const READY_TIMEOUT_MS = 10000;
  const TIMEOUT_MS = 45 * 60 * 1000;
  const UNAVAILABLE_MSG = 'Server processing belum dikonfigurasi. Server processing is not configured.';
  const normMode = (v) => (v === 'hq' ? 'hq' : v === 'safe' || v === 'safe2k' || v === 'safe4k' ? v : 'auto');
  let hostFrame = null;
  let frameReady = false;
  let readyWaiters = [];
  let listenerInstalled = false;
  const waiters = new Map();
  let config = { url: '', token: '' };

  function configure(next) {
    const c = next || {};
    config = {
      url: typeof c.url === 'string' ? c.url.trim() : '',
      token: typeof c.token === 'string' ? c.token.trim() : '',
    };
  }
  function getConfig() { return { ...config }; }
  function configured() { return !!config.url; }
  function extOrigin() {
    try {
      const m = /^(chrome-extension:\/\/[^/]+)/.exec(String(chrome.runtime.getURL('')));
      return m ? m[1] : null;
    } catch (_) { return null; }
  }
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
      if (data.type === 'done') {
        if (!data.output || !data.output.byteLength) {
          finishWaiter(w, false, new Error('Hasil server tidak valid. Invalid server output.'));
          return;
        }
        finishWaiter(w, true, {
          bytes: new Uint8Array(data.output),
          meta: data.meta || null,
          engine: data.engine || '',
        });
        return;
      }
      if (data.type === 'progress') {
        if (w.onProgress) { try { w.onProgress({ stage: data.stage || 'uploading', pct: data.pct, eta: data.eta }); } catch (_) {} }
        return;
      }
      if (data.type === 'error') {
        finishWaiter(w, false, new Error(String(data.message || 'Server processing failed.')));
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

  async function run(file, opts) {
    const o = opts || {};
    if (!configured()) throw new Error(UNAVAILABLE_MSG);
    if (!file || !file.size) throw new Error('File kosong. Empty file.');
    const payload = await file.arrayBuffer();
    return new Promise((resolve, reject) => {
      try { ensureHost(); } catch (err) {
        reject(new Error(UNAVAILABLE_MSG + ' ' + String((err && err.message) || err)));
        return;
      }
      const id = 's' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2);
      const ms = (typeof o.timeout === 'number' && o.timeout > 0) ? o.timeout : TIMEOUT_MS;
      const timer = setTimeout(() => {
        finishWaiter(waiters.get(id), false, new Error('Server processing timed out.'));
      }, ms);
      const w = { id, resolve, reject, timer, onProgress: typeof o.onProgress === 'function' ? o.onProgress : null };
      waiters.set(id, w);
      waitHostReady().then(() => {
        if (!waiters.has(id)) return;
        try {
          sendToHost({
            maceng: MSG, type: 'run', id,
            url: config.url, token: config.token,
            mode: normMode(o.mode),
            hdr: o.hdr || 'off',
            name: o.name || (file && file.name) || '',
            input: payload,
          }, [payload]);
        } catch (err) {
          finishWaiter(w, false, new Error('Server processing failed to start. ' + String((err && err.message) || err)));
        }
      }, (err) => finishWaiter(w, false, err));
    });
  }

  globalThis.MacengServer = {
    configure, getConfig, configured, run,
    available: () => typeof document === 'object' && typeof chrome !== 'undefined' && !!chrome.runtime && typeof chrome.runtime.getURL === 'function',
    HOST_PAGE,
  };
})();
