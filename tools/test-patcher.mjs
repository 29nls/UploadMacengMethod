#!/usr/bin/env node
// Regression tests for the in-house ISO-BMFF (MP4/MOV) patcher.
//
// Builds synthetic ftyp+mdat+moov files (v0 and v1 mvhd/tkhd/mdhd) in
// memory, runs src/patcher.js (source of truth; its single {{VERSION}}
// token is rendered in memory) through a vm sandbox, and checks the
// rewritten time headers byte-exactly. Pass --built to run the generated
// GENERAL/patcher.js instead. Exit code 0 = all cases pass.
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';

const BUILT = process.argv.includes('--built');
const PATCHER_PATH = new URL(BUILT ? '../GENERAL/patcher.js' : '../src/patcher.js', import.meta.url);
if (BUILT && !existsSync(PATCHER_PATH)) {
  console.log('skip: GENERAL/patcher.js is server-only in this build; run node tools/test-server.mjs');
  process.exit(0);
}
const SANDBOX_VERSION = '1.4.4';
const NEW_TIMESCALE = 1000;
const MVHD_RATE = 0x00010000;
const MDHD_LANGUAGE = 0x55c4;
const TAG_TEXT = 'UploadMacengMethod';
const GOLDEN_V0_HEX = '000000186674797069736f6d0000020069736f6d69736f32000001ae6d6f6f760000006c6d766864000000000000000000000000000003e800013880000100000100b9c0c7ced5dce3eaf1f8ff060d141b222930373e454c535a61686f767d848b9299a0a7aeb5bcc3cad1d8dfe6edf4fb020910171e252c333a41484f565d646b727980878e959ca3aab1b8000000d07472616b0000005c746b686400000000000000000000000000000001757c838a00013880adb4bbc2c9d0d7dee5ecf3fa01080f161d242b323940474e555c636a71787f868d949ba2a9b0b7bec5ccd3dae1e8eff6fd040b1200000280000001e00000006c6d646961000000206d6468640000000000000000000000000000bb80003a980055c4a3aa0000002068646c72000000000000000076696465000000000000000000000000000000246d696e660000001c7374626c000000147374636f0000000000000001000001d6000000087564746100000062756474610000005a6d657461000000000000001c68646c7200000000000000006d646972000000000000000000000032696c73740000002aa9746f6f0000002264617461000000010000000055706c6f61644d6163656e674d6574686f640000000866726565000000486d64617401080f161d242b323940474e555c636a71787f868d949ba2a9b0b7bec5ccd3dae1e8eff6fd040b121920272e353c434a51585f666d747b828990979ea5acb3ba';

// ---------------------------------------------------------------- builder

function concat(parts) {
  let n = 0; for (const p of parts) n += p.length;
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function box(type, payload) {
  const out = new Uint8Array(8 + payload.length);
  setU32(out, 0, out.length);
  setType(out, 4, type);
  out.set(payload, 8);
  return out;
}
function setU32(b, o, v) { new DataView(b.buffer, b.byteOffset + o, 4).setUint32(0, v >>> 0, false); }
function setU64(b, o, v) { new DataView(b.buffer, b.byteOffset + o, 8).setBigUint64(0, BigInt(v), false); }
function setType(b, o, t) { for (let i = 0; i < 4; i++) b[o + i] = t.charCodeAt(i); }
function pattern(n, seed) {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 7 + seed) & 0xff;
  return out;
}

function mvhdBox(version, timescale, duration) {
  const p = new Uint8Array(version === 1 ? 112 : 100);
  p.set(pattern(p.length, 3));
  p[0] = version; p[1] = p[2] = p[3] = 0;
  if (version === 1) {
    setU64(p, 4, 0x123456789);
    setU64(p, 12, 0x987654321);
    setU32(p, 20, timescale);
    setU64(p, 24, duration);
    setU32(p, 32, MVHD_RATE);
    p[36] = 0x01; p[37] = 0x00; // volume 1.0
  } else {
    setU32(p, 4, 0x11223344);
    setU32(p, 8, 0x55667788);
    setU32(p, 12, timescale);
    setU32(p, 16, duration);
    setU32(p, 20, MVHD_RATE);
    p[24] = 0x01; p[25] = 0x00;
  }
  return box('mvhd', p);
}

function tkhdBox(version, duration) {
  const p = new Uint8Array(version === 1 ? 96 : 84);
  p.set(pattern(p.length, 5));
  p[0] = version; p[1] = p[2] = p[3] = 0;
  if (version === 1) {
    setU64(p, 4, 0x111111111);
    setU64(p, 12, 0x222222222);
    setU32(p, 20, 1); // track_ID
    setU64(p, 28, duration);
    setU32(p, 88, 640); setU32(p, 92, 480);
  } else {
    setU32(p, 4, 0x11111111);
    setU32(p, 8, 0x22222222);
    setU32(p, 12, 1);
    setU32(p, 20, duration);
    setU32(p, 76, 640); setU32(p, 80, 480);
  }
  return box('tkhd', p);
}

function mdhdBox(version, timescale, duration) {
  const p = new Uint8Array(version === 1 ? 36 : 24);
  p.set(pattern(p.length, 9));
  p[0] = version; p[1] = p[2] = p[3] = 0;
  if (version === 1) {
    setU64(p, 4, 0x333333333);
    setU64(p, 12, 0x444444444);
    setU32(p, 20, timescale);
    setU64(p, 24, duration);
    p[32] = MDHD_LANGUAGE >> 8; p[33] = MDHD_LANGUAGE & 0xff;
  } else {
    setU32(p, 4, 0x33333333);
    setU32(p, 8, 0x44444444);
    setU32(p, 12, timescale);
    setU32(p, 16, duration);
    p[20] = MDHD_LANGUAGE >> 8; p[21] = MDHD_LANGUAGE & 0xff;
  }
  return box('mdhd', p);
}

function hdlrBox(handler) {
  const p = new Uint8Array(24);
  setType(p, 8, handler);
  return box('hdlr', p);
}

function stcoBox(offset) {
  const p = new Uint8Array(12);
  setU32(p, 4, 1);
  setU32(p, 8, offset);
  return box('stco', p);
}

function ftypBox() {
  const p = new Uint8Array(16);
  setType(p, 0, 'isom');
  setU32(p, 4, 512);
  for (const t of ['isom', 'iso2', 'avc1', 'mp41']) setType(p, 8 + (['isom', 'iso2', 'avc1', 'mp41'].indexOf(t) * 4), t);
  return box('ftyp', p);
}

function buildMovie(cfg) {
  const ftyp = ftypBox();
  const mdat = box('mdat', pattern(64, 1));
  const chunkOffset = ftyp.length + 8; // first byte of mdat content
  const mvhd = mvhdBox(cfg.mvhdVersion, cfg.movieTimescale, cfg.movieDuration);
  const tkhd = tkhdBox(cfg.tkhdVersion, cfg.trackDuration);
  const mdhd = mdhdBox(cfg.mdhdVersion, cfg.mediaTimescale, cfg.mediaDuration);
  const stbl = box('stbl', stcoBox(chunkOffset));
  const mdia = box('mdia', concat([mdhd, hdlrBox('vide'), box('minf', stbl)]));
  const trak = box('trak', concat([tkhd, mdia]));
  const moov = box('moov', concat([mvhd, trak, box('udta', new Uint8Array(0))]));
  return concat([ftyp, mdat, moov]);
}

// ---------------------------------------------------------------- patcher

function patcherSource() {
  const raw = readFileSync(PATCHER_PATH, 'utf8');
  return BUILT ? raw : raw.split('{{VERSION}}').join(SANDBOX_VERSION);
}
function sandboxFor(source) {
  const sandbox = { TextEncoder };
  vm.createContext(sandbox);
  vm.runInContext('var window = globalThis;\n' + source, sandbox, { filename: String(PATCHER_PATH) });
  return sandbox;
}
function loadPatcher() {
  const sandbox = sandboxFor(patcherSource());
  if (!sandbox.MacengMp4Patcher) throw new Error('patcher did not export MacengMp4Patcher');
  return sandbox.MacengMp4Patcher;
}
const patcher = loadPatcher();
const PATCHER_LABEL = BUILT ? 'GENERAL/patcher.js (built)' : 'src/patcher.js (source)';

// ---------------------------------------------------------------- reading

function u16(b, o) { return new DataView(b.buffer, b.byteOffset + o, 2).getUint16(0, false); }
function u32(b, o) { return new DataView(b.buffer, b.byteOffset + o, 4).getUint32(0, false); }
function u64(b, o) { return Number(new DataView(b.buffer, b.byteOffset + o, 8).getBigUint64(0, false)); }
function typeAt(b, o) { return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]); }

function readBoxes(buf, start, end) {
  const out = []; let o = start;
  while (o + 8 <= end) {
    const size = u32(buf, o);
    if (size < 8 || o + size > end) break;
    out.push({ type: typeAt(buf, o + 4), start: o, size, payload: o + 8 });
    o += size;
  }
  return out;
}

function inspect(out) {
  const top = readBoxes(out, 0, out.length);
  const moov = top.find(b => b.type === 'moov');
  if (!moov) throw new Error('output has no moov');
  const moovKids = readBoxes(out, moov.payload, moov.start + moov.size);
  const trak = moovKids.find(b => b.type === 'trak');
  if (!trak) throw new Error('output has no trak');
  const trakKids = readBoxes(out, trak.payload, trak.start + trak.size);
  const mdia = trakKids.find(b => b.type === 'mdia');
  if (!mdia) throw new Error('output has no mdia');
  const mdiaKids = readBoxes(out, mdia.payload, mdia.start + mdia.size);
  const get = (kids, t) => { const b = kids.find(k => k.type === t); if (!b) throw new Error('output has no ' + t); return b; };
  return { moov, mvhd: get(moovKids, 'mvhd'), tkhd: get(trakKids, 'tkhd'), mdhd: get(mdiaKids, 'mdhd') };
}

// ---------------------------------------------------------------- checks

const failures = [];
let current = '';
let checks = 0;

function eq(actual, expected, label) {
  checks++;
  if (actual !== expected) {
    failures.push(`${current}: ${label}: expected ${expected} (0x${Number(expected).toString(16)}), got ${actual} (0x${Number(actual).toString(16)})`);
  }
}
function eqBytes(actual, expected, label) {
  checks++;
  if (actual.length !== expected.length) {
    failures.push(`${current}: ${label}: length ${actual.length} != ${expected.length}`);
    return;
  }
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] !== expected[i]) {
      const from = Math.max(0, i - 4), to = Math.min(actual.length, i + 5);
      failures.push(`${current}: ${label}: first diff at byte ${i}; got ${hex(actual, from, to)}, want ${hex(expected, from, to)}`);
      return;
    }
  }
}
function hex(b, from, to) {
  let s = '';
  for (let i = from; i < to; i++) s += b[i].toString(16).padStart(2, '0') + ' ';
  return s.trim();
}

function caseResult(name, fn) {
  current = name;
  const before = failures.length;
  const checksBefore = checks;
  try {
    fn();
  } catch (e) {
    failures.push(`${name}: threw ${e && e.stack ? e.stack : e}`);
  }
  return { name, checks: checks - checksBefore, ok: failures.length === before };
}

// v0 golden snapshot of pre-fix output (the v0 branch of both time-header
// helpers is byte-for-byte unchanged by the fix).
function goldenV0() {
  if (!GOLDEN_V0_HEX) return null;
  return Uint8Array.from(GOLDEN_V0_HEX.match(/../g).map(h => parseInt(h, 16)));
}

function checkV1Header(out, info, cfg, expected) {
  const mvhd = info.mvhd, tkhd = info.tkhd, mdhd = info.mdhd;
  eq(out[mvhd.payload], 1, 'mvhd version');
  eq(u32(out, mvhd.payload + 20), NEW_TIMESCALE, 'mvhd timescale');
  eq(u64(out, mvhd.payload + 24), expected.mvhdDuration, 'mvhd duration @p+24 (64-bit)');
  eq(u32(out, mvhd.payload + 24), Math.floor(expected.mvhdDuration / 0x100000000), 'mvhd duration high word @p+24');
  eq(u32(out, mvhd.payload + 28), expected.mvhdDuration % 0x100000000, 'mvhd duration low word @p+28');
  eq(u32(out, mvhd.payload + 32), MVHD_RATE, 'mvhd rate @p+32 untouched');
  eq(u64(out, mvhd.payload + 4), 0, 'mvhd creation zeroed');
  eq(u64(out, mvhd.payload + 12), 0, 'mvhd modification zeroed');

  if (cfg.tkhdVersion === 1) {
    eq(out[tkhd.payload], 1, 'tkhd version');
    eq(u64(out, tkhd.payload + 28), expected.tkhdDuration, 'tkhd duration @p+28 (64-bit)');
    eq(u32(out, tkhd.payload + 28), Math.floor(expected.tkhdDuration / 0x100000000), 'tkhd duration high word @p+28');
    eq(u32(out, tkhd.payload + 32), expected.tkhdDuration % 0x100000000, 'tkhd duration low word @p+32');
    eq(u32(out, tkhd.payload + 36), u32(cfg.input, cfg.tkhdPayload + 36), 'tkhd reserved2 @p+36 untouched');
    eq(u64(out, tkhd.payload + 4), 0, 'tkhd creation zeroed');
  } else {
    eq(out[tkhd.payload], 0, 'tkhd version');
    eq(u32(out, tkhd.payload + 20), expected.tkhdDuration, 'tkhd duration @p+20');
    eq(u32(out, tkhd.payload + 28), u32(cfg.input, cfg.tkhdPayload + 28), 'tkhd reserved2 @p+28 untouched');
  }

  eq(out[mdhd.payload], 1, 'mdhd version');
  eq(u32(out, mdhd.payload + 20), cfg.mediaTimescale, 'mdhd timescale unchanged');
  eq(u64(out, mdhd.payload + 24), cfg.mediaDuration, 'mdhd duration preserved @p+24');
  eq(u32(out, mdhd.payload + 24), Math.floor(cfg.mediaDuration / 0x100000000), 'mdhd duration high word preserved @p+24');
  eq(u32(out, mdhd.payload + 28), cfg.mediaDuration % 0x100000000, 'mdhd duration low word preserved @p+28');
  eq(u16(out, mdhd.payload + 32), MDHD_LANGUAGE, 'mdhd language @p+32 untouched');

  // Movie and media durations describe the same clock: tkhd/newTimescale
  // must equal mdhd/mediaTimescale, and mvhd must match tkhd.
  eq(expected.tkhdDuration * cfg.mediaTimescale, cfg.mediaDuration * NEW_TIMESCALE, 'tkhd/mdhd consistency');
  eq(expected.mvhdDuration, expected.tkhdDuration, 'mvhd/tkhd duration consistency');
}

function runV1(name, cfg) {
  const input = buildMovie(cfg);
  return caseResult(name, () => {
    const out = Uint8Array.from(patcher.patchContainer(input));
    const info = inspect(out);
    checkV1Header(out, info, { ...cfg, input, tkhdPayload: findPayload(input, 'tkhd') }, cfg.expected);
  });
}

function findPayload(buf, type) {
  const top = readBoxes(buf, 0, buf.length);
  const moov = top.find(b => b.type === 'moov');
  const stack = [moov];
  while (stack.length) {
    const b = stack.pop();
    const kids = readBoxes(buf, b.payload, b.start + b.size);
    for (const k of kids) {
      if (k.type === type) return k.payload;
      if (['trak', 'mdia', 'minf', 'stbl'].includes(k.type)) stack.push(k);
    }
  }
  throw new Error('input has no ' + type);
}

function v1Configs() {
  return [
    {
      name: 'v1-rescale-big',
      mvhdVersion: 1, tkhdVersion: 1, mdhdVersion: 1,
      movieTimescale: 500, movieDuration: 5_000_000_000,
      trackDuration: 5_000_000_000,
      mediaTimescale: 500, mediaDuration: 5_000_000_000,
      expected: { mvhdDuration: 10_000_000_000, tkhdDuration: 10_000_000_000 }
    },
    {
      name: 'v1-rescale-high-word',
      mvhdVersion: 1, tkhdVersion: 1, mdhdVersion: 1,
      movieTimescale: 500, movieDuration: 3_000_000_000,
      trackDuration: 3_000_000_000,
      mediaTimescale: 500, mediaDuration: 3_000_000_000,
      expected: { mvhdDuration: 6_000_000_000, tkhdDuration: 6_000_000_000 }
    },
    {
      name: 'v1-no-rescale',
      mvhdVersion: 1, tkhdVersion: 1, mdhdVersion: 1,
      movieTimescale: 1000, movieDuration: 5_000_000_000,
      trackDuration: 5_000_000_000,
      mediaTimescale: 1000, mediaDuration: 5_000_000_000,
      expected: { mvhdDuration: 5_000_000_000, tkhdDuration: 5_000_000_000 }
    },
    {
      name: 'v1-mvhd-v0-tkhd',
      mvhdVersion: 1, tkhdVersion: 0, mdhdVersion: 1,
      movieTimescale: 500, movieDuration: 100_000,
      trackDuration: 100_000,
      mediaTimescale: 48_000, mediaDuration: 9_600_000,
      expected: { mvhdDuration: 200_000, tkhdDuration: 200_000 }
    }
  ];
}

function v0Case() {
  const cfg = {
    mvhdVersion: 0, tkhdVersion: 0, mdhdVersion: 0,
    movieTimescale: 500, movieDuration: 40_000,
    trackDuration: 40_000,
    mediaTimescale: 48_000, mediaDuration: 3_840_000
  };
  const input = buildMovie(cfg);
  return caseResult('v0-golden', () => {
    const out = Uint8Array.from(patcher.patchContainer(input));
    const info = inspect(out);
    const golden = goldenV0();
    if (!golden) {
      failures.push('v0-golden: GOLDEN_V0_HEX is empty; snapshot output hex: ' + Buffer.from(out).toString('hex'));
      return;
    }
    eqBytes(out, golden, 'v0 output byte-identical to pre-fix golden');

    eq(out[info.mvhd.payload], 0, 'mvhd version');
    eq(u32(out, info.mvhd.payload + 12), NEW_TIMESCALE, 'mvhd timescale');
    eq(u32(out, info.mvhd.payload + 16), 80_000, 'mvhd duration @p+16');
    eq(u32(out, info.mvhd.payload + 20), MVHD_RATE, 'mvhd rate @p+20 untouched');
    eq(u32(out, info.mvhd.payload + 4), 0, 'mvhd creation zeroed');
    eq(u32(out, info.mvhd.payload + 8), 0, 'mvhd modification zeroed');

    eq(out[info.tkhd.payload], 0, 'tkhd version');
    eq(u32(out, info.tkhd.payload + 20), 80_000, 'tkhd duration @p+20');
    eq(u32(out, info.tkhd.payload + 28), u32(input, findPayload(input, 'tkhd') + 28), 'tkhd fields after duration untouched');
    eq(u32(out, info.tkhd.payload + 4), 0, 'tkhd creation zeroed');

    eq(out[info.mdhd.payload], 0, 'mdhd version');
    eq(u32(out, info.mdhd.payload + 16), 3_840_000, 'mdhd duration @p+16');
    eq(u16(out, info.mdhd.payload + 20), MDHD_LANGUAGE, 'mdhd language @p+20 untouched');

    eq(80_000 * 48_000, 3_840_000 * NEW_TIMESCALE, 'tkhd/mdhd consistency');
  });
}

function mixedV1TkhdV0Mvhd() {
  const cfg = {
    mvhdVersion: 0, tkhdVersion: 1, mdhdVersion: 0,
    movieTimescale: 4000, movieDuration: 4_000_000,
    trackDuration: 4_000_000,
    mediaTimescale: 48_000, mediaDuration: 48_000_000
  };
  const input = buildMovie(cfg);
  return caseResult('v0-mvhd-v1-tkhd', () => {
    const out = Uint8Array.from(patcher.patchContainer(input));
    const info = inspect(out);

    eq(out[info.mvhd.payload], 0, 'mvhd version');
    eq(u32(out, info.mvhd.payload + 12), NEW_TIMESCALE, 'mvhd timescale');
    eq(u32(out, info.mvhd.payload + 16), 1_000_000, 'mvhd duration @p+16');
    eq(u32(out, info.mvhd.payload + 20), MVHD_RATE, 'mvhd rate @p+20 untouched');

    eq(out[info.tkhd.payload], 1, 'tkhd version');
    eq(u64(out, info.tkhd.payload + 28), 1_000_000, 'tkhd duration @p+28 (64-bit)');
    eq(u32(out, info.tkhd.payload + 28), 0, 'tkhd duration high word @p+28');
    eq(u32(out, info.tkhd.payload + 36), u32(input, findPayload(input, 'tkhd') + 36), 'tkhd fields after duration untouched');

    eq(out[info.mdhd.payload], 0, 'mdhd version');
    eq(u32(out, info.mdhd.payload + 16), 48_000_000, 'mdhd duration @p+16 unchanged');
    eq(u16(out, info.mdhd.payload + 20), MDHD_LANGUAGE, 'mdhd language @p+20 untouched');

    eq(1_000_000 * 48_000, 48_000_000 * NEW_TIMESCALE, 'tkhd/mdhd consistency');
  });
}

function goldenCfg() {
  return {
    mvhdVersion: 0, tkhdVersion: 0, mdhdVersion: 0,
    movieTimescale: 500, movieDuration: 40_000,
    trackDuration: 40_000,
    mediaTimescale: 48_000, mediaDuration: 3_840_000
  };
}

// v0 ftyp + single mdat with a video and an audio track, both with full
// stsz/stsc/stco tables: the shape verification actually has to handle on a
// real upload (video samples must match, only the audio tail may differ).
function buildMovieWithAudio(moovExtras) {
  const extras = moovExtras || [box('udta', new Uint8Array(0))];
  const ftyp = ftypBox();
  const VIDEO_BYTES = 32, AUDIO_BYTES = 48;
  const media = pattern(VIDEO_BYTES + AUDIO_BYTES, 7);
  const mdat = box('mdat', media);
  const base = ftyp.length + 8; // first byte of mdat content
  const stblOf = (sizes, offset) => box('stbl', concat([
    stszBox(sizes), stscBox([[1, sizes.length, 1]]), stcoBox(offset)
  ]));
  const trakOf = (handler, timescale, duration, stbl) => box('trak', concat([
    tkhdBox(0, duration),
    box('mdia', concat([mdhdBox(0, timescale, duration), hdlrBox(handler), box('minf', stbl)]))
  ]));
  const moov = box('moov', concat([
    mvhdBox(0, 1000, 40_000),
    trakOf('vide', 1000, 40_000, stblOf([16, 16], base)),
    trakOf('soun', 48_000, 1_920_000, stblOf([8, 8, 8, 8, 8, 8], base + VIDEO_BYTES)),
    ...extras
  ]));
  return concat([ftyp, mdat, moov]);
}

// ------------------------------------------- metadata fixture builders

function dataAtom(text) {
  const u = new TextEncoder().encode(text);
  const p = new Uint8Array(8 + u.length);
  setU32(p, 0, 1); setU32(p, 4, 0); p.set(u, 8);
  return box('data', p);
}
function ilstAtom(type, text) { return box(type, dataAtom(text)); }
function mdirMeta(ilstAtoms) {
  return box('meta', concat([new Uint8Array(4), hdlrBox('mdir'), box('ilst', concat(ilstAtoms))]));
}
function keysBox(names) {
  const entries = names.map(name => {
    const u = new TextEncoder().encode(name);
    const e = new Uint8Array(8 + u.length);
    setU32(e, 0, 8 + u.length);
    setType(e, 4, 'mdta');
    e.set(u, 8);
    return e;
  });
  const head = new Uint8Array(8);
  setU32(head, 4, names.length);
  return box('keys', concat([head, ...entries]));
}
function mdtaMeta(names, values) {
  const items = [];
  names.forEach((name, i) => {
    if (values[i] == null) return;
    const idx = i + 1;
    const type = String.fromCharCode((idx >>> 24) & 0xff, (idx >>> 16) & 0xff, (idx >>> 8) & 0xff, idx & 0xff);
    items.push(box(type, dataAtom(values[i])));
  });
  return box('meta', concat([new Uint8Array(4), hdlrBox('mdta'), keysBox(names), box('ilst', concat(items))]));
}

function parseOutputMeta(buf, m) {
  const body = m.payload + 4; // ISO FullBox version/flags
  const kids = readBoxes(buf, body, m.start + m.size);
  const hdlr = kids.find(k => k.type === 'hdlr');
  const hdlrType = hdlr ? typeAt(buf, hdlr.payload + 8) : '';
  const ilstBox = kids.find(k => k.type === 'ilst');
  const atoms = ilstBox ? readBoxes(buf, ilstBox.payload, ilstBox.start + ilstBox.size) : [];
  const keysBoxIn = kids.find(k => k.type === 'keys');
  const keys = [];
  if (keysBoxIn) {
    const count = u32(buf, keysBoxIn.payload + 4);
    let o = keysBoxIn.payload + 8;
    for (let i = 0; i < count; i++) {
      const size = u32(buf, o);
      keys.push(new TextDecoder().decode(buf.subarray(o + 8, o + size)));
      o += size;
    }
  }
  return { hdlrType, atoms, keys };
}
function outputMetadata(out) {
  const top = readBoxes(out, 0, out.length);
  const moov = top.find(b => b.type === 'moov');
  const kids = readBoxes(out, moov.payload, moov.start + moov.size);
  const result = { udtaBoxes: [], topMetaBoxes: [], udtaMetas: [], topMetas: [], directUdta: [] };
  for (const k of kids) {
    if (k.type === 'udta') result.udtaBoxes.push(k);
    else if (k.type === 'meta') result.topMetaBoxes.push(k);
  }
  for (const u of result.udtaBoxes) {
    for (const k of readBoxes(out, u.payload, u.start + u.size)) {
      if (k.type === 'meta') result.udtaMetas.push(parseOutputMeta(out, k));
      else result.directUdta.push(k);
    }
  }
  for (const m of result.topMetaBoxes) result.topMetas.push(parseOutputMeta(out, m));
  return result;
}
function atomText(buf, a) {
  const kids = readBoxes(buf, a.payload, a.start + a.size);
  const d = kids.find(k => k.type === 'data');
  if (!d) return null;
  return new TextDecoder().decode(buf.subarray(d.payload + 8, d.start + d.size));
}
function atomRaw(buf, a) { return buf.subarray(a.start, a.start + a.size); }
function containsAscii(buf, text) {
  const needle = new TextEncoder().encode(text);
  outer: for (let i = 0; i + needle.length <= buf.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (buf[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}
// A file with no metadata at all gets exactly one canonical encoder tag and
// no fabricated artist or comment.
function assertCanonicalMeta(out, meta, label) {
  eq(meta.udtaBoxes.length, 1, label + ': exactly one moov/udta');
  eq(meta.udtaMetas.length, 1, label + ': udta carries one meta');
  const m = meta.udtaMetas[0];
  eq(m.hdlrType, 'mdir', label + ': udta meta hdlr mdir');
  const byType = (t) => m.atoms.filter(a => a.type === t);
  eq(byType('©too').length, 1, label + ': exactly one ©too atom');
  eq(atomText(out, byType('©too')[0]), TAG_TEXT, label + ': ©too equals TAG_TEXT');
  eq(byType('©ART').length, 0, label + ': no ©ART atom fabricated');
  eq(byType('©cmt').length, 0, label + ': no ©cmt atom fabricated');
  return m;
}

function stszBox(sizes) {
  const p = new Uint8Array(12 + sizes.length * 4);
  setU32(p, 8, sizes.length);
  sizes.forEach((s, i) => setU32(p, 12 + i * 4, s));
  return box('stsz', p);
}
function stscBox(entries) {
  const p = new Uint8Array(8 + entries.length * 12);
  setU32(p, 4, entries.length);
  entries.forEach(([first, perChunk, sdi], i) => {
    setU32(p, 8 + i * 12, first);
    setU32(p, 12 + i * 12, perChunk);
    setU32(p, 16 + i * 12, sdi);
  });
  return box('stsc', p);
}

// A sandbox whose engine returns deliberately corrupted bytes: patchContainer
// flips one byte of the chunk-offset table (or of a whole required box) before
// the adapter's verification runs.
function corruptingSandbox(fault) {
  const source = patcherSource() + `
;(function () {
  const E = globalThis.MacengFastStart;
  const orig = E.patchContainer;
  E.patchContainer = function (input) {
    const res = orig(input);
    const out = Uint8Array.from(res.bytes);
    const p = globalThis.__faultPatch(out);
    return { bytes: out, report: res.report, faultAt: p };
  };
})();
`;
  const sandbox = sandboxFor(source);
  sandbox.__faultPatch = fault;
  return sandbox.MacengMp4Patcher;
}

// Verifying a valid patch passes; tampering with the patched output, one byte
// of the stco sample table or of the ftyp box, makes it fail.

// Same two-track shape, but the video track has no stsz: its samples cannot be
// located, so verification must refuse deliberately instead of guessing. The
// audio tables are complete, so patchContainer itself still succeeds.
function buildMovieIncompleteTables() {
  const ftyp = ftypBox();
  const media = pattern(32 + 48, 7);
  const mdat = box('mdat', media);
  const base = ftyp.length + 8;
  const trakOf = (handler, timescale, duration, stbl) => box('trak', concat([
    tkhdBox(0, duration),
    box('mdia', concat([mdhdBox(0, timescale, duration), hdlrBox(handler), box('minf', stbl)]))
  ]));
  return concat([
    ftyp, mdat,
    box('moov', concat([
      mvhdBox(0, 1000, 40_000),
      trakOf('vide', 1000, 40_000, box('stbl', concat([stscBox([[1, 2, 1]]), stcoBox(base)]))),
      trakOf('soun', 48_000, 1_920_000, box('stbl', concat([stszBox([8, 8, 8, 8, 8, 8]), stscBox([[1, 6, 1]]), stcoBox(base + 32)]))),
      box('udta', new Uint8Array(0))
    ]))
  ]);
}

function verifyCase() {
  const input = buildMovie(goldenCfg());
  return caseResult('verify-valid-and-tampered', () => {
    const out = Uint8Array.from(patcher.patchContainer(input));
    eq(patcher._verify(input, out), true, 'valid patch verifies');

    const stco = findPayload(out, 'stco');
    const top = readBoxes(out, 0, out.length);
    const ftyp = top.find(b => b.type === 'ftyp').start + 4;
    for (const [label, offset] of [['stco table byte', stco + 8], ['ftyp type byte', ftyp]]) {
      const bad = Uint8Array.from(out);
      bad[offset] ^= 0xff;
      eq(patcher._verify(input, bad), false, 'tampered ' + label + ' fails verification');
    }
  });
}

// Corrupted patched output must make the public path throw (no bytes handed
// back), naming the reason: a mutated chunk-offset table is a structure
// failure, a mutated required box makes the output unreadable, and changed
// media bytes are a media failure.
const MSG_STRUCTURE = 'Struktur hasil patch tidak valid. Patch structure verification failed.';
const MSG_UNREADABLE = 'Hasil patch tidak dapat dibaca ulang. Patched output could not be re-read; patch verification failed.';
const MSG_MEDIA = 'Hasil patch gagal diverifikasi (video track berubah). Patch verification failed.';
const MSG_TABLES = 'Tabel sampel tidak lengkap (stsz/stsc/stco); patch tidak dapat diverifikasi. Incomplete sample table; patch could not be verified.';
const MSG_EMPTY = 'File kosong. Empty file.';

function corruptPublicPathCase(name, fault, expected) {
  const input = buildMovie(goldenCfg());
  return caseResult(name, () => {
    const p = corruptingSandbox(fault);
    let msg = null, result = null;
    try { result = p.processAndReport(input); } catch (e) { msg = e && e.message; }
    eq(result, null, 'no patched bytes returned');
    eq(msg, expected, 'throws the reason-specific error');
  });
}

function audioTrackCase() {
  const input = buildMovieWithAudio();
  return caseResult('verify-audio-track', () => {
    const out = Uint8Array.from(patcher.patchContainer(input));
    eq(patcher._verify(input, out), true, 'video+audio patch verifies');

    const mdat = readBoxes(out, 0, out.length).find(b => b.type === 'mdat');
    const videoByte = mdat.payload;          // first video sample
    const audioByte = mdat.payload + 32;     // first audio sample (32 bytes of video before it)

    // Both regions are before the trailing filler samples, so any change there
    // must be caught.
    for (const [label, offset] of [['video sample', videoByte], ['early audio sample', audioByte]]) {
      const bad = Uint8Array.from(out);
      bad[offset] ^= 0xff;
      eq(patcher._verify(input, bad), false, 'changed ' + label + ' fails verification');
    }
  });
}


// Full-table two-track fixture used by smart-interleave and amve tests.
function u32Bytes(v) { const b = new Uint8Array(4); setU32(b, 0, v); return b; }
function sttsBox(durations) {
  const runs = [];
  for (const d of durations) {
    const last = runs[runs.length - 1];
    if (last && last.delta === d) last.count++;
    else runs.push({ count: 1, delta: d });
  }
  const p = new Uint8Array(8 + runs.length * 8);
  setU32(p, 4, runs.length);
  runs.forEach((r, i) => { setU32(p, 8 + i * 8, r.count); setU32(p, 12 + i * 8, r.delta); });
  return box('stts', p);
}
function stssBox(keys) {
  const p = new Uint8Array(8 + keys.length * 4);
  setU32(p, 4, keys.length);
  keys.forEach((k, i) => setU32(p, 8 + i * 4, k));
  return box('stss', p);
}
function visualHeader(w, h) {
  const p = new Uint8Array(78);
  p[6] = 0; p[7] = 1;
  p[24] = w >> 8; p[25] = w & 0xff; p[26] = h >> 8; p[27] = h & 0xff;
  setU32(p, 28, 0x00480000); setU32(p, 32, 0x00480000);
  p[40] = 0; p[41] = 1;
  setU32(p, 74, 0x0018);
  p[76] = 0xff; p[77] = 0xff;
  return p;
}
function avcCBox() { return box('avcC', Uint8Array.from([1, 0x64, 0, 0x2a, 0xff, 0xe1, 0, 0])); }
function videoStsdBox(amvePayload) {
  const parts = [visualHeader(640, 360), avcCBox()];
  if (amvePayload) parts.push(box('amve', amvePayload));
  return box('stsd', concat([new Uint8Array(4), u32Bytes(1), box('avc1', concat(parts))]));
}
function stcoListBox(offsets) {
  const p = new Uint8Array(8 + offsets.length * 4);
  setU32(p, 4, offsets.length);
  offsets.forEach((v, i) => setU32(p, 8 + i * 4, v));
  return box('stco', p);
}
function buildInterleaveFixture({ layout = 'segregated', amvePayload = null } = {}) {
  const ftyp = ftypBox();
  const vSizes = [16, 16, 16, 16];
  const aSizes = [8, 8, 8, 8, 8, 8];
  const vData = vSizes.map((n, i) => pattern(n, 10 + i));
  const aData = aSizes.map((n, i) => pattern(n, 30 + i));
  const order = [];
  if (layout === 'segregated') {
    for (let i = 0; i < vData.length; i++) order.push({ kind: 'v', i });
    for (let i = 0; i < aData.length; i++) order.push({ kind: 'a', i });
  } else {
    for (let i = 0; i < Math.max(vData.length, aData.length); i++) {
      if (i < vData.length) order.push({ kind: 'v', i });
      if (i < aData.length) order.push({ kind: 'a', i });
    }
  }
  const mediaParts = [];
  let rel = 0;
  const vOff = [], aOff = [];
  for (const op of order) {
    const data = op.kind === 'v' ? vData[op.i] : aData[op.i];
    if (op.kind === 'v') vOff[op.i] = rel; else aOff[op.i] = rel;
    mediaParts.push(data);
    rel += data.length;
  }
  const media = concat(mediaParts);
  const mdat = box('mdat', media);
  const base = ftyp.length + 8;
  const vStbl = box('stbl', concat([
    videoStsdBox(amvePayload),
    sttsBox([3000, 3000, 3000, 3000]),
    stssBox([1, 3]),
    stscBox([[1, 1, 1]]),
    stszBox(vSizes),
    stcoListBox(vOff.map(o => base + o))
  ]));
  const aStbl = box('stbl', concat([
    sttsBox([1024, 1024, 1024, 1024, 1024, 1024]),
    stscBox([[1, 1, 1]]),
    stszBox(aSizes),
    stcoListBox(aOff.map(o => base + o))
  ]));
  const trakOf = (handler, timescale, duration, stbl) => box('trak', concat([
    tkhdBox(0, duration),
    box('mdia', concat([mdhdBox(0, timescale, duration), hdlrBox(handler), box('minf', stbl)]))
  ]));
  const moov = box('moov', concat([
    mvhdBox(0, 1000, 40_000),
    trakOf('vide', 90000, 12000, vStbl),
    trakOf('soun', 48000, 6144, aStbl),
    box('udta', new Uint8Array(0))
  ]));
  return concat([ftyp, mdat, moov]);
}

// Reads per-sample bytes in sample order from a patched file, using its
// stsz/stsc/stco tables. Test-only mirror of the span walk.
function sampleBytesOf(buf, handler) {
  const top = readBoxes(buf, 0, buf.length);
  const moov = top.find(b => b.type === 'moov');
  const moovKids = readBoxes(buf, moov.payload, moov.start + moov.size);
  const trak = moovKids.find(t => {
    if (t.type !== 'trak') return false;
    const tk = readBoxes(buf, t.payload, t.start + t.size);
    const mdia = tk.find(k => k.type === 'mdia');
    const mk = readBoxes(buf, mdia.payload, mdia.start + mdia.size);
    const hdlr = mk.find(k => k.type === 'hdlr');
    return typeAt(buf, hdlr.payload + 8) === handler;
  });
  const tk = readBoxes(buf, trak.payload, trak.start + trak.size);
  const mdia = tk.find(k => k.type === 'mdia');
  const mk = readBoxes(buf, mdia.payload, mdia.start + mdia.size);
  const minf = mk.find(k => k.type === 'minf');
  const stbl = readBoxes(buf, minf.payload, minf.start + minf.size).find(k => k.type === 'stbl');
  const stblKids = readBoxes(buf, stbl.payload, stbl.start + stbl.size);
  const stsz = stblKids.find(k => k.type === 'stsz');
  const stsc = stblKids.find(k => k.type === 'stsc');
  const stco = stblKids.find(k => k.type === 'stco');
  const n = u32(buf, stsz.payload + 8);
  const sizes = [];
  for (let i = 0; i < n; i++) sizes.push(u32(buf, stsz.payload + 12 + i * 4));
  const rows = [];
  const sc = u32(buf, stsc.payload + 4);
  for (let i = 0; i < sc; i++) rows.push([u32(buf, stsc.payload + 8 + i * 12), u32(buf, stsc.payload + 12 + i * 12)]);
  const co = u32(buf, stco.payload + 4);
  const outs = [];
  let si = 0;
  for (let ci = 0; ci < co && si < n; ci++) {
    let spc = rows[0][1];
    for (const r of rows) if (r[0] <= ci + 1) spc = r[1];
    let pos = u32(buf, stco.payload + 8 + ci * 4);
    for (let j = 0; j < spc && si < n; j++) {
      outs.push(buf.slice(pos, pos + sizes[si]));
      pos += sizes[si];
      si++;
    }
  }
  return outs;
}

function interleaveCase() {
  const input = buildInterleaveFixture({ layout: 'segregated' });
  return caseResult('smart-interleave-segregated', () => {
    const res = patcher.patchWithReport(input);
    eq(res.report.interleaved, true, 'segregated layout is rebuilt');
    const out = Uint8Array.from(res.bytes);
    eq(patcher._verifyDetailed(input, out).ok, true, 'interleaved output verifies');
    const vIn = sampleBytesOf(input, 'vide');
    const vOut = sampleBytesOf(out, 'vide');
    eq(vOut.length, vIn.length, 'video sample count preserved');
    for (let i = 0; i < vIn.length; i++) eqBytes(vOut[i], vIn[i], 'video sample ' + i + ' byte-identical');
    const aIn = sampleBytesOf(input, 'soun');
    const aOut = sampleBytesOf(out, 'soun');
    eq(aOut.length, aIn.length, 'audio sample count preserved');
    // First two audio samples stay byte-identical; last four are filler.
    for (let i = 0; i < aIn.length - 4; i++) eqBytes(aOut[i], aIn[i], 'early audio sample ' + i + ' byte-identical');
    eq(containsAscii(out, 'UploadMacengMethod'), true, 'metadata tag written');
  });
}

function interleaveHealthyCase() {
  const input = buildInterleaveFixture({ layout: 'interleaved' });
  return caseResult('smart-interleave-healthy-untouched', () => {
    const res = patcher.patchWithReport(input);
    eq(res.report.interleaved, false, 'healthy interleaved layout is not rebuilt');
    const out = Uint8Array.from(res.bytes);
    eq(patcher._verifyDetailed(input, out).ok, true, 'output verifies');
  });
}

function amveCase() {
  const payload = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
  const input = buildInterleaveFixture({ layout: 'interleaved' });
  return caseResult('amve-injection', () => {
    const out = Uint8Array.from(patcher.processAndReport(input, { sourceAmve: payload }).bytes);
    eq(patcher._verifyDetailed(input, out).ok, true, 'output with amve verifies');
    const got = patcher.extractAmve(out);
    eq(!!got, true, 'extractAmve finds injected box');
    if (got) eqBytes(got, payload, 'amve payload preserved');
    const vIn = sampleBytesOf(input, 'vide');
    const vOut = sampleBytesOf(out, 'vide');
    for (let i = 0; i < vIn.length; i++) eqBytes(vOut[i], vIn[i], 'video sample ' + i + ' untouched');

    const again = Uint8Array.from(patcher.patchWithReport(out, { sourceAmve: payload }).bytes);
    eq(patcher._verifyDetailed(out, again).ok, true, 'idempotent re-patch verifies');
    const after = patcher.extractAmve(again);
    if (after) eqBytes(after, payload, 'amve payload kept without duplication');
  });
}

function amveExistingCase() {
  const payload = Uint8Array.from([9, 8, 7, 6, 5, 4, 3, 2]);
  const input = buildInterleaveFixture({ layout: 'interleaved', amvePayload: payload });
  return caseResult('amve-existing-preserved', () => {
    const got = patcher.extractAmve(input);
    eq(!!got, true, 'extractAmve reads source box');
    if (got) eqBytes(got, payload, 'source amve payload');
    const out = Uint8Array.from(patcher.patchWithReport(input, { sourceAmve: payload }).bytes);
    eq(patcher._verifyDetailed(input, out).ok, true, 'verification passes');
    const after = patcher.extractAmve(out);
    if (after) eqBytes(after, payload, 'existing amve kept');
  });
}

// Pre-existing mdir iTunes metadata (multiple udta boxes + QuickTime direct
// atoms): only encoder tags are updated to TAG_TEXT; artist, comment, title,
// artwork, ©day and every other metadata box/atom are preserved; no new
// metadata box is appended when an encoder already existed.
function metadataMdirCase() {
  const covrAtom = box('covr', Uint8Array.from([0x00, 0x00, 0x00, 0x0d, 0x00, 0x00, 0x00, 0x00, 0xde, 0xad, 0xbe, 0xef, 0x01]));
  const dayBytes = new TextEncoder().encode('2024-01-02');
  const dayAtom = box('©day', concat([Uint8Array.from([0, 4, 0, 0]), dayBytes]));
  const firstUdta = box('udta', mdirMeta([
    ilstAtom('©too', 'OldEncoder v1'),
    ilstAtom('©ART', 'Old Artist'),
    ilstAtom('©cmt', 'Old Device Comment'),
    ilstAtom('©nam', 'My Title'),
    covrAtom
  ]));
  const secondUdta = box('udta', concat([
    ilstAtom('©too', 'Old Direct Encoder'),
    ilstAtom('©ART', 'Old Direct Artist'),
    ilstAtom('©cmt', 'Old Direct Comment'),
    dayAtom
  ]));
  const input = buildMovieWithAudio([firstUdta, secondUdta, box('udta', new Uint8Array(0))]);
  return caseResult('metadata-mdir-sanitize', () => {
    const out = Uint8Array.from(patcher.patchContainer(input));
    const meta = outputMetadata(out);
    eq(meta.udtaBoxes.length, 3, 'all three existing udta boxes preserved');
    eq(meta.udtaMetas.length, 1, 'existing mdir meta preserved');
    const m = meta.udtaMetas[0];
    eq(m.hdlrType, 'mdir', 'mdir handler preserved');
    const byType = (t) => m.atoms.filter(a => a.type === t);
    eq(byType('©too').length, 1, 'exactly one ©too atom');
    eq(atomText(out, byType('©too')[0]), TAG_TEXT, '©too updated to TAG_TEXT');
    eq(byType('©ART').length, 1, '©ART preserved');
    eq(atomText(out, byType('©ART')[0]), 'Old Artist', '©ART value preserved');
    eq(byType('©cmt').length, 1, '©cmt preserved');
    eq(atomText(out, byType('©cmt')[0]), 'Old Device Comment', '©cmt value preserved');
    const nam = byType('©nam');
    eq(nam.length, 1, 'unrelated ©nam preserved');
    eq(atomText(out, nam[0]), 'My Title', '©nam value preserved');
    const covr = byType('covr');
    eq(covr.length, 1, 'unrelated covr preserved');
    eqBytes(atomRaw(out, covr[0]), covrAtom, 'covr bytes preserved');

    const directByType = (t) => meta.directUdta.filter(a => a.type === t);
    eq(directByType('©too').length, 1, 'direct ©too updated in place');
    eq(atomText(out, directByType('©too')[0]), TAG_TEXT, 'direct ©too equals TAG_TEXT');
    eq(directByType('©ART').length, 1, 'direct ©ART preserved');
    eq(atomText(out, directByType('©ART')[0]), 'Old Direct Artist', 'direct ©ART value preserved');
    eq(directByType('©cmt').length, 1, 'direct ©cmt preserved');
    eq(atomText(out, directByType('©cmt')[0]), 'Old Direct Comment', 'direct ©cmt value preserved');
    const directDay = directByType('©day');
    eq(directDay.length, 1, 'direct ©day preserved');
    eqBytes(atomRaw(out, directDay[0]), dayAtom, 'direct ©day bytes preserved');

    for (const old of ['OldEncoder', 'Old Direct Encoder']) {
      eq(containsAscii(out, old), false, 'old encoder removed: ' + old);
    }
    eq(containsAscii(out, 'https://tiktok.com/@maceng.3gp'), false, 'no URL/handle written to metadata');
    eq(patcher._verify(input, out), true, 'patched output verifies untouched');
    eq(patcher._verifyDetailed(input, out).ok, true, 'detailed verification passes');
  });
}

// Top-level moov/meta with handler mdta: only the keyed encoder entry is
// updated to TAG_TEXT; artist, comment and unrelated keyed entries survive.
function metadataMdtaCase() {
  const names = ['encoder', 'artist', 'comment', 'com.apple.quicktime.title'];
  const values = ['Old Mdta Encoder', 'Old Mdta Artist', 'Old Mdta Comment', 'Kept Value'];
  const mdta = mdtaMeta(names, values);
  const input = buildMovieWithAudio([mdta, box('udta', new Uint8Array(0))]);
  return caseResult('metadata-mdta-sanitize', () => {
    const out = Uint8Array.from(patcher.patchContainer(input));
    const meta = outputMetadata(out);
    eq(meta.topMetaBoxes.length, 1, 'existing mdta meta kept at moov/meta');
    eq(meta.udtaBoxes.length, 1, 'existing udta kept, no extra canonical udta appended');
    eq(meta.udtaMetas.length, 0, 'empty udta stays empty (no fabricated mdir meta)');
    const m = meta.topMetas[0];
    eq(m.hdlrType, 'mdta', 'mdta handler preserved');
    eq(m.keys.length, 4, 'keys box preserved');
    eq(m.atoms.length, 4, 'all four mdta entries preserved');
    const byKey = {};
    for (const atom of m.atoms) {
      const idx = u32(out, atom.start + 4);
      byKey[m.keys[idx - 1]] = atomText(out, atom);
    }
    eq(byKey['encoder'], TAG_TEXT, 'mdta encoder updated to TAG_TEXT');
    eq(byKey['artist'], 'Old Mdta Artist', 'mdta artist preserved');
    eq(byKey['comment'], 'Old Mdta Comment', 'mdta comment preserved');
    eq(byKey['com.apple.quicktime.title'], 'Kept Value', 'unrelated mdta value preserved');
    eq(u32(out, m.atoms[3].start + 4), 4, 'unrelated entry keeps its key index');
    eq(containsAscii(out, 'Old Mdta Encoder'), false, 'old mdta encoder value removed');
    eq(containsAscii(out, 'https://tiktok.com/@maceng.3gp'), false, 'no URL/handle written to metadata');
    eq(patcher._verify(input, out), true, 'patched output verifies untouched');
    eq(patcher._verifyDetailed(input, out).ok, true, 'detailed verification passes');
  });
}

// No existing metadata at all: exactly one canonical udta/tag pair is added
// and the media layout still verifies.
function metadataNoneCase() {
  const input = buildMovieWithAudio([]);
  return caseResult('metadata-none-existing', () => {
    const out = Uint8Array.from(patcher.patchContainer(input));
    const meta = outputMetadata(out);
    assertCanonicalMeta(out, meta, 'none');
    eq(meta.topMetaBoxes.length, 0, 'no stray top-level meta');
    eq(meta.directUdta.length, 0, 'no stray direct udta atoms');
    eq(patcher._verify(input, out), true, 'patched output verifies untouched');
    eq(patcher._verifyDetailed(input, out).ok, true, 'detailed verification passes');
  });
}

// A structurally parseable file whose video sample table is incomplete must be
// refused with the specific reason, not silently patched or generically failed.
function incompleteTablesCase() {
  const input = buildMovieIncompleteTables();
  return caseResult('incomplete-tables-throws', () => {
    const raw = sandboxFor(patcherSource()).MacengFastStart.patchContainer(input).bytes;
    const detail = patcher._verifyDetailed(input, Uint8Array.from(raw));
    eq(detail.ok, false, 'verification fails');
    eq(detail.reason, 'tables', 'reason names the incomplete sample table');

    let msg = null, result = null;
    try { result = patcher.processAndReport(input); } catch (e) { msg = e && e.message; }
    eq(result, null, 'no patched bytes returned');
    eq(msg, MSG_TABLES, 'throws the incomplete-table error');
  });
}

// Zero-byte inputs are refused from the descriptor (or the empty buffer) before
// anything is read, allocated or patched.
function emptyFileCase() {
  return caseResult('empty-file-throws', () => {
    let msg = null, result = null;
    try { result = patcher.processAndReport({ size: 0, type: 'video/mp4' }); } catch (e) { msg = e && e.message; }
    eq(result, null, 'no bytes produced for a zero-byte stub');
    eq(msg, MSG_EMPTY, 'zero-byte stub throws the empty-file error');

    let abMsg = null;
    try { patcher.processAndReport(new ArrayBuffer(0)); } catch (e) { abMsg = e && e.message; }
    eq(abMsg, MSG_EMPTY, 'empty ArrayBuffer rejected from byteLength');

    let viewMsg = null;
    try { patcher.processAndReport(new DataView(new ArrayBuffer(0))); } catch (e) { viewMsg = e && e.message; }
    eq(viewMsg, MSG_EMPTY, 'empty view rejected from byteLength');
  });
}

// toU8 must not copy an existing Uint8Array (1 GB uploads would double).
function noCopyCase() {
  return caseResult('toU8-no-copy', () => {
    const u8 = new Uint8Array(64);
    eq(patcher._toU8(u8) === u8, true, 'Uint8Array returned as the same instance');
    const ab = new ArrayBuffer(16);
    const wrapped = patcher._toU8(new DataView(ab, 4, 8));
    // Cross-realm by construction (the patcher runs in a vm context), so
    // instanceof would be false even for a real Uint8Array.
    eq(ArrayBuffer.isView(wrapped) && wrapped.BYTES_PER_ELEMENT === 1, true, 'data view wrapped as a byte array');
    eq(wrapped.buffer === ab, true, 'wrapper keeps the same buffer');
    eq(wrapped.byteOffset, 4, 'wrapper keeps the same offset');
    eq(wrapped.byteLength, 8, 'wrapper keeps the same length');

    const ab2 = new ArrayBuffer(32);
    const viewAb = patcher._toU8(ab2);
    eq(viewAb.buffer === ab2, true, 'ArrayBuffer wrapped as a view, not copied');
    eq(viewAb.byteLength, 32, 'view covers the whole buffer');
  });
}

// > 4 GiB is refused from the descriptor alone, before any read/allocation.
function sizeGuardCase() {
  return caseResult('size-guard-4gib', () => {
    const stub = { size: 0x100000000, type: 'video/mp4' };
    eq(patcher._tooLarge(stub), true, '4 GiB + 1 rejected by the guard');
    eq(patcher._tooLarge({ size: 0xffffffff, type: 'video/mp4' }), false, '4 GiB - 1 accepted by the guard');
    eq(patcher._tooLarge({ byteLength: 0x100000000 }), true, 'byteLength alone trips the size guard');
    let msg = '';
    try { patcher.processAndReport(stub); } catch (e) { msg = e.message; }
    eq(msg, 'File > 4 GB tidak didukung. File too large (max 4 GB).', 'public path rejects the stub with the expected message');
  });
}

// ------------------------------------------------------------------- main

const results = [];
for (const cfg of v1Configs()) results.push(runV1(cfg.name, cfg));
results.push(v0Case());
results.push(mixedV1TkhdV0Mvhd());
results.push(verifyCase());
results.push(corruptPublicPathCase('corrupt-stco-throws', (out) => { const o = findPayload(out, 'stco') + 8; out[o] ^= 0xff; return o; }, MSG_STRUCTURE));
results.push(corruptPublicPathCase('corrupt-ftyp-throws', (out) => { const o = readBoxes(out, 0, out.length).find(b => b.type === 'ftyp').start + 4; out[o] ^= 0xff; return o; }, MSG_UNREADABLE));
results.push(corruptPublicPathCase('corrupt-media-throws', (out) => { const o = readBoxes(out, 0, out.length).find(b => b.type === 'mdat').payload; out[o] ^= 0xff; return o; }, MSG_MEDIA));
results.push(audioTrackCase());
results.push(interleaveCase());
results.push(interleaveHealthyCase());
results.push(amveCase());
results.push(amveExistingCase());
results.push(incompleteTablesCase());
results.push(emptyFileCase());
results.push(noCopyCase());
results.push(sizeGuardCase());
results.push(metadataMdirCase());
results.push(metadataMdtaCase());
results.push(metadataNoneCase());

const width = Math.max(...results.map(r => r.name.length), 8);
console.log(PATCHER_LABEL);
console.log('case'.padEnd(width) + '  checks  result');
for (const r of results) console.log(r.name.padEnd(width) + '  ' + String(r.checks).padStart(6) + '  ' + (r.ok ? 'PASS' : 'FAIL'));

if (failures.length) {
  console.error('\nFAILURES:');
  for (const f of failures) console.error('  ' + f);
  process.exit(1);
}
console.log('\nall ' + results.length + ' cases passed (' + checks + ' checks)');
