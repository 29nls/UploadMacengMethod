#!/usr/bin/env node
// Tests for src/webcodecs.js (clean-room iOS hardware encode path): demux,
// fake WebCodecs decode/encode, MP4 muxing, rotation, amve carry-over, HDR
// refusal, plus integration with the patcher's verification.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const results = [];
const record = (id, ok, detail) => results.push({ id, ok: !!ok, detail: detail || '' });

// ---- fixture builders --------------------------------------------------
function concat(parts) {
  let n = 0; for (const p of parts) n += p.length;
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function u32Bytes(v) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, false); return b; }
function box(type, ...parts) {
  const payload = concat(parts);
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}
function fullBox(type, version, flags, ...parts) {
  const h = new Uint8Array(4);
  h[0] = version; h[1] = (flags >>> 16) & 255; h[2] = (flags >>> 8) & 255; h[3] = flags & 255;
  return box(type, h, ...parts);
}
function pattern(n, seed) {
  const u = new Uint8Array(n);
  for (let i = 0; i < n; i++) u[i] = (i * 7 + seed) & 255;
  return u;
}
function setType(b, o, t) { for (let i = 0; i < 4; i++) b[o + i] = t.charCodeAt(i); }
function mvhdBox() {
  const p = new Uint8Array(96);
  const dv = new DataView(p.buffer);
  dv.setUint32(8, 1000, false);
  dv.setUint32(12, 1000, false);
  dv.setUint32(16, 0x10000, false);
  p[20] = 1;
  dv.setUint32(32, 0x10000, false); dv.setUint32(48, 0x10000, false); dv.setUint32(64, 0x40000000, false);
  dv.setUint32(92, 3, false);
  return fullBox('mvhd', 0, 0, p);
}
function tkhdBox(trackId, duration, width, height, rotation) {
  const p = new Uint8Array(80);
  const dv = new DataView(p.buffer);
  dv.setUint32(8, trackId, false);
  dv.setUint32(16, duration, false);
  if (rotation === 90) {
    dv.setUint32(36, 0, false); dv.setUint32(40, 0x10000, false);
    dv.setUint32(44, 0, false); dv.setInt32(48, -0x10000, false);
    dv.setUint32(52, 0, false); dv.setUint32(56, 0, false);
    dv.setUint32(64, 0x40000000, false);
  } else {
    dv.setUint32(36, 0x10000, false); dv.setUint32(52, 0x10000, false); dv.setUint32(64, 0x40000000, false);
  }
  dv.setUint32(72, Math.round(width * 65536), false);
  dv.setUint32(76, Math.round(height * 65536), false);
  return fullBox('tkhd', 0, 3, p);
}
function mdhdBox(timescale, duration) {
  const p = new Uint8Array(20);
  const dv = new DataView(p.buffer);
  dv.setUint32(8, timescale, false);
  dv.setUint32(12, duration, false);
  p[16] = 0x55; p[17] = 0xc4;
  return fullBox('mdhd', 0, 0, p);
}
function hdlrBox(handler) {
  const name = handler === 'vide' ? 'VideoHandler' : 'SoundHandler';
  const p = new Uint8Array(20 + name.length + 1);
  setType(p, 4, handler);
  for (let i = 0; i < name.length; i++) p[20 + i] = name.charCodeAt(i);
  return fullBox('hdlr', 0, 0, p);
}
function sttsBox(durations) {
  const runs = [];
  for (const d of durations) {
    const last = runs[runs.length - 1];
    if (last && last.delta === d) last.count++;
    else runs.push({ count: 1, delta: d });
  }
  const p = new Uint8Array(4 + runs.length * 8);
  const dv = new DataView(p.buffer);
  dv.setUint32(0, runs.length, false);
  runs.forEach((r, i) => { dv.setUint32(4 + i * 8, r.count, false); dv.setUint32(8 + i * 8, r.delta, false); });
  return fullBox('stts', 0, 0, p);
}
function stssBox(keys) {
  const p = new Uint8Array(4 + keys.length * 4);
  const dv = new DataView(p.buffer);
  dv.setUint32(0, keys.length, false);
  keys.forEach((k, i) => dv.setUint32(4 + i * 4, k, false));
  return fullBox('stss', 0, 0, p);
}
function stscBox(first, spc, count) {
  const p = new Uint8Array(4 + count * 12);
  const dv = new DataView(p.buffer);
  dv.setUint32(0, count, false);
  dv.setUint32(4, first, false); dv.setUint32(8, spc, false); dv.setUint32(12, 1, false);
  return fullBox('stsc', 0, 0, p);
}
function stszBox(sizes) {
  const p = new Uint8Array(8 + sizes.length * 4);
  const dv = new DataView(p.buffer);
  dv.setUint32(0, 0, false); dv.setUint32(4, sizes.length, false);
  sizes.forEach((s, i) => dv.setUint32(8 + i * 4, s, false));
  return fullBox('stsz', 0, 0, p);
}
function stcoBox(offsets) {
  const p = new Uint8Array(4 + offsets.length * 4);
  const dv = new DataView(p.buffer);
  dv.setUint32(0, offsets.length, false);
  offsets.forEach((v, i) => dv.setUint32(4 + i * 4, v, false));
  return fullBox('stco', 0, 0, p);
}
function visualHeader(w, h) {
  const p = new Uint8Array(78);
  const dv = new DataView(p.buffer);
  dv.setUint16(6, 1, false);
  dv.setUint16(24, w, false); dv.setUint16(26, h, false);
  dv.setUint32(28, 0x00480000, false); dv.setUint32(32, 0x00480000, false);
  dv.setUint16(40, 1, false);
  dv.setUint16(74, 0x0018, false); dv.setUint16(76, 0xffff, false);
  return p;
}
function audioHeader(channels, sampleRate) {
  const p = new Uint8Array(28);
  const dv = new DataView(p.buffer);
  dv.setUint16(6, 1, false);
  dv.setUint16(16, channels, false);
  dv.setUint16(18, 16, false);
  dv.setUint32(24, (sampleRate * 65536) >>> 0, false);
  return p;
}
function stsdBox(entry) { return fullBox('stsd', 0, 0, u32Bytes(1), entry); }

function buildSource({ rotation = 0, amve = null, withAudio = true } = {}) {
  const ftyp = box('ftyp', concat([new TextEncoder().encode('isom'), u32Bytes(512), new TextEncoder().encode('isom'), new TextEncoder().encode('iso2')]));
  const vSizes = [16, 16];
  const vData = [pattern(16, 11), pattern(16, 17)];
  const aSizes = [6, 6, 6, 6, 6, 6];
  const aData = aSizes.map((n, i) => pattern(n, 30 + i));
  const parts = [...vData];
  if (withAudio) parts.push(...aData);
  const media = concat(parts);
  const mdat = box('mdat', media);
  const base = ftyp.length + 8;
  const avcC = new Uint8Array([1, 0x64, 0, 0x2a, 0xff, 0xe1, 0, 2, 0x67, 0x64, 0, 0]);
  const vChildren = [visualHeader(320, 240), box('avcC', avcC)];
  if (amve) vChildren.push(box('amve', amve));
  const vEntry = box('avc1', ...vChildren);
  const vStbl = box('stbl',
    stsdBox(vEntry),
    sttsBox([3000, 3000]),
    stssBox([1]),
    stscBox(1, 2, 1),
    stszBox(vSizes),
    stcoBox([base]));
  const vTrak = box('trak',
    tkhdBox(1, 1000, 320, 240, rotation),
    box('mdia', mdhdBox(90000, 6000), hdlrBox('vide'), box('minf', vStbl)));
  const traks = [vTrak];
  if (withAudio) {
    const aEntry = box('mp4a', audioHeader(2, 48000));
    const aStbl = box('stbl',
      stsdBox(aEntry),
      sttsBox([1024, 1024, 1024, 1024, 1024, 1024]),
      stscBox(1, 6, 1),
      stszBox(aSizes),
      stcoBox([base + vSizes.reduce((a, b) => a + b, 0)]));
    traks.push(box('trak',
      tkhdBox(2, 1000, 0, 0, 0),
      box('mdia', mdhdBox(48000, 6144), hdlrBox('soun'), box('minf', aStbl))));
  }
  const moov = box('moov', mvhdBox(), ...traks);
  return { bytes: concat([ftyp, mdat, moov]), vData, aData, avcC, base };
}

function makeSandbox({ fakeWebCodecs = true } = {}) {
  const calls = { draw: [], encFrames: 0, desc: null };
  const desc = new Uint8Array([1, 0x64, 0x00, 0x2a, 0xff, 0xe1, 0, 2, 0x67, 0x64]);
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, TextEncoder, TextDecoder,
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15', maxTouchPoints: 5 },
    document: {
      createElement(tag) {
        if (tag !== 'canvas') throw new Error('unexpected element ' + tag);
        const canvas = { width: 0, height: 0 };
        canvas.getContext = () => ({
          save() {}, restore() {}, translate() {}, rotate() {},
          drawImage(src, x, y, w, h) { calls.draw.push({ w, h, ts: src.timestamp }); }
        });
        return canvas;
      }
    }
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  if (fakeWebCodecs) {
    sandbox.EncodedVideoChunk = class {
      constructor(init) { Object.assign(this, init); }
    };
    sandbox.VideoFrame = class {
      constructor(src, init) { this.timestamp = init.timestamp; this.duration = init.duration; this.src = src; }
      close() {}
    };
    sandbox.VideoDecoder = class {
      constructor(init) { this.output = init.output; this.error = init.error; this.decodeQueueSize = 0; this.state = 'unconfigured'; }
      static async isConfigSupported(cfg) { return { supported: true, config: cfg }; }
      configure(cfg) { this.cfg = cfg; this.state = 'configured'; }
      decode(chunk) {
        const frame = {
          timestamp: chunk.timestamp,
          duration: chunk.duration,
          displayWidth: 320,
          displayHeight: 240,
          codedWidth: 320,
          codedHeight: 240,
          close() {}
        };
        this.output(frame);
      }
      async flush() {}
      close() { this.state = 'closed'; }
    };
    sandbox.VideoEncoder = class {
      constructor(init) { this.outputCb = init.output; this.errorCb = init.error; this.encodeQueueSize = 0; this.state = 'unconfigured'; this.index = 0; }
      static async isConfigSupported(cfg) { return { supported: true, config: cfg }; }
      configure(cfg) { this.cfg = cfg; this.state = 'configured'; }
      encode(frame, opts) {
        calls.encFrames++;
        const idx = this.index++;
        const data = new Uint8Array(4 + idx);
        for (let i = 0; i < data.length; i++) data[i] = 0xa0 + i;
        const key = !!(opts && opts.keyFrame);
        const chunk = {
          type: key ? 'key' : 'delta',
          byteLength: data.length,
          timestamp: frame.timestamp,
          duration: frame.duration,
          copyTo(dst) { dst.set(data); }
        };
        const meta = idx === 0 ? { decoderConfig: { description: desc } } : {};
        this.outputCb(chunk, meta);
      }
      async flush() {}
      close() { this.state = 'closed'; }
    };
  }
  return { sandbox, calls, desc };
}
function loadWebCodecs(opts) {
  const { sandbox, calls, desc } = makeSandbox(opts);
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(path.join(ROOT, 'src/webcodecs.js'), 'utf8'), sandbox, { filename: 'src/webcodecs.js' });
  return { sandbox, WC: sandbox.MacengWebCodecs, calls, desc };
}
function loadPatcher() {
  const sandbox = { TextEncoder, console };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(path.join(ROOT, 'src/patcher.js'), 'utf8').split('{{VERSION}}').join('test'), sandbox, { filename: 'src/patcher.js' });
  return sandbox.MacengMp4Patcher;
}

function eqBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function run() {
  const P = loadPatcher();
  {
    const src = buildSource({ amve: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]) });
    const { WC, calls } = loadWebCodecs();
    const demuxed = WC.demux(src.bytes);
    record('1-demux-source',
      demuxed.video.width === 320 && demuxed.video.height === 240 && demuxed.video.rotation === 0
      && demuxed.video.codecString === 'avc1.64002a' && demuxed.video.samples.length === 2
      && demuxed.video.amve && eqBytes(demuxed.video.amve, Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]))
      && demuxed.audio && demuxed.audio.samples.length === 6 && demuxed.audio.timescale === 48000,
      'codec=' + demuxed.video.codecString + ' samples=' + demuxed.video.samples.length);
    const progress = [];
    const out = await WC.encode(src.bytes, {
      meta: { bitrate: 1_500_000, hdrMode: 'sdr' }, mode: 'auto',
      onProgress: (p) => progress.push(p)
    });
    record('2-encode-mux-valid',
      out && out.length > 0 && out[4] === 0x66 && out[5] === 0x74 && out[6] === 0x79 && out[7] === 0x70
      && calls.encFrames === 2 && progress.length >= 2 && progress[progress.length - 1] === 1,
      'len=' + (out && out.length) + ' frames=' + calls.encFrames + ' progress=' + JSON.stringify(progress));
    // Demux the muxed output and check bytes and amve carry-over.
    const m = WC.demux(out);
    const vBytes = m.video.samples.map((s) => out.subarray(s.offset, s.offset + s.size));
    record('3-mux-video-samples-and-amve',
      m.video.samples.length === 2 && vBytes[0][0] === 0xa0 && vBytes[1].length === 5
      && m.video.width === 320 && m.video.height === 240
      && m.video.amve && eqBytes(m.video.amve, Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8])),
      'v=' + m.video.samples.length + ' amve=' + !!(m.video.amve));
    const audioBytes = m.audio ? m.audio.samples.map((s) => out.subarray(s.offset, s.offset + s.size)) : [];
    const sameAudio = audioBytes.length === 6 && audioBytes.every((b, i) => eqBytes(b, src.aData[i]));
    record('4-mux-audio-passthrough', sameAudio, 'audio=' + audioBytes.length);
    const patched = P.processAndReport(out);
    const check = P._verifyDetailed(out, patched.bytes);
    record('5-patcher-accepts-muxed',
      check.ok === true && P.extractAmve(patched.bytes) !== null,
      'reason=' + check.reason + ' size=' + patched.bytes.length);
    const m2 = WC.demux(patched.bytes);
    const v2 = m2.video.samples.map((s) => patched.bytes.subarray(s.offset, s.offset + s.size));
    record('6-video-bytes-survive-patch',
      v2.length === 2 && eqBytes(v2[0], vBytes[0]) && eqBytes(v2[1], vBytes[1]),
      'samples=' + v2.length);
  }
  {
    const src = buildSource({ rotation: 90 });
    const { WC } = loadWebCodecs();
    const d = WC.demux(src.bytes);
    const out = await WC.encode(src.bytes, { meta: { bitrate: 1_000_000, hdrMode: 'sdr' } });
    const m = WC.demux(out);
    record('7-rotation-90-output-dimensions',
      d.video.rotation === 90 && m.video.rotation === 0 && m.video.width === 240 && m.video.height === 320,
      'sourceRot=' + d.video.rotation + ' out=' + m.video.width + 'x' + m.video.height + ' rot=' + m.video.rotation);
  }
  {
    const src = buildSource();
    const { WC } = loadWebCodecs();
    let msg = null;
    try { await WC.encode(src.bytes, { meta: { hdrMode: 'hlg' } }); } catch (e) { msg = e && e.message; }
    record('8-hdr-falls-back', !!msg && /HDR/i.test(msg), 'msg=' + msg);
    let msg2 = null;
    const srcNoAudio = buildSource({ withAudio: false });
    try {
      const out = await WC.encode(srcNoAudio.bytes, { meta: { hdrMode: 'sdr' } });
      const m = WC.demux(out);
      msg2 = m.audio ? 'has audio' : 'ok';
    } catch (e) { msg2 = 'threw:' + (e && e.message); }
    record('9-video-only-mux', msg2 === 'ok', 'result=' + msg2);
  }
  {
    const { WC } = loadWebCodecs({ fakeWebCodecs: false });
    record('10-unsupported-detection',
      WC.isSupported() === false && WC.prefersHardware() === false,
      'supported=' + WC.isSupported());
    const { WC: WC2 } = loadWebCodecs();
    record('11-ios-preference', WC2.prefersHardware() === true, 'prefers=' + WC2.prefersHardware());
  }
}

await run();
const failed = results.filter((r) => !r.ok);
const w = Math.max(4, ...results.map((r) => r.id.length));
console.log('\nSTATUS  ' + 'CASE'.padEnd(w + 2) + 'DETAIL');
for (const r of results) console.log((r.ok ? 'PASS' : 'FAIL').padEnd(8) + r.id.padEnd(w + 2) + r.detail);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
process.exitCode = failed.length ? 1 : 0;
