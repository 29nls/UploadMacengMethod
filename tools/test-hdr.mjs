#!/usr/bin/env node
// Tests for src/hdr.js and src/hdr-meta.js: SDR-to-HDR color math, I420P10
// packing, HDR10+ ST 2094-40 payload/SEI, ISO-BMFF HDR/DV boxes, DV RPU
// templates, and HEVC NAL metadata injection.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const record = (id, ok, detail) => results.push({ id, ok: !!ok, detail: detail || '' });

function loadModules() {
  const sandbox = {
    console, setTimeout, clearTimeout, TextEncoder, TextDecoder,
    atob: globalThis.atob, btoa: globalThis.btoa,
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(path.join(ROOT, 'src/hdr.js'), 'utf8'), sandbox, { filename: 'src/hdr.js' });
  vm.runInContext(readFileSync(path.join(ROOT, 'src/hdr-meta.js'), 'utf8'), sandbox, { filename: 'src/hdr-meta.js' });
  return { H: sandbox.MacengHdr, HM: sandbox.MacengHdrMeta, sandbox };
}
function eqBytes(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function ascii(b, o, n) {
  let s = '';
  for (let i = 0; i < n; i++) s += String.fromCharCode(b[o + i]);
  return s;
}
function boxInfo(bytes, offset) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
  const size = dv.getUint32(0, false);
  return { size, type: ascii(bytes, offset + 4, 4), end: offset + size };
}
function childBoxes(bytes, parent) {
  const out = [];
  let o = parent + 8;
  while (o + 8 <= bytes.length) {
    const info = boxInfo(bytes, o);
    if (info.size < 8 || o + info.size > bytes.length) break;
    out.push({ ...info, offset: o, payload: o + 8 });
    o = info.end;
  }
  return out;
}
class BitReader {
  constructor(bytes) { this.bytes = bytes; this.pos = 0; }
  u(n) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const bit = (this.bytes[this.pos >> 3] >> (7 - (this.pos & 7))) & 1;
      this.pos++;
      v = (v << 1) | bit;
    }
    return v >>> 0;
  }
}
function parseHdr10Plus(payload) {
  const r = new BitReader(payload.subarray(6));
  const out = {};
  out.version = r.u(8);
  out.windows = r.u(2);
  out.targetPeak = r.u(27);
  out.targetGrid = r.u(1);
  out.maxscl = [r.u(17), r.u(17), r.u(17)];
  out.avg = r.u(17);
  const n = r.u(4);
  out.percentiles = [];
  for (let i = 0; i < n; i++) out.percentiles.push({ percentage: r.u(7), value: r.u(17) });
  out.fbp = r.u(10);
  out.masterGrid = r.u(1);
  out.toneMap = r.u(1);
  out.satMap = r.u(1);
  return out;
}
function nalHeaders(sample) {
  // length-prefixed HEVC NAL units -> [{ type, bytes }]
  const dv = new DataView(sample.buffer, sample.byteOffset, sample.byteLength);
  const out = [];
  let p = 0;
  while (p + 4 <= sample.length) {
    const len = dv.getUint32(p, false);
    if (len < 2 || p + 4 + len > sample.length) throw new Error('bad nal');
    const nal = sample.subarray(p + 4, p + 4 + len);
    out.push({ type: (nal[0] >> 1) & 0x3f, nal });
    p += 4 + len;
  }
  return out;
}
function hevcNal(type, payload) {
  const h = new Uint8Array([(type << 1) & 0x7e, 1]);
  return new Uint8Array([...h, ...payload]);
}
function concatBytes(parts) {
  let n = 0; for (const p of parts) n += p.length;
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function u32Bytes(v) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, false); return b; }
function makeBox(type, ...parts) {
  const payload = concatBytes(parts);
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i) & 0xff;
  out.set(payload, 8);
  return out;
}
function fullBox(type, version, flags, ...parts) {
  const h = new Uint8Array(4);
  h[0] = version; h[1] = (flags >>> 16) & 255; h[2] = (flags >>> 8) & 255; h[3] = flags & 255;
  return makeBox(type, h, ...parts);
}
function buildVideoSource() {
  const ftyp = makeBox('ftyp', new TextEncoder().encode('isom'), u32Bytes(512), new TextEncoder().encode('isom'), new TextEncoder().encode('iso2'));
  const vSizes = [16, 16];
  const vData = [new Uint8Array(16).fill(0x11), new Uint8Array(16).fill(0x22)];
  const mdat = makeBox('mdat', concatBytes(vData));
  const base = ftyp.length + 8;
  const avcC = new Uint8Array([1, 0x64, 0, 0x2a, 0xff, 0xe1, 0, 2, 0x67, 0x64, 0, 0]);
  const vh = new Uint8Array(78);
  const vdv = new DataView(vh.buffer);
  vdv.setUint16(6, 1, false); vdv.setUint16(24, 320, false); vdv.setUint16(26, 240, false);
  vdv.setUint32(28, 0x00480000, false); vdv.setUint32(32, 0x00480000, false);
  vdv.setUint16(40, 1, false); vdv.setUint16(74, 0x0018, false); vdv.setUint16(76, 0xffff, false);
  const vEntry = makeBox('avc1', vh, makeBox('avcC', avcC));
  const stts = fullBox('stts', 0, 0, u32Bytes(1), u32Bytes(2), u32Bytes(3000));
  const stss = fullBox('stss', 0, 0, u32Bytes(1), u32Bytes(1));
  const stsc = fullBox('stsc', 0, 0, u32Bytes(1), u32Bytes(1), u32Bytes(2), u32Bytes(1));
  const stsz = fullBox('stsz', 0, 0, u32Bytes(0), u32Bytes(2), u32Bytes(16), u32Bytes(16));
  const stco = fullBox('stco', 0, 0, u32Bytes(1), u32Bytes(base));
  const stbl = makeBox('stbl', fullBox('stsd', 0, 0, u32Bytes(1), vEntry), stts, stss, stsc, stsz, stco);
  const tkhd = fullBox('tkhd', 0, 3, (() => {
    const p = new Uint8Array(80); const d = new DataView(p.buffer);
    d.setUint32(8, 1, false); d.setUint32(16, 1000, false);
    d.setUint32(36, 0x10000, false); d.setUint32(52, 0x10000, false); d.setUint32(64, 0x40000000, false);
    d.setUint32(72, 320 * 65536, false); d.setUint32(76, 240 * 65536, false);
    return p;
  })());
  const mdhd = fullBox('mdhd', 0, 0, (() => {
    const p = new Uint8Array(20); const d = new DataView(p.buffer);
    d.setUint32(8, 90000, false); d.setUint32(12, 6000, false); p[16] = 0x55; p[17] = 0xc4; return p;
  })());
  const hdlr = fullBox('hdlr', 0, 0, (() => {
    const name = new TextEncoder().encode('VideoHandler');
    const p = new Uint8Array(20 + name.length + 1); p.set(new TextEncoder().encode('vide'), 4);
    p.set(name, 20); return p;
  })());
  const trak = makeBox('trak', tkhd, makeBox('mdia', mdhd, hdlr, makeBox('minf', stbl)));
  const mvhd = fullBox('mvhd', 0, 0, (() => {
    const p = new Uint8Array(96); const d = new DataView(p.buffer);
    d.setUint32(8, 1000, false); d.setUint32(12, 1000, false); d.setUint32(16, 0x10000, false);
    p[20] = 1; d.setUint32(32, 0x10000, false); d.setUint32(48, 0x10000, false);
    d.setUint32(64, 0x40000000, false); d.setUint32(92, 2, false); return p;
  })());
  const moov = makeBox('moov', mvhd, trak);
  return concatBytes([ftyp, mdat, moov]);
}
function findBoxTypes(bytes) {
  const out = new Set();
  const VISUAL = new Set(['avc1', 'avc3', 'hvc1', 'hev1']);
  function walk(start, end) {
    let o = start;
    while (o + 8 <= end) {
      const info = boxInfo(bytes, o);
      if (info.size < 8 || o + info.size > end) break;
      out.add(info.type);
      if (info.type === 'stsd') walk(o + 16, info.end);
      else walk(o + 8 + (VISUAL.has(info.type) ? 78 : 0), info.end);
      o = info.end;
    }
  }
  walk(0, bytes.length);
  return out;
}
function loadWebCodecsHdr(mode) {
    const sandbox = {
      console: { log() {}, warn() {}, error() {} },
      setTimeout, clearTimeout, TextEncoder, TextDecoder, atob: globalThis.atob, btoa: globalThis.btoa,
      navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/158.0.0.0 Mobile Safari/537.36', maxTouchPoints: 5 },
    };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(path.join(ROOT, 'src/hdr.js'), 'utf8'), sandbox, { filename: 'src/hdr.js' });
  vm.runInContext(readFileSync(path.join(ROOT, 'src/hdr-meta.js'), 'utf8'), sandbox, { filename: 'src/hdr-meta.js' });
  const configs = [];
  const frames = [];
  const hvcC = new Uint8Array(23);
  hvcC[0] = 1; hvcC[1] = 2; hvcC[12] = 120; hvcC[21] = 3;
  const vps = hevcNal(32, [1, 2, 3]), sps = hevcNal(33, [4, 5, 6]), pps = hevcNal(34, [7, 8, 9]);
  sandbox.MacengHdr.createGpuConverter = () => ({
    convert() {
      const w = 320, h = 240, cw = 160, ch = 120;
      const total = w * h + cw * ch * 2;
      const buffer = new Uint16Array(total);
      const y = buffer.subarray(0, w * h);
      const u = buffer.subarray(w * h, w * h + cw * ch);
      const v = buffer.subarray(w * h + cw * ch, total);
      y.fill(650); y[0] = 900; u.fill(512); v.fill(512);
      return { buffer, width: w, height: h, y, u, v };
    },
    close() {}
  });
  sandbox.document = {
    createElement(tag) {
      if (tag !== 'canvas') throw new Error('unexpected element ' + tag);
      const canvas = { width: 0, height: 0 };
      canvas.getContext = () => ({
        save() {}, restore() {}, translate() {}, rotate() {}, drawImage() {}
      });
      return canvas;
    }
  };
  sandbox.EncodedVideoChunk = class { constructor(init) { Object.assign(this, init); } };
  sandbox.VideoFrame = class {
    constructor(src, init) {
      Object.assign(this, init);
      this.src = src;
      frames.push({ format: init.format || 'canvas', colorSpace: init.colorSpace || null });
    }
    close() {}
  };
  sandbox.VideoDecoder = class {
    constructor(init) { this.output = init.output; this.error = init.error; this.decodeQueueSize = 0; this.state = 'unconfigured'; }
    static async isConfigSupported(cfg) { return { supported: true, config: cfg }; }
    configure(cfg) { this.cfg = cfg; this.state = 'configured'; }
    decode(chunk) {
      this.output({
        timestamp: chunk.timestamp, duration: chunk.duration,
        displayWidth: 320, displayHeight: 240, codedWidth: 320, codedHeight: 240,
        close() {}
      });
    }
    async flush() {}
    close() { this.state = 'closed'; }
  };
  sandbox.VideoEncoder = class {
    constructor(init) { this.outputCb = init.output; this.errorCb = init.error; this.encodeQueueSize = 0; this.state = 'unconfigured'; this.index = 0; }
    static async isConfigSupported(cfg) { configs.push(cfg); return { supported: true, config: cfg }; }
    configure(cfg) { this.cfg = cfg; this.state = 'configured'; }
    encode(frame, opts) {
      const idx = this.index++;
      const type = !!(opts && opts.keyFrame) ? 19 : 1;
      const vcl = hevcNal(type, [0xaa, 0xbb, 0xcc, 0xdd]);
      const data = HM.joinNals([vps, sps, pps, vcl]);
      const chunk = {
        type: (opts && opts.keyFrame) ? 'key' : 'delta',
        byteLength: data.length,
        timestamp: frame.timestamp,
        duration: frame.duration,
        copyTo(dst) { dst.set(data); }
      };
      const meta = idx === 0 ? { decoderConfig: { description: hvcC } } : {};
      this.outputCb(chunk, meta);
    }
    async flush() {}
    close() { this.state = 'closed'; }
  };
  vm.runInContext(readFileSync(path.join(ROOT, 'src/webcodecs.js'), 'utf8'), sandbox, { filename: 'src/webcodecs.js' });
  return { sandbox, WC: sandbox.MacengWebCodecs, configs, frames };
}
function loadPatcher() {
  const sandbox = { TextEncoder, console };
  sandbox.globalThis = sandbox; sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(path.join(ROOT, 'src/patcher.js'), 'utf8').split('{{VERSION}}').join('test'), sandbox, { filename: 'src/patcher.js' });
  return sandbox.MacengMp4Patcher;
}
function joinNals(nals) {
  let n = 0;
  for (const x of nals) n += 4 + x.length;
  const out = new Uint8Array(n);
  let p = 0;
  for (const x of nals) {
    new DataView(out.buffer).setUint32(p, x.length, false);
    out.set(x, p + 4);
    p += 4 + x.length;
  }
  return out;
}

const { H, HM } = loadModules();

{
  record('1-modes', H.normalizeMode('hdr10+') === 'hdr10plus' && H.normalizeMode('DV8.4') === 'dv84'
    && H.normalizeMode('off') === 'off' && H.isHdr('hlg') && !H.isHdr('off'), 'modes ok');
  const whiteHlg = H.transformRgb(1, 1, 1, 'hlg');
  const whitePq = H.transformRgb(1, 1, 1, 'dv81');
  const black = H.transformRgb(0, 0, 0, 'hlg');
  record('2-color-transform',
    whiteHlg.every((v) => v > 0.7 && v < 0.8) && whitePq.every((v) => v > 0.5 && v < 0.65)
      && black.every((v) => v === 0)
      && Math.abs(whiteHlg[0] - whiteHlg[2]) < 1e-9 && Math.abs(whitePq[0] - whitePq[2]) < 1e-9,
    'hlgWhite=' + whiteHlg.map((v) => v.toFixed(3)) + ' pqWhite=' + whitePq.map((v) => v.toFixed(3)));
  const rgba = new Uint8Array([
    255, 255, 255, 255, 0, 0, 0, 255,
    255, 0, 0, 255, 0, 0, 255, 255,
  ]);
  const p10 = H.convertRgbaToI420P10(rgba, 2, 2, 'hlg');
  const y0 = p10.y[0], y1 = p10.y[1], y2 = p10.y[2], y3 = p10.y[3];
  record('3-cpu-i420p10',
    p10.buffer.length === 4 + 1 + 1 && y0 > 600 && y1 === 64 && y2 !== y3
      && p10.u.length === 1 && p10.v.length === 1 && p10.u[0] >= 0 && p10.u[0] <= 1023
      && p10.v[0] >= 0 && p10.v[0] <= 1023,
    'Y=' + [y0, y1, y2, y3] + ' U=' + p10.u[0] + ' V=' + p10.v[0]);
  const planes = {
    y: Uint16Array.from([64, 100, 500, 800, 200, 300, 600, 900]),
    u: Uint16Array.from([512, 512, 512, 512]),
    v: Uint16Array.from([512, 512, 512, 512]),
  };
  const st = H.statsFromPlanes(planes, 4, 2, 1);
  record('4-stats-from-planes',
    st.count === 8 && st.maxscl.length === 3 && st.maxscl.every((v) => v >= 0 && v <= 100000)
      && st.averageMaxrgb >= 0 && st.averageMaxrgb <= 100000
      && st.percentiles.length === 9 && st.percentiles[1].value === 0 && st.percentiles[2].value === 255
      && st.percentiles[0].percentage === 1 && st.percentiles[8].percentage === 99,
    'maxscl=' + st.maxscl + ' avg=' + st.averageMaxrgb);
  const low = H.brightnessBucket({ y: Uint16Array.from([100, 100]) }, 2, 1, 1);
  const mid = H.brightnessBucket({ y: Uint16Array.from([500, 500]) }, 2, 1, 1);
  const high = H.brightnessBucket({ y: Uint16Array.from([850, 850]) }, 2, 1, 1);
  record('5-brightness-bucket', low === 'low' && mid === 'mid' && high === 'high', low + '/' + mid + '/' + high);
}

{
  const stats = {
    maxscl: [1000, 2000, 3000], averageMaxrgb: 1500,
    percentiles: H.HDR10PLUS_J.map((j, i) => ({ percentage: j, value: i === 1 ? 0 : (i === 2 ? 255 : i * 1000) })),
    fractionBrightPixels: 0,
  };
  const payload = HM.buildHdr10PlusPayload(stats, { peak: 1000 });
  const parsed = parseHdr10Plus(payload);
  const headerOk = eqBytes(payload.subarray(0, 6), Uint8Array.from([0xb5, 0x00, 0x3c, 0x00, 0x01, 0x04]));
  record('6-hdr10plus-payload',
    payload.length === 49 && headerOk && parsed.version === 1 && parsed.windows === 1
      && parsed.targetPeak === 1000 && parsed.maxscl[0] === 1000 && parsed.maxscl[2] === 3000
      && parsed.avg === 1500 && parsed.percentiles.length === 9 && parsed.percentiles[0].value === 0
      && parsed.percentiles[1].value === 0 && parsed.percentiles[2].value === 255
      && parsed.toneMap === 0 && parsed.satMap === 0,
    'len=' + payload.length + ' parsed=' + JSON.stringify(parsed).slice(0, 120));
  const sei = HM.buildHdr10PlusSei(payload);
  const seiType = (sei[0] >> 1) & 0x3f;
  const seiBody = sei.subarray(2);
  const type = seiBody[0], size = seiBody[1];
  const unesc = [];
  for (let i = 0; i < seiBody.length; i++) {
    if (i >= 2 && seiBody[i] === 3 && seiBody[i - 1] === 0 && seiBody[i - 2] === 0) continue;
    unesc.push(seiBody[i]);
  }
  const unescaped = Uint8Array.from(unesc);
  record('7-hdr10plus-sei',
    sei[0] === 0x4e && sei[1] === 0x01 && seiType === 39 && type === 4 && size === 49
      && eqBytes(unescaped.subarray(2, 2 + 49), payload) && unescaped[2 + 49] === 0x80,
    'nalType=' + seiType + ' payloadType=' + type + ' size=' + size);
  const epbOut = HM._internals.epb(Uint8Array.from([0, 0, 0, 0, 0, 1, 4]));
  record('8-epb', eqBytes(epbOut, Uint8Array.from([0, 0, 3, 0, 0, 3, 0, 1, 4])), 'epb=' + Array.from(epbOut));
}

{
  const colrH = HM.buildColr('hlg');
  const colrP = HM.buildColr('hdr10plus');
  const cH = boxInfo(colrH, 0), cP = boxInfo(colrP, 0);
  const ch = childBoxes(colrH, 0)[0];
  const dvH = new DataView(colrH.buffer, colrH.byteOffset);
  record('9-colr-boxes',
    cH.type === 'colr' && cH.size === 19 && colrP.length === 19
      && ascii(colrH, 8, 4) === 'nclx'
      && dvH.getUint16(12, false) === 9 && dvH.getUint16(14, false) === 18 && dvH.getUint16(16, false) === 9
      && new DataView(colrP.buffer, colrP.byteOffset).getUint16(14, false) === 16,
    'hlg=' + Array.from(colrH.slice(8, 19)));
  const mdcv = HM.buildMdcv();
  const clli = HM.buildClli(1000, 400);
  const m = new DataView(mdcv.buffer, mdcv.byteOffset);
  record('10-mdcv-clli',
    boxInfo(mdcv, 0).type === 'mdcv' && mdcv.length === 32
      && m.getUint16(8, false) === 35400 && m.getUint16(10, false) === 14600
      && m.getUint16(20, false) === 15635 && m.getUint16(22, false) === 16450
      && m.getUint32(24, false) === 10000000
      && boxInfo(clli, 0).type === 'clli' && clli.length === 12
      && new DataView(clli.buffer, clli.byteOffset).getUint16(8, false) === 1000
      && new DataView(clli.buffer, clli.byteOffset).getUint16(10, false) === 400,
    'mdcvLen=' + mdcv.length + ' clliLen=' + clli.length);
  const d81 = HM.buildDvvC('dv81', { width: 1920, height: 1080, fps: 30 });
  const d84 = HM.buildDvvC('dv84', { width: 1920, height: 1080, fps: 30 });
  const dv81 = new DataView(d81.buffer, d81.byteOffset);
  const dv84 = new DataView(d84.buffer, d84.byteOffset);
  const word81 = dv81.getUint16(10, false);
  record('11-dvvc-box',
    ascii(d81, 4, 4) === 'dvvC' && d81.length === 32 && dv81.getUint8(8) === 1 && dv81.getUint8(9) === 0
      && ((word81 >> 9) & 0x7f) === 8 && ((word81 >> 2) & 1) === 1 && (word81 & 1) === 1
      && (dv81.getUint8(12) >> 4) === 1 && (dv84.getUint8(12) >> 4) === 4,
    'word=' + word81.toString(16) + ' compat=' + (dv81.getUint8(12) >> 4) + '/' + (dv84.getUint8(12) >> 4));
  const amve = HM.buildAmve();
  record('12-amve-box', boxInfo(amve, 0).type === 'amve' && amve.length === 16
    && new DataView(amve.buffer, amve.byteOffset).getUint32(8, false) === 314000
    && new DataView(amve.buffer, amve.byteOffset).getUint16(12, false) === 15635,
    'amve=' + Array.from(amve.slice(8)));
  const hvcC = new Uint8Array(23);
  hvcC[0] = 1;
  const hevc = HM.buildHevc1(320, 240, hvcC, HM.buildHdrBoxes('dv84', { width: 320, height: 240, fps: 30 }), HM.defaultAmvePayload());
  const top = boxInfo(hevc, 0);
  const kids = childBoxes(hevc, { offset: 0, payload: 8, end: hevc.length + 86 });
  const kidKids = [];
  {
    let o = 8 + 78;
    while (o + 8 <= hevc.length) {
      const info = boxInfo(hevc, o);
      if (info.size < 8 || o + info.size > hevc.length) break;
      kidKids.push({ ...info, offset: o, payload: o + 8 });
      o = info.end;
    }
  }
  const types = kidKids.map((k) => k.type).join(',');
  record('13-hevc1-entry',
    top.type === 'hvc1' && types === 'hvcC,colr,dvvC,amve'
      && new DataView(hevc.buffer, hevc.byteOffset).getUint16(32, false) === 320
      && new DataView(hevc.buffer, hevc.byteOffset).getUint16(34, false) === 240,
    'type=' + top.type + ' children=' + types);
  const ftyp = HM.buildFtyp();
  const brands = [];
  for (let o = 16; o + 4 <= ftyp.length; o += 4) brands.push(ascii(ftyp, o, 4));
  record('14-ftyp', boxInfo(ftyp, 0).type === 'ftyp' && brands.includes('isom') && brands.includes('hvc1'), 'brands=' + brands.join(','));
}

{
  const r81 = HM.dvRpu('dv81', 'low'), r84 = HM.dvRpu('dv84', 'high');
  const r81mid = HM.dvRpu('dv81', 'mid');
  record('15-dv-templates',
    r81.length === 165 && r84.length === 400 && r81[0] === 0x7c && r81[1] === 0x01
      && r84[0] === 0x7c && r84[1] === 0x01 && !eqBytes(r81, r81mid),
    'len81=' + r81.length + ' len84=' + r84.length + ' distinct=' + !eqBytes(r81, r81mid));

  const vps = hevcNal(32, [1, 2, 3]);
  const sps = hevcNal(33, [4, 5, 6]);
  const pps = hevcNal(34, [7, 8, 9]);
  const vcl = hevcNal(19, [0xaa, 0xbb, 0xcc, 0xdd]);
  const sample = joinNals([vps, sps, pps, vcl]);
  const parsed = HM.splitNals(sample);
  record('16-split-nals', parsed.length === 4 && eqBytes(parsed[0], vps) && eqBytes(parsed[3], vcl), 'n=' + parsed.length);
  const mini = Uint8Array.from([0xb5, 0, 0x3c, 0, 1, 4, 1, 0]);
  const sei = HM.buildHdr10PlusSei(mini);
  const injected = HM.injectHdr10Plus(sample, mini);
  const inj = nalHeaders(injected);
  const types = inj.map((n) => n.type).join(',');
  record('17-inject-sei-order',
    types === '32,33,34,39,19' && eqBytes(inj[3].nal, sei) && eqBytes(inj[4].nal, vcl),
    'types=' + types);
  const rpu = HM.dvRpu('dv81', 'mid');
  const injectedRpu = HM.injectDolbyVision(sample, rpu);
  const inj2 = nalHeaders(injectedRpu);
  record('18-inject-rpu-order',
    inj2.map((n) => n.type).join(',') === '32,33,34,62,19' && eqBytes(inj2[3].nal, rpu) && eqBytes(inj2[4].nal, vcl),
    'types=' + inj2.map((n) => n.type).join(','));
  const annexB = new Uint8Array([...Uint8Array.from([0, 0, 0, 1]), ...vps, ...Uint8Array.from([0, 0, 0, 1]), ...vcl]);
  const inj3 = nalHeaders(HM.injectHdr10Plus(annexB, mini));
  record('19-inject-annexb', inj3.map((n) => n.type).join(',') === '32,39,19', 'types=' + inj3.map((n) => n.type).join(','));
}

{
  const source = buildVideoSource();
  const P = loadPatcher();
  const cases = [
    { mode: 'hlg', colr: 18, color: 'hlg', sei: false, rpu: false, mdcv: false, dvvc: false, amve: false },
    { mode: 'hdr10plus', colr: 16, color: 'pq', sei: true, rpu: false, mdcv: true, dvvc: false, amve: false },
    { mode: 'dv84', colr: 18, color: 'hlg', sei: false, rpu: true, mdcv: false, dvvc: true, amve: true },
    { mode: 'dv81', colr: 16, color: 'pq', sei: false, rpu: true, mdcv: true, dvvc: true, amve: false },
  ];
  for (const c of cases) {
    try {
      const { WC, configs, frames } = loadWebCodecsHdr(c.mode);
      const out = await WC.encode(source, { meta: { hdrMode: 'sdr', bitrate: 2_000_000 }, hdr: c.mode });
      const m = WC.demux(out);
      const types = findBoxTypes(out);
      const sampleNals = m.video.samples.map((s) => HM.splitNals(out.subarray(s.offset, s.offset + s.size)).map((n) => (n[0] >> 1) & 0x3f));
      const hasSei = sampleNals.every((a) => a.includes(39));
      const hasRpu = sampleNals.every((a) => a.includes(62));
      const colr = [];
      // locate colr payload through a recursive scan
      const VISUAL = new Set(['avc1', 'avc3', 'hvc1', 'hev1']);
      (function findColr(start, end) {
        let o = start;
        while (o + 8 <= end) {
          const info = boxInfo(out, o);
          if (info.size < 8 || o + info.size > end) break;
          if (info.type === 'colr') colr.push(new DataView(out.buffer, out.byteOffset + o).getUint16(14, false));
          if (info.type === 'stsd') findColr(o + 16, info.end);
          else findColr(o + 8 + (VISUAL.has(info.type) ? 78 : 0), info.end);
          o = info.end;
        }
      })(0, out.length);
      const cfgOk = configs.some((x) => /^hvc1\.2\.4\./i.test(String(x.codec)) && x.hardwareAcceleration === 'prefer-hardware');
      const framesOk = frames.length === 2 && frames.every((f) => f.format === 'I420P10' && f.colorSpace && f.colorSpace.transfer === c.color && f.colorSpace.primaries === 'bt2020');
      const patched = P.processAndReport(out);
      const check = P._verifyDetailed(out, patched.bytes);
      record('20-' + c.mode + '-encode', m.video.entryType === 'hvc1' && /^hvc1\./.test(m.video.codecString)
        && m.video.samples.length === 2 && m.video.width === 320 && m.video.height === 240
        && types.has('hvcC') && types.has('colr')
        && types.has('mdcv') === c.mdcv && types.has('clli') === c.mdcv
        && types.has('dvvC') === c.dvvc && types.has('amve') === c.amve
        && colr.length > 0 && colr.every((t) => t === c.colr)
        && hasSei === c.sei && hasRpu === c.rpu && cfgOk && framesOk
        && check.ok === true,
        'entry=' + m.video.entryType + ' nals=' + JSON.stringify(sampleNals) + ' types=' + [...types].filter((t) => ['mdcv', 'clli', 'dvvC', 'amve', 'colr'].includes(t)).join(',') + ' patch=' + check.reason);
    } catch (err) {
      record('20-' + c.mode + '-encode', false, 'error=' + (err && err.message));
    }
  }
}

{
  const loadReencode = (extra) => {
    const sandbox = { console, setTimeout, clearTimeout, ...extra };
    sandbox.globalThis = sandbox; sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(readFileSync(path.join(ROOT, 'src/reencode.js'), 'utf8'), sandbox, { filename: 'src/reencode.js' });
    return sandbox.MacengReencode;
  };
  const noW = loadReencode({});
  let msg = '';
  try { await noW.run(new Uint8Array(16), { hdr: 'hlg', meta: {} }); } catch (e) { msg = e && e.message; }
  record('21-hdr-needs-encoder', /tidak tersedia|unavailable|WebCodecs/i.test(msg), 'msg=' + msg);
  const seen = [];
  const mp4 = Uint8Array.from([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0, 0, 0, 0, 0]);
  const withW = loadReencode({
    MacengWebCodecs: {
      isSupported: () => true,
      encode: async (bytes, opts) => { seen.push(opts); return mp4; }
    }
  });
  const out = await withW.run(new Uint8Array(16), { hdr: 'dv84', meta: { hdrMode: 'sdr' } });
  record('22-hdr-routes-webcodecs', out === mp4 && seen.length === 1 && seen[0].hdr === 'dv84' && withW.shouldUseHardware({ hdr: 'dv84' }) === true,
    'opts=' + JSON.stringify(seen.map((x) => ({ hdr: x.hdr }))));
}

await (async () => {
  const failed = results.filter((r) => !r.ok);
  const w = Math.max(4, ...results.map((r) => r.id.length));
  console.log('\nSTATUS  ' + 'CASE'.padEnd(w + 2) + 'DETAIL');
  for (const r of results) console.log((r.ok ? 'PASS' : 'FAIL').padEnd(8) + r.id.padEnd(w + 2) + r.detail);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
  process.exitCode = failed.length ? 1 : 0;
})();
