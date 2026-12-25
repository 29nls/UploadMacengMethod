// Server-side UploadMacengMethod pipeline: FastStart patcher, metadata analysis,
// native FFmpeg re-encode, and HDR (HLG, HDR10+, Dolby Vision Profile 8.1/8.4).
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const MAX_BYTES = Number(process.env.MACENG_MAX_UPLOAD_MB || 512) * 1024 * 1024;
const SCALE_FILTER = "scale=w='if(gt(min(iw\\,ih)\\,1080)\\,if(gt(iw\\,ih)\\,trunc(iw*1080/ih/2)*2\\,1080)\\,trunc(iw/2)*2)':h='if(gt(min(iw\\,ih)\\,1080)\\,if(gt(iw\\,ih)\\,1080\\,trunc(ih*1080/iw/2)*2)\\,trunc(ih/2)*2)'";
const MAX_ENCODE_FPS = 60.001;
const MAX_BITRATE_KBPS = 15000;
const AUTO_MIN_BITRATE_KBPS = 1200;
const HQ_MIN_BITRATE_KBPS = 6000;
const DEFAULT_HQ_BITRATE_KBPS = 10000;
const DEFAULT_CRF = 20;
// TikTok-safe profiles: <=60 fps CFR, H.264 High at the profile level, AAC 192 kbps.
// Bitrate scales with pixel area from the 1080p window and is capped so a
// 10-minute post stays under the 4 GB Content Posting API limit.
const SAFE_FPS = 60;
const SAFE_AUDIO_KBPS = 192;
const SAFE_PROFILES = {
  safe: { shortEdge: 1080, level: '4.2', minKbps: 12000, maxKbps: 15000 },
  safe2k: { shortEdge: 1440, level: '5.1', minKbps: 20000, maxKbps: 26000 },
  safe4k: { shortEdge: 2160, level: '5.2', minKbps: 40000, maxKbps: 52000 },
};
function isSafeMode(mode) { return Object.prototype.hasOwnProperty.call(SAFE_PROFILES, mode); }
function safeProfile(mode) { return isSafeMode(mode) ? SAFE_PROFILES[mode] : SAFE_PROFILES.safe; }
function scaleFilter(shortEdge) {
  const e = Math.round(shortEdge) || 1080;
  return `scale=w='if(gt(min(iw\\,ih)\\,${e})\\,if(gt(iw\\,ih)\\,trunc(iw*${e}/ih/2)*2\\,${e})\\,trunc(iw/2)*2)':h='if(gt(min(iw\\,ih)\\,${e})\\,if(gt(iw\\,ih)\\,${e}\\,trunc(ih*${e}/iw/2)*2)\\,trunc(ih/2)*2)'`;
}
const HDR_MODES = new Set(['off', 'hlg', 'hdr10plus', 'dv84', 'dv81']);

function loadCore() {
  if (!globalThis.window) globalThis.window = globalThis;
  for (const name of ['patcher.js', 'meta.js', 'hdr.js', 'hdr-meta.js', 'webcodecs.js']) {
    const key = name === 'patcher.js' ? 'MacengMp4Patcher'
      : name === 'meta.js' ? 'MacengMeta'
        : name === 'hdr.js' ? 'MacengHdr'
          : name === 'hdr-meta.js' ? 'MacengHdrMeta' : 'MacengWebCodecs';
    if (globalThis[key]) continue;
    const file = path.join(ROOT, 'src', name);
    vm.runInThisContext(readFileSync(file, 'utf8'), { filename: file });
  }
}

function ffmpegPath() {
  const candidates = [process.env.FFMPEG_PATH, path.join(ROOT, 'server', 'vendor', 'ffmpeg')];
  for (const c of candidates) if (c && existsSync(c)) return c;
  try {
    const p = require('ffmpeg-static');
    if (p && existsSync(p)) return p;
  } catch (_) {}
  return 'ffmpeg';
}

function ffmpegAvailable() {
  try {
    const r = spawnSync(ffmpegPath(), ['-version'], { encoding: 'utf8', timeout: 10000 });
    return r.status === 0;
  } catch (_) { return false; }
}

function normalizeMode(mode) { return mode === 'hq' ? 'hq' : isSafeMode(mode) ? mode : 'auto'; }

function normalizeHdr(hdr) {
  const m = String(hdr || 'off').toLowerCase();
  if (m === 'hdr10+' || m === 'hdr10') return 'hdr10plus';
  if (m === 'dv8.4' || m === 'dolby84') return 'dv84';
  if (m === 'dv8.1' || m === 'dolby81') return 'dv81';
  return HDR_MODES.has(m) ? m : 'off';
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    encoding: opts.encoding === 'buffer' ? undefined : 'utf8',
    maxBuffer: opts.maxBuffer || 64 * 1024 * 1024,
    timeout: opts.timeout || 60 * 60 * 1000,
  });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    const stderr = r.stderr ? String(r.stderr).trim().split('\n').slice(-4).join(' | ') : '';
    throw new Error(`${path.basename(cmd)} gagal (exit ${r.status})${stderr ? ': ' + stderr : ''}`);
  }
  return r;
}

function analyze(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const M = globalThis.MacengMeta;
  try { return M.analyze ? M.analyze(u8) : M.parse(u8); }
  catch (_) { return M.parse(u8); }
}

function patch(bytes, opts) {
  const P = globalThis.MacengMp4Patcher;
  if (!P || typeof P.processAndReport !== 'function') throw new Error('Patcher tidak tersedia di server.');
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return P.processAndReport(u8, opts);
}

function fpsArg(meta, mode) {
  if (isSafeMode(mode)) {
    if (meta && meta.fps > MAX_ENCODE_FPS) return SAFE_FPS + '/1';
    if (meta && meta.fpsNum > 0 && meta.fpsDen > 0) return Math.round(meta.fpsNum) + '/' + Math.round(meta.fpsDen);
    if (meta && meta.fps > 1) return String(Math.round(meta.fps * 1000) / 1000);
    return SAFE_FPS + '/1';
  }
  if (!meta || !(meta.fps > 1)) return null;
  if (meta.fps > MAX_ENCODE_FPS) return '60000/1001';
  if (meta.fpsNum > 0 && meta.fpsDen > 0) return Math.round(meta.fpsNum) + '/' + Math.round(meta.fpsDen);
  return String(Math.round(meta.fps * 1000) / 1000);
}

function safeGop(meta, mode) {
  const parts = String(fpsArg(meta, mode || 'safe')).split('/').map(Number);
  const fps = parts.length === 2 && parts[1] > 0 ? parts[0] / parts[1] : (parts[0] > 1 ? parts[0] : SAFE_FPS);
  return String(Math.max(2, Math.round(fps * 2)));
}

function targetBitrateKbps(meta, mode) {
  const src = meta && Number.isFinite(meta.bitrate) ? meta.bitrate : 0;
  if (isSafeMode(mode)) {
    const p = safeProfile(mode);
    const scaled = src > 0 ? Math.round((src * 0.877) / 1000) : p.minKbps;
    return Math.max(p.minKbps, Math.min(p.maxKbps, scaled));
  }
  if (!(src > 0)) return mode === 'hq' ? DEFAULT_HQ_BITRATE_KBPS : 0;
  const scaled = Math.round((src * 0.877) / 1000);
  const floor = mode === 'hq' ? HQ_MIN_BITRATE_KBPS : AUTO_MIN_BITRATE_KBPS;
  return Math.max(floor, Math.min(MAX_BITRATE_KBPS, scaled));
}

function x264Args(meta, mode, input, output) {
  const m = normalizeMode(mode);
  const p = safeProfile(m);
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', input,
    '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', '-vf', isSafeMode(m) ? scaleFilter(p.shortEdge) : SCALE_FILTER];
  const fps = fpsArg(meta, m);
  if (fps) args.push('-r', fps);
  const kbps = targetBitrateKbps(meta, m);
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-level', isSafeMode(m) ? p.level : '4.2', '-pix_fmt', 'yuv420p');
  if (kbps > 0) args.push('-b:v', kbps + 'k');
  else args.push('-crf', String(DEFAULT_CRF));
  if (isSafeMode(m)) args.push('-g', safeGop(meta, m));
  const hdrMode = isSafeMode(m) ? 'sdr' : (meta && meta.hdrMode ? meta.hdrMode : 'sdr');
  if (hdrMode === 'hlg') args.push('-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc');
  else if (hdrMode === 'pq' || hdrMode === 'dv') args.push('-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc');
  else args.push('-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709');
  args.push('-color_range', 'tv', '-c:a', 'aac', '-b:a', isSafeMode(m) ? SAFE_AUDIO_KBPS + 'k' : '128k', '-ac', '2',
    '-map_metadata', '-1', '-map_chapters', '-1', '-f', 'mp4', output);
  return args;
}

function hdrTransfer(mode) {
  return mode === 'hlg' || mode === 'dv84' ? 'arib-std-b67' : 'smpte2084';
}
function hdrZscaleFilter(mode) {
  const transfer = hdrTransfer(mode);
  return `${SCALE_FILTER},zscale=primariesin=bt709:transferin=bt709:matrixin=bt709:rangein=limited:primaries=bt2020:transfer=${transfer}:matrix=bt2020nc:range=limited,format=yuv420p10le`;
}
function x265Args(meta, mode, output, encodeMode) {
  const em = normalizeMode(encodeMode);
  const transfer = hdrTransfer(mode);
  const params = [
    'aud=1', 'bframes=0', 'log-level=error', 'colorprim=bt2020', `transfer=${transfer}`, 'colormatrix=bt2020nc', 'range=limited',
    'master-display=G(8500,39850)B(6550,2300)R(35400,14600)WP(15635,16450)L(10000000,1)',
    'max-cll=1000,400',
  ];
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', meta.__input,
    '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', '-vf', hdrZscaleFilter(mode)];
  const fps = fpsArg(meta, em);
  if (fps) args.push('-r', fps);
  const kbps = targetBitrateKbps(meta, em);
  args.push('-c:v', 'libx265', '-preset', 'medium', '-pix_fmt', 'yuv420p10le');
  if (kbps > 0) args.push('-b:v', kbps + 'k');
  else args.push('-crf', String(DEFAULT_CRF));
  args.push('-color_primaries', 'bt2020', '-color_trc', transfer, '-colorspace', 'bt2020nc', '-color_range', 'tv');
  args.push('-x265-params', params.join(':'));
  args.push('-c:a', 'aac', '-b:a', isSafeMode(em) ? SAFE_AUDIO_KBPS + 'k' : '128k', '-ac', '2', '-map_metadata', '-1', '-map_chapters', '-1', '-f', 'mp4', output);
  return args;
}

function sampleHdr10PlusPayload(input, hdrMode, tmp) {
  const H = globalThis.MacengHdr;
  const HM = globalThis.MacengHdrMeta;
  const w = 160, h = 90;
  const r = spawnSync(ffmpegPath(), ['-v', 'error', '-i', input, '-vf', 'fps=1,scale=' + w + ':' + h, '-frames:v', '6', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 16 * 1024 * 1024, timeout: 60000 });
  if (r.status !== 0 || !r.stdout || !r.stdout.length) throw new Error('Gagal mengambil sampel frame untuk HDR10+.', { cause: new Error(String(r.stderr || '')) });
  const frameBytes = w * h * 4;
  const frames = Math.max(1, Math.floor(r.stdout.length / frameBytes));
  const total = { maxscl: [0, 0, 0], averageMaxrgb: 0, percentiles: H.HDR10PLUS_J.map((j) => ({ percentage: j, value: 0 })), fractionBrightPixels: 0 };
  for (let f = 0; f < frames; f++) {
    const rgba = new Uint8Array(r.stdout.buffer, r.stdout.byteOffset + f * frameBytes, frameBytes);
    const converted = H.convertRgbaToI420P10(rgba, w, h, hdrMode);
    const s = H.statsFromPlanes(converted, w, h, 4);
    for (let i = 0; i < 3; i++) total.maxscl[i] += (s.maxscl && s.maxscl[i] || 0) / frames;
    total.averageMaxrgb += (s.averageMaxrgb || 0) / frames;
    if (Array.isArray(s.percentiles)) {
      for (let i = 0; i < total.percentiles.length; i++) total.percentiles[i].value += ((s.percentiles[i] && s.percentiles[i].value) || 0) / frames;
    }
  }
  total.averageMaxrgb = Math.round(total.averageMaxrgb);
  total.maxscl = total.maxscl.map((v) => Math.round(v));
  total.percentiles = total.percentiles.map((p) => ({ percentage: p.percentage, value: Math.round(p.value) }));
  return HM.buildHdr10PlusPayload(total);
}

async function hdrEncode(input, meta, hdrMode, opts) {
  if (!ffmpegAvailable()) throw new Error('FFmpeg native tidak tersedia di server.');
  const W = globalThis.MacengWebCodecs;
  const HM = globalThis.MacengHdrMeta;
  if (!W || !W.demux || !W._internals || !W._internals.muxMp4) throw new Error('WebCodecs muxer tidak tersedia di server.');
  const dir = mkdtempSync(path.join(tmpdir(), 'maceng-hdr-'));
  try {
    const inPath = path.join(dir, 'input' + (opts.ext || '.mp4'));
    const encPath = path.join(dir, 'encoded.mp4');
    writeFileSync(inPath, input);
    meta.__input = inPath;
    const args = x265Args(meta, hdrMode, encPath, opts.mode);
    run(ffmpegPath(), args, { timeout: 60 * 60 * 1000 });
    const encoded = readFileSync(encPath);
    const demuxed = W.demux(encoded);
    const v = demuxed.video;
    const widths = v.width, heights = v.height;
    const targetFps = meta.fps && meta.fps > 0 ? meta.fps : (v.fps || 30);
    const timescale = v.timescale || 90000;
    let sei = null;
    if (hdrMode === 'hdr10plus') sei = HM.buildHdr10PlusSei(sampleHdr10PlusPayload(inPath, hdrMode, dir));
    const rpu = hdrMode === 'dv81' || hdrMode === 'dv84' ? HM.dvRpu(hdrMode, 'mid') : null;
    const chunks = v.samples.map((s) => {
      let data = Buffer.from(encoded.subarray(s.offset, s.offset + s.size));
      if (sei) data = Buffer.from(HM.injectNal(data, { sei }, 4));
      else if (rpu) data = Buffer.from(HM.injectNal(data, { rpu }, 4));
      return {
        type: s.isKey ? 'key' : 'delta',
        isKey: !!s.isKey,
        timestampUs: Math.round((s.ptsTicks || s.dtsTicks || 0) * 1e6 / timescale),
        durationUs: Math.max(1000, Math.round((s.durTicks || 1) * 1e6 / timescale)),
        data,
      };
    });
    if (!chunks.length) throw new Error('Encode HDR tidak menghasilkan video.');
    const out = W._internals.muxMp4(demuxed, chunks, {
      width: widths, height: heights, avcC: v.description, targetFps,
      hdrMode,
    });
    const res = patch(Buffer.from(out));
    return Buffer.from(res.bytes);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  }
}

async function reencodeFile(input, meta, mode, opts) {
  if (!ffmpegAvailable()) throw new Error('FFmpeg native tidak tersedia di server.');
  const dir = mkdtempSync(path.join(tmpdir(), 'maceng-enc-'));
  try {
    const ext = opts.ext || '.mp4';
    const inPath = path.join(dir, 'input' + ext);
    const outPath = path.join(dir, 'encoded.mp4');
    writeFileSync(inPath, input);
    run(ffmpegPath(), x264Args(meta, mode, inPath, outPath), { timeout: 60 * 60 * 1000 });
    return readFileSync(outPath);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  }
}

function isMatroska(input, name) {
  return sniffContainer(input, name) === 'MKV';
}

// Containers the MP4 reader cannot parse. Returns {label, ext} or null for
// ISO-BMFF input (mp4/mov/3gp), which the normal path handles.
function sniffContainer(input, name) {
  const u = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (u.length >= 4 && u[0] === 0x1a && u[1] === 0x45 && u[2] === 0xdf && u[3] === 0xa3) return 'MKV';
  const t4 = (o) => String.fromCharCode(u[o], u[o + 1], u[o + 2], u[o + 3]);
  if (u.length >= 12) {
    if (t4(0) === 'RIFF' && t4(8) === 'AVI ') return 'AVI';
    if (u[0] === 0x46 && u[1] === 0x4c && u[2] === 0x56 && u[3] === 0x01) return 'FLV';
    if (u[0] === 0x30 && u[1] === 0x26 && u[2] === 0xb2 && u[3] === 0x75 && u[4] === 0x8e && u[5] === 0x66 && u[6] === 0xcf && u[7] === 0x11) return 'WMV';
    if (u[0] === 0x47 && u.length > 188 && u[188] === 0x47) return 'MPEG-TS';
    if (u[0] === 0x00 && u[1] === 0x00 && u[2] === 0x01 && u[3] === 0xba) return 'MPEG';
  }
  const m = /\.(mkv|webm|avi|flv|wmv|asf|mpeg|mpg|ts)$/i.exec(String(name || ''));
  if (m) return m[1].toUpperCase();
  return '';
}

function mkvInfoFromStderr(text) {
  const s = String(text || '');
  const out = {};
  const bitrate = /Duration:.*?bitrate:\s*(\d+(?:\.\d+)?)\s*kb\/s/i.exec(s);
  if (bitrate) out.bitrate = Math.round(Number(bitrate[1]) * 1000);
  out.hasAudio = /Stream #\d+:\d+.*?: Audio:/i.test(s);
  const fps = /Stream #\d+:\d+.*?: Video:.*?(\d+(?:\.\d+)?)\s*fps/i.exec(s);
  if (fps) out.fps = Number(fps[1]);
  return out;
}

function probeContainer(input, container) {
  if (!ffmpegAvailable()) throw new Error('FFmpeg native tidak tersedia di server.');
  const dir = mkdtempSync(path.join(tmpdir(), 'maceng-probe-'));
  try {
    const inPath = path.join(dir, 'input.' + (container === 'MPEG-TS' ? 'ts' : container.toLowerCase()));
    const probePath = path.join(dir, 'probe.mp4');
    writeFileSync(inPath, input);
    const ff = ffmpegPath();
    const common = ['-y', '-hide_banner', '-loglevel', 'info', '-i', inPath,
      '-map', '0:v:0', '-an', '-sn', '-dn', '-frames:v', '1'];
    let r = spawnSync(ff, [...common, '-c:v', 'copy', '-f', 'mp4', probePath], { encoding: 'utf8', timeout: 60000 });
    let infoText = String(r.stderr || '');
    if (r.error || r.status !== 0 || !existsSync(probePath)) {
      r = spawnSync(ff, [...common, '-vf', SCALE_FILTER, '-c:v', 'libx264', '-preset', 'ultrafast',
        '-pix_fmt', 'yuv420p', '-f', 'mp4', probePath], { encoding: 'utf8', timeout: 120000 });
      if (r.error || r.status !== 0 || !existsSync(probePath)) {
        const stderr = String(r.stderr || '').trim().split('\n').slice(-4).join(' | ');
        throw new Error('MKV tidak bisa dibaca FFmpeg' + (stderr ? ': ' + stderr : '.'));
      }
    }
    const meta = analyze(readFileSync(probePath));
    const info = mkvInfoFromStderr(infoText);
    if (info.bitrate > 0) meta.bitrate = info.bitrate;
    if (!(meta.fps > 0) && info.fps > 0) meta.fps = info.fps;
    meta.hasAudio = !!info.hasAudio;
    meta.container = container;
    return meta;
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  }
}

// Copy-only remux is only safe for Matroska/WebM, whose video is usually
// H.264/HEVC. AVI/FLV/WMV/MPEG carry legacy codecs (mpeg4, flv1, wmv3) that
// TikTok will not accept, so those go through the re-encode path instead.
function remuxContainer(input, container) {
  if (container !== 'MKV') throw new Error('Container ' + container + ' membutuhkan encode ulang. Needs re-encode.');
  if (!ffmpegAvailable()) throw new Error('FFmpeg native tidak tersedia di server.');
  const dir = mkdtempSync(path.join(tmpdir(), 'maceng-remux-'));
  try {
    const inPath = path.join(dir, 'input.' + (container === 'MPEG-TS' ? 'ts' : container.toLowerCase()));
    const outPath = path.join(dir, 'output.mp4');
    writeFileSync(inPath, input);
    run(ffmpegPath(), [
      '-y', '-hide_banner', '-loglevel', 'error', '-i', inPath,
      '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
      '-map_metadata', '-1', '-map_chapters', '-1',
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
      '-movflags', '+faststart', '-f', 'mp4', outPath,
    ], { timeout: 60 * 60 * 1000 });
    return readFileSync(outPath);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  }
}

async function processContainer(input, meta, container, opts) {
  const mode = normalizeMode(opts.mode);
  const hdrMode = normalizeHdr(opts.hdr);
  const ext = container === 'MPEG-TS' ? '.ts' : '.' + container.toLowerCase();
  const label = container === 'MPEG-TS' ? 'mpegts' : container.toLowerCase();
  if (hdrMode !== 'off') {
    if (meta.hdrMode && meta.hdrMode !== 'sdr') {
      throw new Error('Sumber sudah HDR (' + meta.hdrMode + '); konversi HDR hanya untuk sumber SDR. Source video is already HDR; choose HDR Off to keep the original.');
    }
    const bytes = await hdrEncode(input, { ...meta }, hdrMode, { ...opts, ext });
    return { bytes, meta: analyze(bytes), engine: 'ffmpeg-' + label + '-hdr-' + hdrMode, mode, hdr: hdrMode };
  }
  if (mode === 'hq' || isSafeMode(mode)) {
    try {
      const encoded = await reencodeFile(input, meta, mode, { ...opts, ext });
      const res = patch(encoded);
      const out = Buffer.from(res.bytes);
      return { bytes: out, meta: analyze(out), engine: 'ffmpeg-' + label + '-' + mode, mode, hdr: 'off' };
    } catch (encErr) {
      try {
        const remuxed = remuxContainer(input, container);
        const res = patch(remuxed);
        const out = Buffer.from(res.bytes);
        return { bytes: out, meta: analyze(out), engine: 'ffmpeg-' + label + '-faststart', mode, hdr: 'off', warning: String(encErr.message || encErr) };
      } catch (_) { throw encErr; }
    }
  }
  try {
    const remuxed = remuxContainer(input, container);
    const res = patch(remuxed);
    const out = Buffer.from(res.bytes);
    return { bytes: out, meta: analyze(out), engine: 'ffmpeg-' + label, mode, hdr: 'off' };
  } catch (remuxErr) {
    const encoded = await reencodeFile(input, meta, 'auto', { ...opts, ext });
    const res = patch(encoded);
    const out = Buffer.from(res.bytes);
    return { bytes: out, meta: analyze(out), engine: 'ffmpeg-' + label + '-auto', mode, hdr: 'off', warning: String(remuxErr.message || remuxErr) };
  }
}

async function processVideo(inputBuf, opts = {}) {
  loadCore();
  if (!inputBuf || !inputBuf.length) throw new Error('File kosong. Empty file.');
  if (inputBuf.length > MAX_BYTES) throw new Error('File terlalu besar untuk server. File too large for server (max ' + Math.round(MAX_BYTES / 1024 / 1024) + ' MB).');
  const mode = normalizeMode(opts.mode);
  const hdrMode = normalizeHdr(opts.hdr);
  const input = Buffer.isBuffer(inputBuf) ? inputBuf : Buffer.from(inputBuf);
  const container = sniffContainer(input, opts.name);
  if (container) {
    const meta = probeContainer(input, container);
    return processContainer(input, meta, container, { ...opts, mode, hdr: hdrMode });
  }
  const meta = analyze(input);
  const ext = meta.container === 'MOV' ? '.mov' : '.mp4';

  if (hdrMode !== 'off') {
    if (meta.hdrMode && meta.hdrMode !== 'sdr') {
      throw new Error('Sumber sudah HDR (' + meta.hdrMode + '); konversi HDR hanya untuk sumber SDR. Source video is already HDR; choose HDR Off to keep the original.');
    }
    const bytes = await hdrEncode(input, { ...meta }, hdrMode, { ...opts, ext });
    const outMeta = analyze(bytes);
    return { bytes, meta: outMeta, engine: 'ffmpeg-hdr-' + hdrMode, mode, hdr: hdrMode };
  }

  if (mode === 'hq' || isSafeMode(mode)) {
    try {
      const encoded = await reencodeFile(input, meta, mode, { ...opts, ext });
      const res = patch(encoded);
      const out = Buffer.from(res.bytes);
      return { bytes: out, meta: analyze(out), engine: mode === 'hq' ? 'ffmpeg-hq' : 'ffmpeg-' + mode, mode, hdr: 'off' };
    } catch (encErr) {
      try {
        const res = patch(input);
        const out = Buffer.from(res.bytes);
        return { bytes: out, meta: analyze(out), engine: 'faststart-fallback', mode, hdr: 'off', warning: String(encErr.message || encErr) };
      } catch (_) { throw encErr; }
    }
  }

  try {
    const res = patch(input);
    const out = Buffer.from(res.bytes);
    return { bytes: out, meta: analyze(out), engine: 'faststart', mode, hdr: 'off' };
  } catch (patchErr) {
    const encoded = await reencodeFile(input, meta, 'auto', { ...opts, ext });
    const res = patch(encoded);
    const out = Buffer.from(res.bytes);
    return { bytes: out, meta: analyze(out), engine: 'ffmpeg-auto', mode, hdr: 'off', warning: String(patchErr.message || patchErr) };
  }
}

export {
  MAX_BYTES, loadCore, analyze, patch, processVideo,
  ffmpegAvailable, ffmpegPath, normalizeHdr, normalizeMode, isMatroska, sniffContainer,
  SAFE_PROFILES, isSafeMode,
};
