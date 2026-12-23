#!/usr/bin/env node
// UploadMacengMethod processing server.
// Run locally:  node server/server.mjs            (127.0.0.1:8787)
// On a VPS:     HOST=0.0.0.0 PORT=8787 MACENG_SERVER_TOKEN=secret node server/server.mjs
import { createServer } from 'node:http';
import { createWriteStream, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import {
  MAX_BYTES, processVideo, ffmpegAvailable, normalizeHdr,
} from './core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = '1.15.0';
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
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Maceng-Name',
    'Access-Control-Expose-Headers': 'X-Maceng-Meta, X-Maceng-Engine, X-Maceng-Mode, X-Maceng-Hdr, X-Maceng-Version',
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

async function handleProcess(req, res) {
  if (!authorized(req)) {
    sendJson(res, req, 401, { ok: false, error: 'Unauthorized. Token server tidak cocok.' });
    return;
  }
  const url = new URL(req.url, 'http://localhost');
  const mode = url.searchParams.get('mode') === 'hq' ? 'hq' : 'auto';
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
      limits: { maxUploadMB: MAX_MB },
      authRequired: !!TOKEN,
    });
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
