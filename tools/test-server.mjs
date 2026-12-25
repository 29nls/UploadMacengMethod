#!/usr/bin/env node
// End-to-end test for server/server.mjs + server/core.mjs.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.MACENG_SERVER_TOKEN = 'testtoken';

const { server } = await import('../server/server.mjs');
const Core = await import('../server/core.mjs');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('PASS  ' + name + (detail ? '  ' + detail : '')); }
  else { failed++; console.log('FAIL  ' + name + (detail ? '  ' + detail : '')); }
}

const dir = mkdtempSync(path.join(tmpdir(), 'maceng-test-'));
const src = path.join(dir, 'src.mp4');
const mkvSrc = path.join(dir, 'src.mkv');
const ff = Core.ffmpegPath();
const gen = spawnSync(ff, [
  '-y', '-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=0.5',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '64k', '-shortest', src,
], { encoding: 'utf8' });
if (gen.status !== 0) {
  console.error('fixture generation failed: ' + gen.stderr);
  process.exit(1);
}
const mkvGen = spawnSync(ff, [
  '-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-c', 'copy', mkvSrc,
], { encoding: 'utf8' });
if (mkvGen.status !== 0) {
  console.error('mkv fixture generation failed: ' + mkvGen.stderr);
  process.exit(1);
}
const aviSrc = path.join(dir, 'src.avi');
const aviGen = spawnSync(ff, [
  '-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-c:v', 'mpeg4', '-c:a', 'mp3', aviSrc,
], { encoding: 'utf8' });
if (aviGen.status !== 0) {
  console.error('avi fixture generation failed: ' + aviGen.stderr);
  process.exit(1);
}
const input = readFileSync(src);
const mkvInput = readFileSync(mkvSrc);
const aviInput = readFileSync(aviSrc);

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

async function processReq(mode, hdr, token, body = input, name = 'test.mp4', contentType = 'video/mp4') {
  const headers = { 'Content-Type': contentType };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(`${base}/api/process?mode=${mode}&hdr=${hdr}&name=${encodeURIComponent(name)}`, { method: 'POST', headers, body });
  const buf = Buffer.from(await res.arrayBuffer());
  let meta = null;
  const hm = res.headers.get('x-maceng-meta');
  if (hm) meta = JSON.parse(Buffer.from(hm, 'base64url').toString('utf8'));
  return { res, buf, meta, engine: res.headers.get('x-maceng-engine') };
}

try {
  const health = await fetch(base + '/health');
  const hj = await health.json();
  check('health', health.status === 200 && hj.ok === true && hj.features.patch === true && hj.features.reencode === true
      && Array.isArray(hj.formats) && hj.formats.includes('mkv'),
    `status=${health.status} features=${JSON.stringify(hj.features)} formats=${JSON.stringify(hj.formats)}`);
  const pkgVersion = JSON.parse(readFileSync(path.join(ROOT, 'server', 'package.json'), 'utf8')).version;
  check('health-version', hj.version === pkgVersion && hj.version !== '0.0.0',
    `health=${hj.version} package=${pkgVersion}`);

  check('mkv-detect', Core.isMatroska(mkvInput, '') === true && Core.isMatroska(input, 'test.mkv') === true && Core.isMatroska(input, 'test.mp4') === false,
    `magic=${Core.isMatroska(mkvInput, '')}`);

  const pre = await fetch(base + '/health', {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://upload.maceng.my.id',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Private-Network': 'true',
    },
  });
  check('cors-website', pre.status === 204
      && pre.headers.get('access-control-allow-origin') === 'https://upload.maceng.my.id'
      && pre.headers.get('access-control-allow-private-network') === 'true',
    `status=${pre.status} origin=${pre.headers.get('access-control-allow-origin')}`);

  const badPre = await fetch(base + '/health', {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://evil.example',
      'Access-Control-Request-Method': 'POST',
    },
  });
  check('cors-forbidden-preflight', badPre.status === 403
      && badPre.headers.get('access-control-allow-origin') === null,
    `status=${badPre.status} origin=${badPre.headers.get('access-control-allow-origin')}`);

  const badPost = await fetch(base + '/api/process?mode=auto&hdr=off&name=test.mp4', {
    method: 'POST',
    headers: { Origin: 'https://evil.example', 'Content-Type': 'video/mp4' },
    body: input,
  });
  check('cors-forbidden-post', badPost.status === 403
      && badPost.headers.get('access-control-allow-origin') === null,
    `status=${badPost.status} origin=${badPost.headers.get('access-control-allow-origin')}`);

  const unauth = await processReq('auto', 'off', '');
  check('auth-required', unauth.res.status === 401, `status=${unauth.res.status}`);

  const auto = await processReq('auto', 'off', 'testtoken');
  const ftyp = auto.buf.length > 8 && auto.buf.toString('latin1', 4, 8) === 'ftyp';
  check('auto-patch', auto.res.status === 200 && ftyp && auto.engine === 'faststart' && auto.meta && auto.meta.codec.startsWith('H.264 '),
    `status=${auto.res.status} engine=${auto.engine} len=${auto.buf.length} codec=${auto.meta && auto.meta.codec}`);

  const mkvAuto = await processReq('auto', 'off', 'testtoken', mkvInput, 'test.mkv', 'video/x-matroska');
  const mkvFtyp = mkvAuto.buf.length > 8 && mkvAuto.buf.toString('latin1', 4, 8) === 'ftyp';
  check('mkv-auto', mkvAuto.res.status === 200 && mkvFtyp && mkvAuto.engine === 'ffmpeg-mkv'
      && mkvAuto.meta && mkvAuto.meta.w === 160 && mkvAuto.meta.h === 90 && mkvAuto.meta.hasAudio === true,
    `status=${mkvAuto.res.status} engine=${mkvAuto.engine} dims=${mkvAuto.meta && mkvAuto.meta.w}x${mkvAuto.meta && mkvAuto.meta.h} audio=${mkvAuto.meta && mkvAuto.meta.hasAudio}`);

  const mkvHq = await processReq('hq', 'off', 'testtoken', mkvInput, 'test.mkv', 'video/x-matroska');
  check('mkv-hq', mkvHq.res.status === 200 && mkvHq.engine === 'ffmpeg-mkv-hq'
      && mkvHq.meta && mkvHq.meta.w === 160 && mkvHq.meta.h === 90 && mkvHq.meta.hasAudio === true,
    `status=${mkvHq.res.status} engine=${mkvHq.engine} dims=${mkvHq.meta && mkvHq.meta.w}x${mkvHq.meta && mkvHq.meta.h} audio=${mkvHq.meta && mkvHq.meta.hasAudio}`);

  const mkvHlg = await processReq('auto', 'hlg', 'testtoken', mkvInput, 'test.mkv', 'video/x-matroska');
  check('mkv-hdr-hlg', mkvHlg.res.status === 200 && mkvHlg.engine === 'ffmpeg-mkv-hdr-hlg'
      && mkvHlg.meta && mkvHlg.meta.hdr === 'HLG' && mkvHlg.meta.codec.startsWith('H.265 Main10'),
    `status=${mkvHlg.res.status} engine=${mkvHlg.engine} hdr=${mkvHlg.meta && mkvHlg.meta.hdr} codec=${mkvHlg.meta && mkvHlg.meta.codec}`);

  check('avi-detect', Core.sniffContainer(aviInput, '') === 'AVI' && Core.sniffContainer(aviInput, 'test.avi') === 'AVI'
      && Core.sniffContainer(input, '') === '', `sniff=${Core.sniffContainer(aviInput, '')}`);

  const aviAuto = await processReq('auto', 'off', 'testtoken', aviInput, 'test.avi', 'video/x-msvideo');
  const aviFtyp = aviAuto.buf.length > 8 && aviAuto.buf.toString('latin1', 4, 8) === 'ftyp';
  // AVI carries legacy codecs (mpeg4 here), so it is re-encoded, not copied.
  check('avi-auto', aviAuto.res.status === 200 && aviFtyp && aviAuto.engine === 'ffmpeg-avi-auto'
      && aviAuto.meta && aviAuto.meta.w === 160 && aviAuto.meta.h === 90,
    `status=${aviAuto.res.status} engine=${aviAuto.engine} dims=${aviAuto.meta && aviAuto.meta.w}x${aviAuto.meta && aviAuto.meta.h}`);

  const aviHq = await processReq('hq', 'off', 'testtoken', aviInput, 'test.avi', 'video/x-msvideo');
  check('avi-hq', aviHq.res.status === 200 && aviHq.engine === 'ffmpeg-avi-hq'
      && aviHq.meta && aviHq.meta.w === 160 && aviHq.meta.h === 90,
    `status=${aviHq.res.status} engine=${aviHq.engine}`);

  const aviSafe2 = await processReq('safe', 'off', 'testtoken', aviInput, 'test.avi', 'video/x-msvideo');
  check('avi-safe', aviSafe2.res.status === 200 && aviSafe2.engine === 'ffmpeg-avi-safe'
      && aviSafe2.meta && aviSafe2.meta.w === 160 && aviSafe2.meta.h === 90,
    `status=${aviSafe2.res.status} engine=${aviSafe2.engine}`);

  const hq = await processReq('hq', 'off', 'testtoken');
  check('hq-reencode', hq.res.status === 200 && hq.engine === 'ffmpeg-hq' && hq.meta && hq.meta.w === 160 && hq.meta.h === 90,
    `status=${hq.res.status} engine=${hq.engine} dims=${hq.meta && hq.meta.w}x${hq.meta && hq.meta.h}`);

  const safe = await processReq('safe', 'off', 'testtoken');
  check('safe-reencode', safe.res.status === 200 && safe.engine === 'ffmpeg-safe' && safe.meta && safe.meta.w === 160 && safe.meta.h === 90,
    `status=${safe.res.status} engine=${safe.engine} dims=${safe.meta && safe.meta.w}x${safe.meta && safe.meta.h}`);

  const safe2k = await processReq('safe2k', 'off', 'testtoken');
  check('safe2k-reencode', safe2k.res.status === 200 && safe2k.engine === 'ffmpeg-safe2k' && safe2k.meta && safe2k.meta.w === 160 && safe2k.meta.h === 90,
    `status=${safe2k.res.status} engine=${safe2k.engine} dims=${safe2k.meta && safe2k.meta.w}x${safe2k.meta && safe2k.meta.h}`);

  const safe4k = await processReq('safe4k', 'off', 'testtoken');
  check('safe4k-reencode', safe4k.res.status === 200 && safe4k.engine === 'ffmpeg-safe4k' && safe4k.meta && safe4k.meta.w === 160 && safe4k.meta.h === 90,
    `status=${safe4k.res.status} engine=${safe4k.engine} dims=${safe4k.meta && safe4k.meta.w}x${safe4k.meta && safe4k.meta.h}`);

  const hlg = await processReq('auto', 'hlg', 'testtoken');
  check('hdr-hlg', hlg.res.status === 200 && hlg.engine === 'ffmpeg-hdr-hlg' && hlg.meta && hlg.meta.hdr === 'HLG' && hlg.meta.codec.startsWith('H.265 Main10'),
    `status=${hlg.res.status} engine=${hlg.engine} hdr=${hlg.meta && hlg.meta.hdr} codec=${hlg.meta && hlg.meta.codec}`);

  // Mastering display colour volume SEI (payload type 137) must carry BT.2020
  // primaries matching the zscale output, not BT.709.
  function mdcvSei(bytes) {
    const b = Buffer.from(bytes);
    let found = -1;
    for (let i = 0; i + 30 < b.length; i++) {
      if (b[i] === 0x4e && b[i + 1] === 0x01 && b[i + 2] === 0x89) { found = i; break; }
    }
    if (found < 0) return null;
    const raw = [];
    for (let i = found + 2; i < Math.min(b.length, found + 80); i++) {
      if (raw.length >= 2 && raw[raw.length - 1] === 0 && raw[raw.length - 2] === 0 && b[i] === 3) continue;
      raw.push(b[i]);
    }
    let o = 2;
    const u16 = () => { const v = (raw[o] << 8) | raw[o + 1]; o += 2; return v; };
    const primaries = [[u16(), u16()], [u16(), u16()], [u16(), u16()]];
    const white = [u16(), u16()];
    return { primaries, white };
  }
  const hlgSei = mdcvSei(hlg.buf);
  check('hdr-hlg-mastering-bt2020',
    !!hlgSei
      && hlgSei.primaries[0][0] === 8500 && hlgSei.primaries[0][1] === 39850
      && hlgSei.primaries[1][0] === 6550 && hlgSei.primaries[1][1] === 2300
      && hlgSei.primaries[2][0] === 35400 && hlgSei.primaries[2][1] === 14600
      && hlgSei.white[0] === 15635 && hlgSei.white[1] === 16450,
    JSON.stringify(hlgSei));

  const dv = await processReq('auto', 'dv81', 'testtoken');
  check('hdr-dv81', dv.res.status === 200 && dv.engine === 'ffmpeg-hdr-dv81' && dv.meta && dv.meta.hdr === 'Dolby Vision',
    `status=${dv.res.status} engine=${dv.engine} hdr=${dv.meta && dv.meta.hdr}`);

  const outPath = path.join(dir, 'out.mp4');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(outPath, dv.buf);
  const dec = spawnSync(ff, ['-hide_banner', '-v', 'error', '-an', '-i', outPath, '-f', 'null', '-'], { encoding: 'utf8' });
  check('decode-dv81-output', dec.status === 0, dec.stderr ? dec.stderr.trim().slice(0, 120) : 'ok');

  // ---- TUS resumable upload -------------------------------------------------
  check('health-tus', hj.tus === true, `tus=${hj.tus}`);

  const meta = `name ${Buffer.from('tus.mp4').toString('base64')},mode ${Buffer.from('auto').toString('base64')},hdr ${Buffer.from('off').toString('base64')}`;
  const created = await fetch(`${base}/api/tus`, {
    method: 'POST',
    headers: { Authorization: 'Bearer testtoken', 'Tus-Resumable': '1.0.0', 'Upload-Length': String(input.length), 'Upload-Metadata': meta },
  });
  const loc = created.headers.get('location') || '';
  const sid = loc.replace(/^.*\/api\/tus\//, '');
  check('tus-create', created.status === 201 && !!sid && created.headers.get('upload-offset') === '0',
    `status=${created.status} loc=${loc}`);

  // Two chunks: the server must append and report the running offset.
  const half = Math.floor(input.length / 2);
  const p1 = await fetch(`${base}/api/tus/${sid}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer testtoken', 'Tus-Resumable': '1.0.0', 'Upload-Offset': '0', 'Content-Type': 'application/octet-stream' },
    body: input.subarray(0, half),
  });
  check('tus-patch-1', p1.status === 204 && Number(p1.headers.get('upload-offset')) === half,
    `status=${p1.status} offset=${p1.headers.get('upload-offset')}`);

  const head = await fetch(`${base}/api/tus/${sid}`, {
    method: 'HEAD',
    headers: { Authorization: 'Bearer testtoken', 'Tus-Resumable': '1.0.0' },
  });
  check('tus-head-offset', head.status === 200 && Number(head.headers.get('upload-offset')) === half
      && Number(head.headers.get('upload-length')) === input.length,
    `status=${head.status} offset=${head.headers.get('upload-offset')}`);

  const wrong = await fetch(`${base}/api/tus/${sid}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer testtoken', 'Tus-Resumable': '1.0.0', 'Upload-Offset': '0', 'Content-Type': 'application/octet-stream' },
    body: input.subarray(0, 10),
  });
  check('tus-offset-conflict', wrong.status === 409, `status=${wrong.status}`);

  const p2 = await fetch(`${base}/api/tus/${sid}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer testtoken', 'Tus-Resumable': '1.0.0', 'Upload-Offset': String(half), 'Content-Type': 'application/octet-stream' },
    body: input.subarray(half),
  });
  check('tus-patch-2', p2.status === 204 && Number(p2.headers.get('upload-offset')) === input.length,
    `status=${p2.status} offset=${p2.headers.get('upload-offset')}`);

  const fin = await fetch(`${base}/api/tus/${sid}/finish`, {
    method: 'POST',
    headers: { Authorization: 'Bearer testtoken', 'Content-Type': 'application/octet-stream' },
  });
  const finBuf = Buffer.from(await fin.arrayBuffer());
  const finMetaH = fin.headers.get('x-maceng-meta');
  const finMeta = finMetaH ? JSON.parse(Buffer.from(finMetaH, 'base64url').toString('utf8')) : null;
  check('tus-finish', fin.status === 200 && finBuf.length > 8 && finBuf.toString('latin1', 4, 8) === 'ftyp'
      && finMeta && finMeta.w === 160 && finMeta.h === 90,
    `status=${fin.status} len=${finBuf.length} dims=${finMeta && finMeta.w}x${finMeta && finMeta.h}`);

  const gone = await fetch(`${base}/api/tus/${sid}/finish`, {
    method: 'POST',
    headers: { Authorization: 'Bearer testtoken', 'Content-Type': 'application/octet-stream' },
  });
  check('tus-session-consumed', gone.status === 404, `status=${gone.status}`);

  // ---- TUS robustness -------------------------------------------------------
  // A PATCH that dies mid-stream must not leave its partial bytes in the file;
  // the retry then appends from the committed offset and the result decodes.
  {
    const c = await fetch(`${base}/api/tus`, {
      method: 'POST',
      headers: { Authorization: 'Bearer testtoken', 'Tus-Resumable': '1.0.0', 'Upload-Length': String(input.length), 'Upload-Metadata': meta },
    });
    const id2 = (c.headers.get('location') || '').replace(/^.*\/api\/tus\//, '');

    // Declare more bytes than we send, then abort the request: the server sees
    // a truncated body (client destroy) with part of the chunk already written.
    let aborted = false;
    try {
      const { request } = await import('node:http');
      await new Promise((resolve, reject) => {
        const req2 = request({
          host: '127.0.0.1', port, path: `/api/tus/${id2}`, method: 'PATCH',
          headers: {
            Authorization: 'Bearer testtoken', 'Tus-Resumable': '1.0.0',
            'Upload-Offset': '0', 'Content-Type': 'application/octet-stream',
            'Content-Length': String(half),
          },
        }, (res2) => { res2.resume(); });
        req2.on('error', reject);
        req2.write(input.subarray(0, 10));
        setTimeout(() => { req2.destroy(); aborted = true; resolve(); }, 60);
      });
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 100));

    const h2 = await fetch(`${base}/api/tus/${id2}`, { method: 'HEAD', headers: { Authorization: 'Bearer testtoken', 'Tus-Resumable': '1.0.0' } });
    const committed = Number(h2.headers.get('upload-offset'));
    check('tus-abort-keeps-offset', aborted && committed === 0, `aborted=${aborted} offset=${committed}`);

    // Retry from the committed offset: everything must land byte-exact.
    const r1 = await fetch(`${base}/api/tus/${id2}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer testtoken', 'Tus-Resumable': '1.0.0', 'Upload-Offset': String(committed), 'Content-Type': 'application/octet-stream' },
      body: input.subarray(committed),
    });
    check('tus-retry-full-body', r1.status === 204 && Number(r1.headers.get('upload-offset')) === input.length,
      `status=${r1.status} offset=${r1.headers.get('upload-offset')}`);

    const f2 = await fetch(`${base}/api/tus/${id2}/finish`, { method: 'POST', headers: { Authorization: 'Bearer testtoken', 'Content-Type': 'application/octet-stream' } });
    const b2 = Buffer.from(await f2.arrayBuffer());
    check('tus-retry-result-valid', f2.status === 200 && b2.length > 8 && b2.toString('latin1', 4, 8) === 'ftyp',
      `status=${f2.status} len=${b2.length}`);
  }

  // Missing Upload-Length must be rejected, not treated as a zero-byte file.
  {
    const bad = await fetch(`${base}/api/tus`, {
      method: 'POST',
      headers: { Authorization: 'Bearer testtoken', 'Tus-Resumable': '1.0.0', 'Upload-Metadata': meta },
    });
    check('tus-requires-length', bad.status === 400, `status=${bad.status}`);
  }

  // Two concurrent PATCHes: the second must be refused while the first writes.
  {
    const c = await fetch(`${base}/api/tus`, {
      method: 'POST',
      headers: { Authorization: 'Bearer testtoken', 'Tus-Resumable': '1.0.0', 'Upload-Length': String(input.length), 'Upload-Metadata': meta },
    });
    const id3 = (c.headers.get('location') || '').replace(/^.*\/api\/tus\//, '');
    const body = input.subarray(0, half);
    const p = (() => fetch(`${base}/api/tus/${id3}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer testtoken', 'Tus-Resumable': '1.0.0', 'Upload-Offset': '0', 'Content-Type': 'application/octet-stream' },
      body,
    }))();
    const q = await fetch(`${base}/api/tus/${id3}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer testtoken', 'Tus-Resumable': '1.0.0', 'Upload-Offset': '0', 'Content-Type': 'application/octet-stream' },
      body,
    });
    const pr = await p;
    check('tus-busy-guard', (q.status === 423 || q.status === 409) && pr.status === 204,
      `first=${pr.status} second=${q.status}`);
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
