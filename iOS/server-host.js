/* MACENG: hidden extension-iframe host for server-side video processing.
   It runs on the extension origin (so it has host permissions for the configured
   server) and relays one video job at a time between the TikTok content script
   and the UploadMacengMethod server. No video is processed here. */
'use strict';

(() => {
  const ALLOWED = /^https:\/\/([a-z0-9-]+\.)*tiktok\.com(:\d+)?$/i;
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

  async function runJob(data, source, origin) {
    const id = data.id;
    try {
      const base = cleanUrl(data.url);
      const query = new URLSearchParams();
      query.set('mode', data.mode === 'hq' ? 'hq' : 'auto');
      query.set('hdr', String(data.hdr || 'off'));
      if (data.name) query.set('name', String(data.name).slice(0, 200));
      const headers = { 'Content-Type': 'application/octet-stream' };
      if (data.token) headers.Authorization = 'Bearer ' + data.token;
      const res = await fetch(base + '/api/process?' + query.toString(), {
        method: 'POST',
        headers,
        body: data.input,
      });
      if (!res.ok) {
        let msg = 'Server error (' + res.status + ')';
        try {
          const j = await res.json();
          if (j && j.error) msg = String(j.error);
        } catch (_) {
          try { const t = await res.text(); if (t) msg = t.slice(0, 300); } catch (_) {}
        }
        throw new Error(msg);
      }
      const out = await res.arrayBuffer();
      if (!looksLikeMp4(out)) throw new Error('Server menghasilkan file tidak valid. Server returned an invalid MP4.');
      const meta = decodeMeta(res.headers.get('X-Maceng-Meta'));
      const engine = res.headers.get('X-Maceng-Engine') || '';
      reply(source, origin, { maceng: 'server', type: 'done', id, output: out, meta, engine }, [out]);
    } catch (err) {
      reply(source, origin, { maceng: 'server', type: 'error', id, message: String(err && err.message || err) });
    } finally {
      active = false;
    }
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
