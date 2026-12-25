#!/usr/bin/env node
// UploadMacengMethod processing server.
// Run locally:  node server/server.mjs            (127.0.0.1:8787)
// On a VPS:     HOST=0.0.0.0 PORT=8787 MACENG_SERVER_TOKEN=secret node server/server.mjs
import { createServer } from 'node:http';
import { createWriteStream, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import {
  MAX_BYTES, processVideo, ffmpegAvailable, normalizeHdr,
} from './core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// One version source for the server: server/package.json (bump it with the extension release).
const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'package.json'), 'utf8')).version || '0.0.0';
  } catch (_) {
    return '0.0.0';
  }
})();
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const MAX_MB = Math.round(MAX_BYTES / 1024 / 1024);

function readToken() {
  const fromEnv = process.env.MACENG_SERVER_TOKEN || process.env.TOKEN;
  if (fromEnv) return fromEnv;
  try {
    return readFileSync(path.join(ROOT, 'server', '.token'), 'utf8').trim();
  } catch (_) {
    return '';
  }
}
const TOKEN = readToken();

function allowedOrigin(origin) {
  if (!origin) return true;
  if (/^https:\/\/([a-z0-9-]+\.)*tiktok\.com$/i.test(origin)) return true;
  if (/^https:\/\/upload\.maceng\.my\.id$/i.test(origin)) return true;
  if (/^chrome-extension:\/\//i.test(origin)) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  const extra = String(process.env.MACENG_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return extra.includes(origin);
}

function corsHeaders(req) {
  const origin = req.headers.origin || '';
  const h = {
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Maceng-Name, Tus-Resumable, Upload-Length, Upload-Offset, Upload-Metadata',
    'Access-Control-Expose-Headers': 'X-Maceng-Meta, X-Maceng-Engine, X-Maceng-Mode, X-Maceng-Hdr, X-Maceng-Version, Tus-Resumable, Upload-Offset, Upload-Length, Location',
    'Access-Control-Max-Age': '600',
  };
  // No Origin (curl, same-origin, server-to-server): nothing to negotiate.
  // Unknown Origin gets no allow header, so the browser blocks the read.
  if (!origin || !allowedOrigin(origin)) return h;
  h['Access-Control-Allow-Origin'] = origin;
  h['Vary'] = 'Origin';
  if (String(req.headers['access-control-request-private-network'] || '').toLowerCase() === 'true') {
    h['Access-Control-Allow-Private-Network'] = 'true';
  }
  return h;
}

function sendJson(res, req, status, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, {
    ...corsHeaders(req),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function authorized(req) {
  if (!TOKEN) return true;
  const h = String(req.headers.authorization || '');
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return !!m && m[1] === TOKEN;
}

async function readBodyToFile(req, dest, maxBytes) {
  const declared = Number(req.headers['content-length'] || 0);
  if (declared && declared > maxBytes) {
    const err = new Error('Payload too large');
    err.status = 413;
    throw err;
  }
  let written = 0;
  const ws = createWriteStream(dest);
  try {
    await pipeline(req, async function* (source) {
      for await (const chunk of source) {
        written += chunk.length;
        if (written > maxBytes) {
          const err = new Error('Payload too large');
          err.status = 413;
          throw err;
        }
        yield chunk;
      }
    }, ws);
  } catch (err) {
    try { ws.destroy(); } catch (_) {}
    throw err;
  }
  return written;
}

// ---- TUS 1.0 resumable upload -------------------------------------------------
// One session = one temp file plus the metadata of the final /api/process call.
// Sessions live in memory; the bytes live on disk so a resumable upload of a
// multi-GB file never sits in RAM.
const tusSessions = new Map();
const TUS_PREFIX = '/api/tus/';

function newSessionId() {
  return randomUUID().replace(/-/g, '');
}

function sessionPath(id) {
  return path.join(tusTmpDir(), id + '.bin');
}

function tusTmpDir() {
  const dir = path.join(tmpdir(), 'maceng-tus');
  mkdirSync(dir, { recursive: true });
  return dir;
}

function sessionJson(s) {
  return {
    id: s.id,
    name: s.name,
    mode: s.mode,
    hdr: s.hdr,
    size: s.size,
    offset: s.offset,
    done: s.done,
  };
}

function readTusMeta(req) {
  // Upload-Metadata: "name <base64>,mode <base64>,hdr <base64>"
  const raw = String(req.headers['upload-metadata'] || '');
  const out = {};
  for (const part of raw.split(',')) {
    const [k, v] = part.trim().split(' ');
    if (!k) continue;
    if (!v) { out[k] = ''; continue; }
    try { out[k] = Buffer.from(v, 'base64').toString('utf8'); } catch (_) { out[k] = ''; }
  }
  return out;
}

async function handleTusCreate(req, res) {
  if (!authorized(req)) {
    sendJson(res, req, 401, { ok: false, error: 'Unauthorized. Token server tidak cocok.' });
    return;
  }
  const meta = readTusMeta(req);
  const rawLength = req.headers['upload-length'];
  // A missing Upload-Length is not "size 0": without it the session can never
  // reach done and every PATCH offset check becomes meaningless.
  if (rawLength === undefined || rawLength === '') {
    sendJson(res, req, 400, { ok: false, error: 'Upload-Length wajib. Upload-Length required.' });
    return;
  }
  const size = Number(rawLength);
  if (!Number.isFinite(size) || size < 0 || !Number.isInteger(size)) {
    sendJson(res, req, 400, { ok: false, error: 'Upload-Length tidak valid. Invalid Upload-Length.' });
    return;
  }
  if (size > MAX_BYTES) {
    sendJson(res, req, 413, { ok: false, error: `File melebihi batas server (max ${MAX_MB} MB).` });
    return;
  }
  const id = newSessionId();
  const s = {
    id,
    name: String(meta.name || 'video.mp4').slice(0, 260),
    mode: meta.mode === 'hq' ? 'hq' : meta.mode === 'safe' ? 'safe' : 'auto',
    hdr: normalizeHdr(meta.hdr || 'off'),
    size,
    offset: 0,
    done: false,
    busy: false,
    createdAt: Date.now(),
  };
  try { writeFileSync(sessionPath(id), Buffer.alloc(0)); } catch (err) {
    sendJson(res, req, 500, { ok: false, error: String(err && err.message || err) });
    return;
  }
  tusSessions.set(id, s);
  res.writeHead(201, {
    ...corsHeaders(req),
    'Tus-Resumable': '1.0.0',
    'Location': TUS_PREFIX + id,
    'Upload-Offset': '0',
    'Cache-Control': 'no-store',
  });
  res.end();
}

async function handleTusPatch(req, res, id) {
  if (!authorized(req)) {
    sendJson(res, req, 401, { ok: false, error: 'Unauthorized. Token server tidak cocok.' });
    return;
  }
  const s = tusSessions.get(id);
  if (!s) { sendJson(res, req, 404, { ok: false, error: 'Upload session tidak ditemukan.' }); return; }
  if (s.done) { sendJson(res, req, 409, { ok: false, error: 'Upload session sudah selesai.' }); return; }
  const offset = Number(req.headers['upload-offset']);
  if (!Number.isFinite(offset) || offset !== s.offset) {
    sendJson(res, req, 409, { ok: false, offset: s.offset, error: 'Upload-Offset tidak cocok.' });
    return;
  }
  const chunkLen = Number(req.headers['content-length'] || 0);
  if (chunkLen && s.offset + chunkLen > s.size) {
    sendJson(res, req, 413, { ok: false, error: 'Chunk melebihi Upload-Length.' });
    return;
  }
  // Two overlapping PATCHes would both pass the offset check and interleave
  // their bytes in the file. One writer per session at a time.
  if (s.busy) {
    sendJson(res, req, 423, { ok: false, offset: s.offset, error: 'Upload sesi sedang menulis. Session busy.' });
    return;
  }
  const file = sessionPath(id);
  s.busy = true;
  try {
    const written = await appendBodyToFile(req, file, s.size - s.offset);
    s.offset += written;
    if (s.offset === s.size) s.done = true;
    res.writeHead(204, {
      ...corsHeaders(req),
      'Tus-Resumable': '1.0.0',
      'Upload-Offset': String(s.offset),
      'Cache-Control': 'no-store',
    });
    res.end();
  } catch (err) {
    // The stream may have appended bytes before failing (aborted upload,
    // size cap). Those bytes are past the committed offset, so cut them off
    // — otherwise the next retry appends after them and the file is corrupt.
    try { truncateSync(file, s.offset); } catch (_) {}
    sendJson(res, req, err && err.status ? err.status : 500, { ok: false, error: String(err && err.message || err) });
  } finally {
    s.busy = false;
  }
}

async function handleTusHead(req, res, id) {
  if (!authorized(req)) { sendJson(res, req, 401, { ok: false, error: 'Unauthorized.' }); return; }
  const s = tusSessions.get(id);
  if (!s) { sendJson(res, req, 404, { ok: false, error: 'Upload session tidak ditemukan.' }); return; }
  res.writeHead(200, {
    ...corsHeaders(req),
    'Tus-Resumable': '1.0.0',
    'Upload-Length': String(s.size),
    'Upload-Offset': String(s.offset),
    'Cache-Control': 'no-store',
  });
  res.end();
}

// Process a finished TUS session: same pipeline as POST /api/process.
async function handleTusFinish(req, res, id) {
  if (!authorized(req)) { sendJson(res, req, 401, { ok: false, error: 'Unauthorized.' }); return; }
  const s = tusSessions.get(id);
  if (!s) { sendJson(res, req, 404, { ok: false, error: 'Upload session tidak ditemukan.' }); return; }
  if (!s.done) { sendJson(res, req, 409, { ok: false, offset: s.offset, error: 'Upload belum lengkap.' }); return; }
  const file = sessionPath(id);
  try {
    const input = readFileSync(file);
    if (!input.length) { sendJson(res, req, 400, { ok: false, error: 'File kosong. Empty file.' }); return; }
    const result = await processVideo(input, { mode: s.mode, hdr: s.hdr, name: s.name });
    const out = result.bytes;
    const metaJson = Buffer.from(JSON.stringify(result.meta || {})).toString('base64url');
    res.writeHead(200, {
      ...corsHeaders(req),
      'Content-Type': 'video/mp4',
      'Content-Length': out.length,
      'Cache-Control': 'no-store',
      'X-Maceng-Meta': metaJson,
      'X-Maceng-Engine': result.engine || 'faststart',
      'X-Maceng-Mode': result.mode || s.mode,
      'X-Maceng-Hdr': result.hdr || s.hdr,
      'X-Maceng-Version': VERSION,
    });
    res.end(out);
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    if (!res.headersSent) sendJson(res, req, status, { ok: false, error: String(err && err.message || err) });
    else try { res.end(); } catch (_) {}
  } finally {
    try { rmSync(file, { force: true }); } catch (_) {}
    tusSessions.delete(id);
  }
}

async function appendBodyToFile(req, dest, maxBytes) {
  let written = 0;
  const ws = createWriteStream(dest, { flags: 'a' });
  try {
    await pipeline(req, async function* (source) {
      for await (const chunk of source) {
        written += chunk.length;
        if (written > maxBytes) {
          const err = new Error('Payload too large');
          err.status = 413;
          throw err;
        }
        yield chunk;
      }
    }, ws);
  } catch (err) {
    try { ws.destroy(); } catch (_) {}
    throw err;
  }
  return written;
}

async function handleProcess(req, res) {
  if (!authorized(req)) {
    sendJson(res, req, 401, { ok: false, error: 'Unauthorized. Token server tidak cocok.' });
    return;
  }
  const url = new URL(req.url, 'http://localhost');
  const reqMode = url.searchParams.get('mode');
  const mode = reqMode === 'hq' ? 'hq' : reqMode === 'safe' ? 'safe' : 'auto';
  const hdr = normalizeHdr(url.searchParams.get('hdr') || 'off');
  const name = url.searchParams.get('name') || 'video.mp4';
  const dir = mkdtempSync(path.join(tmpdir(), 'maceng-upload-'));
  const temp = path.join(dir, 'input.bin');
  try {
    const size = await readBodyToFile(req, temp, MAX_BYTES);
    if (!size) {
      sendJson(res, req, 400, { ok: false, error: 'File kosong. Empty file.' });
      return;
    }
    const input = readFileSync(temp);
    const result = await processVideo(input, { mode, hdr, name });
    const out = result.bytes;
    const metaJson = Buffer.from(JSON.stringify(result.meta || {})).toString('base64url');
    res.writeHead(200, {
      ...corsHeaders(req),
      'Content-Type': 'video/mp4',
      'Content-Length': out.length,
      'Cache-Control': 'no-store',
      'X-Maceng-Meta': metaJson,
      'X-Maceng-Engine': result.engine || 'faststart',
      'X-Maceng-Mode': result.mode || mode,
      'X-Maceng-Hdr': result.hdr || hdr,
      'X-Maceng-Version': VERSION,
    });
    res.end(out);
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    const msg = status === 413
      ? `File melebihi batas server (max ${MAX_MB} MB). File exceeds server limit.`
      : String(err && err.message || err);
    if (!res.headersSent) sendJson(res, req, status, { ok: false, error: msg });
    else try { res.end(); } catch (_) {}
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  }
}

const server = createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  const origin = req.headers.origin || '';
  if (origin && !allowedOrigin(origin)) {
    sendJson(res, req, 403, { ok: false, error: 'Origin tidak diizinkan. Origin not allowed.' });
    return;
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(req));
    res.end();
    return;
  }
  if (req.method === 'GET' && url.pathname === '/health') {
    sendJson(res, req, 200, {
      ok: true,
      name: 'UploadMacengMethod',
      version: VERSION,
      engine: 'UploadMacengMethod',
      features: {
        patch: true,
        reencode: ffmpegAvailable(),
        hdr: ffmpegAvailable(),
        hdr10plus: ffmpegAvailable(),
        dolbyVision: ffmpegAvailable(),
      },
      formats: ['mp4', 'mov', 'mkv', 'avi', 'flv', 'wmv', 'mpeg', 'ts'],
      tus: true,
      limits: { maxUploadMB: MAX_MB },
      authRequired: !!TOKEN,
    });
    return;
  }
  if (url.pathname === '/api/tus' || url.pathname.startsWith(TUS_PREFIX)) {
    const rest = url.pathname === '/api/tus' ? '' : url.pathname.slice(TUS_PREFIX.length);
    const [id, action] = rest.split('/');
    const run = (fn) => fn().catch((err) => {
      if (!res.headersSent) sendJson(res, req, 500, { ok: false, error: String(err && err.message || err) });
      else try { res.end(); } catch (_) {}
    });
    if (req.method === 'POST' && !id) { run(() => handleTusCreate(req, res)); return; }
    if (req.method === 'PATCH' && id && !action) { run(() => handleTusPatch(req, res, id)); return; }
    if (req.method === 'HEAD' && id && !action) { run(() => handleTusHead(req, res, id)); return; }
    if (req.method === 'POST' && id && action === 'finish') { run(() => handleTusFinish(req, res, id)); return; }
    sendJson(res, req, 404, { ok: false, error: 'Not found' });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/process') {
    handleProcess(req, res).catch((err) => {
      if (!res.headersSent) sendJson(res, req, 500, { ok: false, error: String(err && err.message || err) });
      else try { res.end(); } catch (_) {}
    });
    return;
  }
  sendJson(res, req, 404, { ok: false, error: 'Not found' });
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(PORT, HOST, () => {
    console.log(`UploadMacengMethod server ${VERSION} on http://${HOST}:${PORT} (max ${MAX_MB} MB${TOKEN ? ', auth required' : ''})`);
    console.log(`ffmpeg: ${ffmpegAvailable() ? 'available' : 'missing'}`);
  });
}

export { server };
