/* MACENG: hidden extension-iframe host for the local FFmpeg re-encoder.
   A content script cannot construct a Worker from a chrome-extension:// URL
   (cross-origin for the page), so upload-card.js's reencode module embeds this
   web-accessible extension page in a hidden iframe instead. This page is on the
   extension origin, so it can run ffmpeg-worker.js; it relays one job at a time
   between the content script and the worker. No network access, no CDN. */
'use strict';

(() => {
  const ALLOWED = /^https:\/\/([a-z0-9-]+\.)*tiktok\.com(:\d+)?$/i;
  const WORKER_URL = chrome.runtime.getURL('ffmpeg-worker.js');
  const isAB = (x) => !!x && Object.prototype.toString.call(x) === '[object ArrayBuffer]';
  let active = null; // { id, worker, source, origin }

  function reply(source, origin, msg, transfer) {
    // Only ever called with an origin that passed ALLOWED; never post to '*'.
    source.postMessage(msg, origin, transfer || []);
  }
  function cleanup(job) {
    if (!job) return;
    try { job.worker.terminate(); } catch (_) {}
    if (active === job) active = null;
  }
  function sendError(job, message) {
    cleanup(job);
    reply(job.source, job.origin, { maceng: 'reencode', type: 'error', id: job.id, message });
  }

  window.addEventListener('message', (e) => {
    const data = e && e.data;
    if (!data || data.maceng !== 'reencode' || !e.source) return;
    const origin = e.origin || '';
    // Strictly a tiktok https origin: 'null' (opaque/sandboxed) and anything
    // else is ignored, for both run and abort.
    if (!ALLOWED.test(origin)) return;

    if (data.type === 'run') {
      if (active) {
        reply(e.source, origin, { maceng: 'reencode', type: 'error', id: data.id, message: 'Encoder sibuk. Encoder busy.' });
        return;
      }
      if (!isAB(data.input) || !data.input.byteLength) {
        reply(e.source, origin, { maceng: 'reencode', type: 'error', id: data.id, message: 'Input kosong. Empty input.' });
        return;
      }
      let worker;
      try {
        worker = new Worker(WORKER_URL);
      } catch (err) {
        reply(e.source, origin, {
          maceng: 'reencode', type: 'error', id: data.id,
          message: 'Encoder lokal tidak tersedia. Local encoder unavailable. ' + String((err && err.message) || err),
        });
        return;
      }
      const job = { id: data.id, worker, source: e.source, origin };
      active = job;
      worker.onmessage = (ev) => {
        const m = ev && ev.data;
        if (!m || active !== job) return;
        if (m.type === 'progress') {
          if (typeof m.progress === 'number' && isFinite(m.progress)) {
            reply(job.source, job.origin, {
              maceng: 'reencode', type: 'progress', id: job.id, progress: m.progress, time: m.time,
            });
          }
          return;
        }
        if (m.type === 'done') {
          if (!isAB(m.output) || !m.output.byteLength) {
            sendError(job, 'Hasil encode ulang tidak valid. Re-encoded output is invalid.');
            return;
          }
          cleanup(job);
          reply(job.source, job.origin, { maceng: 'reencode', type: 'done', id: job.id, output: m.output }, [m.output]);
          return;
        }
        if (m.type === 'error') {
          sendError(job, String(m.message || 'Encode ulang gagal. Re-encode failed.'));
        }
      };
      worker.onerror = (ev) => {
        if (active !== job) return;
        let msg = '';
        try { msg = ev && ev.message ? String(ev.message) : ''; } catch (_) {}
        sendError(job, 'Encoder lokal tidak tersedia. Local encoder unavailable.' + (msg ? ' (' + msg + ')' : ''));
      };
      try {
        worker.postMessage({ type: 'run', id: job.id, input: data.input, args: data.args, sourceExt: data.sourceExt || '' }, [data.input]);
      } catch (err) {
        sendError(job, 'Encoder lokal gagal dimulai. Local encoder failed to start. ' + String((err && err.message) || err));
      }
      return;
    }
    if (data.type === 'abort') {
      if (active && active.id === data.id) cleanup(active);
    }
  });
  // Readiness is signalled by the iframe's load event on the content-script
  // side, plus this explicit ping so a missed load never strands the caller.
  try {
    const parentWin = window.parent && window.parent !== window ? window.parent : null;
    if (parentWin) parentWin.postMessage({ maceng: 'reencode', type: 'ready' }, '*');
  } catch (_) {}
})();
