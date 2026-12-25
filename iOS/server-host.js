/* MACENG: hidden extension-iframe host for server-side video processing.
   It runs on the extension origin (so it has host permissions for the configured
   server) and relays one video job at a time between the TikTok content script
   and the UploadMacengMethod server. No video is processed here. */
'use strict';

(() => {
  const ALLOWED = /^https:\/\/([a-z0-9-]+\.)*tiktok\.com(:\d+)?$/i;
  const normMode = (v) => (v === 'hq' ? 'hq' : v === 'safe' || v === 'safe2k' || v === 'safe4k' ? v : 'auto');
  const isAB = (x) => !!x && Object.prototype.toString.call(x) === '[object ArrayBuffer]';
  let active = false;

  function reply(source, origin, msg, transfer) {
    source.postMessage(msg, origin, transfer || []);
  }
  function decodeMeta(header) {
    if (!header) return null;
    try {
      const b64 = header.replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - b64.length % 4) % 4);
      const bin = atob(padded);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (_) { return null; }
  }
  function looksLikeMp4(buf) {
    if (!isAB(buf) || buf.byteLength < 16) return false;
    const u = new Uint8Array(buf, 0, Math.min(buf.byteLength, 64));
    return u[4] === 0x66 && u[5] === 0x74 && u[6] === 0x79 && u[7] === 0x70;
  }
  function cleanUrl(raw) {
    const s = String(raw || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(s)) throw new Error('URL server tidak valid. Invalid server URL.');
    return s;
  }

  // Chunks of 8 MB keep a dropped connection resumable: the next PATCH picks up
  // from the server's Upload-Offset instead of restarting the default.
  const TUS_CHUNK = 8 * 1024 * 1024;

  function b64(s) {
    try { return btoa(unescape(encodeURIComponent(String(s)))); } catch (_) { return ''; }
  }

  async function tusRun(base, data) {
    const headers = {
      'Tus-Resumable': '1.0.0',
      'Upload-Length': String(data.input.byteLength),
      'Upload-Metadata': `name ${b64(data.name || 'video.mp4')},mode ${b64(normMode(data.mode))},hdr ${b64(String(data.hdr || 'off'))}`,
      'Content-Type': 'application/octet-stream',
    };
    if (data.token) headers.Authorization = 'Bearer ' + data.token;
    const created = await fetch(base + '/api/tus', { method: 'POST', headers });
    if (!created.ok) throw new Error(await errText(created));
    const loc = created.headers.get('Location') || '';
    const sid = loc.replace(/^.*\/api\/tus\//, '');
    if (!sid) throw new Error('Server tidak mengembalikan Location upload.');

    let offset = Number(created.headers.get('Upload-Offset') || 0);
    const total = data.input.byteLength;
    const startedAt = Date.now();
    let lastBeat = 0;
    const HEADERS = data.token ? { Authorization: 'Bearer ' + data.token } : {};
    const MAX_RETRY = 5;
    let failures = 0;
    while (offset < total) {
      const end = Math.min(offset + TUS_CHUNK, total);
      let res;
      try {
        res = await fetch(base + '/api/tus/' + sid, {
          method: 'PATCH',
          headers: {
            ...HEADERS,
            'Tus-Resumable': '1.0.0',
            'Upload-Offset': String(offset),
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(end - offset),
          },
          body: data.input.slice(offset, end),
        });
      } catch (_) {
        res = null;
      }

      // 423 = a dropped PATCH still holds the session busy; retryable like 409/5xx.
      if (!res || res.status === 409 || res.status === 423 || res.status >= 500) {
        failures += 1;
        if (failures > MAX_RETRY) {
          throw new Error(res ? await errText(res) : 'Koneksi terputus. Connection lost.');
        }
        // Re-read the committed offset and continue from there.
        try {
          const head = await fetch(base + '/api/tus/' + sid, { method: 'HEAD', headers: { ...HEADERS, 'Tus-Resumable': '1.0.0' } });
          if (head.ok) {
            const at = Number(head.headers.get('Upload-Offset'));
            if (Number.isFinite(at)) offset = at;
          }
        } catch (_) {}
        await new Promise((r) => setTimeout(r, 800 * failures));
        continue;
      }
      if (!res.ok) throw new Error(await errText(res));
      failures = 0;
      offset = Number(res.headers.get('Upload-Offset') || end);
      if (typeof data.onProgress === 'function') {
        const elapsed = (Date.now() - startedAt) / 1000;
        const rate = offset / Math.max(0.001, elapsed);
        data.onProgress(offset / total, rate > 0 ? (total - offset) / rate : NaN);
      }
      if (Date.now() - lastBeat > 15000) {
        lastBeat = Date.now();
        fetch(base + '/api/tus/' + sid, { method: 'HEAD', headers: data.token ? { Authorization: 'Bearer ' + data.token } : {} }).catch(() => {});
      }
    }

    // Processing can take minutes. A lightweight /health ping every 20s keeps
    // the channel warm and lets us notice the server disappearing early.
    const hb = setInterval(() => {
      fetch(base + '/health', { method: 'GET', cache: 'no-store' }).catch(() => {});
    }, 20000);
    let res;
    try {
      res = await fetch(base + '/api/tus/' + sid + '/finish', {
        method: 'POST',
        headers: { ...(data.token ? { Authorization: 'Bearer ' + data.token } : {}), 'Content-Type': 'application/octet-stream' },
      });
    } finally {
      clearInterval(hb);
    }
    if (!res.ok) throw new Error(await errText(res));
    const out = await res.arrayBuffer();
    return {
      out,
      metaHeader: res.headers.get('X-Maceng-Meta'),
      engine: res.headers.get('X-Maceng-Engine') || '',
    };
  }

  async function errText(res) {
    let msg = 'Server error (' + res.status + ')';
    try {
      const j = await res.json();
      if (j && j.error) msg = String(j.error);
    } catch (_) {
      try { const t = await res.text(); if (t) msg = t.slice(0, 300); } catch (_) {}
    }
    return msg;
  }

  async function runJob(data, source, origin) {
    const id = data.id;
    try {
      const base = cleanUrl(data.url);
      const stopped = { aborted: false };
      data.onProgress = (ratio, eta) => {
        if (stopped.aborted) return;
        reply(source, origin, { maceng: 'server', type: 'progress', id, stage: 'uploading', pct: Math.round(ratio * 100), eta });
      };
      // Upload through TUS when the server advertises it, else fall back to the
      // single POST (older servers).
      let out, metaHeader, engine;
      if (data.tus !== false) {
        try {
          const r = await tusRun(base, data);
          out = r.out; metaHeader = r.metaHeader; engine = r.engine;
        } catch (err) {
          if (/HTTP 404|Not found/i.test(String(err && err.message))) {
            const legacy = await legacyRun(base, data);
            out = legacy.out; metaHeader = legacy.metaHeader; engine = legacy.engine;
          } else throw err;
        }
      } else {
        const legacy = await legacyRun(base, data);
        out = legacy.out; metaHeader = legacy.metaHeader; engine = legacy.engine;
      }
      if (!looksLikeMp4(out)) throw new Error('Server menghasilkan file tidak valid. Server returned an invalid MP4.');
      const meta = decodeMeta(metaHeader);
      reply(source, origin, { maceng: 'server', type: 'done', id, output: out, meta, engine }, [out]);
    } catch (err) {
      reply(source, origin, { maceng: 'server', type: 'error', id, message: String(err && err.message || err) });
    } finally {
      active = false;
    }
  }

  async function legacyRun(base, data) {
    const query = new URLSearchParams();
    query.set('mode', normMode(data.mode));
    query.set('hdr', String(data.hdr || 'off'));
    if (data.name) query.set('name', String(data.name).slice(0, 200));
    const headers = { 'Content-Type': 'application/octet-stream' };
    if (data.token) headers.Authorization = 'Bearer ' + data.token;
    const res = await fetch(base + '/api/process?' + query.toString(), {
      method: 'POST',
      headers,
      body: data.input,
    });
    if (!res.ok) throw new Error(await errText(res));
    return {
      out: await res.arrayBuffer(),
      metaHeader: res.headers.get('X-Maceng-Meta'),
      engine: res.headers.get('X-Maceng-Engine') || '',
    };
  }

  window.addEventListener('message', (e) => {
    const data = e && e.data;
    if (!data || data.maceng !== 'server' || !e.source) return;
    const origin = e.origin || '';
    if (!ALLOWED.test(origin)) return;
    if (data.type !== 'run') return;
    if (active) {
      reply(e.source, origin, { maceng: 'server', type: 'error', id: data.id, message: 'Server sedang memproses video lain. Server busy.' });
      return;
    }
    if (!isAB(data.input) || !data.input.byteLength) {
      reply(e.source, origin, { maceng: 'server', type: 'error', id: data.id, message: 'Input kosong. Empty input.' });
      return;
    }
    active = true;
    runJob(data, e.source, origin);
  });
})();
