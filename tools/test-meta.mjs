#!/usr/bin/env node
// Regression tests for src/meta.js: resolution is read from the visual sample
// entry only. Non-visual, unusual or truncated stsd entries must report null
// dimensions (rendered as an em dash) instead of a garbage number.
//
// Builds synthetic MP4s in memory and runs src/meta.js through a vm sandbox.
// Exit code 0 = all cases pass.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const META_PATH = new URL('../src/meta.js', import.meta.url);

// ---------------------------------------------------------------- builder

function setU32(b, o, v) { new DataView(b.buffer, b.byteOffset + o, 4).setUint32(0, v >>> 0, false); }
function setU16(b, o, v) { new DataView(b.buffer, b.byteOffset + o, 2).setUint16(0, v, false); }
function setType(b, o, t) { for (let i = 0; i < 4; i++) b[o + i] = t.charCodeAt(i); }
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

function ftypBox() {
  const p = new Uint8Array(16);
  setType(p, 0, 'isom');
  setU32(p, 4, 512);
  for (const [i, t] of ['isom', 'iso2', 'avc1', 'mp41'].entries()) setType(p, 8 + i * 4, t);
  return box('ftyp', p);
}

function hdlrBox(handler) {
  const p = new Uint8Array(24);
  setType(p, 8, handler);
  return box('hdlr', p);
}

// avcC payload: version, profile indication, compatibility, level indication.
function avcCBox(profile, level) {
  const p = new Uint8Array(4);
  p[0] = 1; p[1] = profile; p[2] = 0x00; p[3] = level;
  return box('avcC', p);
}

// VisualSampleEntry content: width/height sit at +24/+26, child boxes at +78.
function visualEntry(type, w, h, children) {
  const base = new Uint8Array(78);
  setU16(base, 24, w);
  setU16(base, 26, h);
  setU16(base, 40, 1); // frame_count
  const content = concat([base, ...children]);
  return box(type, content);
}

function stsdBox(entry) {
  const head = new Uint8Array(8);
  setU32(head, 4, 1); // entry_count
  return box('stsd', concat([head, entry]));
}

function movieFromStbl(stbl) {
  const minf = box('minf', stbl);
  const mdia = box('mdia', concat([hdlrBox('vide'), minf]));
  const trak = box('trak', mdia);
  return concat([ftypBox(), box('moov', trak)]);
}
function movie(stsd) { return movieFromStbl(box('stbl', stsd)); }

function utf8Bytes(s) { return new TextEncoder().encode(s); }

function size64Box(type, payload) {
  const out = new Uint8Array(16 + payload.length);
  setU32(out, 0, 1);
  setType(out, 4, type);
  new DataView(out.buffer).setBigUint64(8, BigInt(out.length), false);
  out.set(payload, 16);
  return out;
}

function size0Box(type, payload) {
  const out = new Uint8Array(8 + payload.length);
  setU32(out, 0, 0);
  setType(out, 4, type);
  out.set(payload, 8);
  return out;
}

// iTunes/QuickTime data atom: version/flags(4) + locale(4) + payload.
function dataBox(dataType, bytes) {
  const head = new Uint8Array(8);
  setU32(head, 0, dataType & 0xffffff);
  return box('data', concat([head, bytes]));
}

function textAtom(key, text) { return box(key, dataBox(1, utf8Bytes(text))); }
function imageAtom(key, bytes) { return box(key, dataBox(13, bytes)); }

function metaBox(handler, children) {
  return box('meta', concat([new Uint8Array(4), hdlrBox(handler), ...children]));
}

function ilstBox(atoms) { return box('ilst', concat(atoms)); }
function mdirMeta(atoms) { return metaBox('mdir', [ilstBox(atoms)]); }

function keysBox(names) {
  const head = new Uint8Array(8);
  setU32(head, 4, names.length);
  const parts = [head];
  for (const name of names) {
    const nb = utf8Bytes(name);
    const e = new Uint8Array(8 + nb.length);
    setU32(e, 0, e.length);
    setType(e, 4, 'mdta');
    e.set(nb, 8);
    parts.push(e);
  }
  return box('keys', concat(parts));
}

function indexedBox(idx, payload) {
  const out = new Uint8Array(8 + payload.length);
  setU32(out, 0, out.length);
  setU32(out, 4, idx);
  out.set(payload, 8);
  return out;
}

function mdtaMeta(names, entries) {
  return metaBox('mdta', [keysBox(names), ilstBox(entries)]);
}

function udtaDirectAtom(type, text) {
  const tb = utf8Bytes(text);
  const p = new Uint8Array(4 + tb.length);
  setU16(p, 0, tb.length);
  setU16(p, 2, 0);
  p.set(tb, 4);
  return box(type, p);
}

function mdhdBox(ts, dur) {
  const p = new Uint8Array(20);
  setU32(p, 12, ts);
  setU32(p, 16, dur);
  return box('mdhd', p);
}

function sttsBox(count, delta) {
  const p = new Uint8Array(16);
  setU32(p, 4, 1);
  setU32(p, 8, count);
  setU32(p, 12, delta);
  return box('stts', p);
}

function nclxBox(transfer) {
  const p = new Uint8Array(11);
  setType(p, 0, 'nclx');
  setU16(p, 4, 9);
  setU16(p, 6, transfer);
  setU16(p, 8, 9);
  p[10] = 1;
  return box('colr', p);
}

function hvcCBox(profile, level = 120) {
  const p = new Uint8Array(13);
  p[0] = 1;
  p[1] = profile;
  p[12] = level;
  return box('hvcC', p);
}

function mdcvBox() { return box('mdcv', new Uint8Array(24)); }

// v0 tkhd carrying a display transform; matrix starts at payload offset 40.
function tkhdBox(rotate = 0) {
  const p = new Uint8Array(84);
  const dv = new DataView(p.buffer);
  const identity = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];
  const rotated = [0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000];
  const values = rotate === 90 ? rotated : identity;
  for (let i = 0; i < 9; i++) dv.setInt32(40 + i * 4, values[i]);
  return box('tkhd', p);
}

function buildMovie({
  entryType = 'avc1', w = 1080, h = 1920, kids = [], entry = null,
  mdhd = null, stts = null, moovExtra = [], moovMeta = null, udta = null,
  audio = false, topBefore = null, topAfter = [], tkhd = null,
} = {}) {
  const stsd = stsdBox(entry || visualEntry(entryType, w, h, kids));
  const stblKids = [stsd];
  if (stts) stblKids.push(stts);
  const minf = box('minf', box('stbl', concat(stblKids)));
  const mdiaKids = [hdlrBox('vide')];
  if (mdhd) mdiaKids.push(mdhd);
  mdiaKids.push(minf);
  const trak = box('trak', concat([...(tkhd ? [tkhd] : []), box('mdia', concat(mdiaKids))]));
  const moovKids = [];
  if (audio) moovKids.push(box('trak', box('mdia', hdlrBox('soun'))));
  moovKids.push(trak);
  if (udta) moovKids.push(udta);
  if (moovMeta) moovKids.push(moovMeta);
  moovKids.push(...moovExtra);
  const top = [ftypBox()];
  if (topBefore) top.push(topBefore);
  top.push(box('moov', concat(moovKids)));
  top.push(...topAfter);
  return concat(top);
}

function warningCodes(a) { return a.warnings.map((w) => w.code); }
function warning(a, code) { return a.warnings.find((w) => w.code === code) || null; }

// ---------------------------------------------------------------- meta

function loadMeta(path) {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(path, 'utf8'), sandbox, { filename: String(path) });
  if (!sandbox.MacengMeta) throw new Error('meta did not export MacengMeta');
  return sandbox.MacengMeta;
}
const meta = loadMeta(META_PATH);

// ---------------------------------------------------------------- checks

const failures = [];
let current = '';
let checks = 0;

function eq(actual, expected, label) {
  checks++;
  if (actual !== expected) failures.push(`${current}: ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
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

// ---------------------------------------------------------------- cases

const results = [];

results.push(caseResult('avc1-dimensions', () => {
  const bytes = movie(stsdBox(visualEntry('avc1', 1080, 1920, [avcCBox(100, 40)])));
  const m = meta.parse(bytes);
  eq(m.w, 1080, 'width from VisualSampleEntry');
  eq(m.h, 1920, 'height from VisualSampleEntry');
  eq(meta.fmt.res(m), '1080×1920', 'formatted resolution string unchanged');
  eq(m.codecKey, 'avc', 'codec key');
  eq(m.codec, 'H.264 High L4.0', 'codec string');
}));

results.push(caseResult('non-visual-stsd-null', () => {
  // Audio sample entry inside a video handler: no width/height fields.
  const content = new Uint8Array(28);
  setU16(content, 24, 0xdead); // garbage where a visual entry would hold width/height
  setU16(content, 26, 0xbeef);
  const audio = box('mp4a', content);
  const m = meta.parse(movie(stsdBox(audio)));
  eq(m.w, null, 'width is null for a non-visual entry');
  eq(m.h, null, 'height is null for a non-visual entry');
  eq(meta.fmt.res(m), '-', 'formatted resolution placeholder is hyphen');
}));

results.push(caseResult('unusual-stsd-null', () => {
  const m = meta.parse(movie(stsdBox(visualEntry('zzzz', 0xdead, 0xbeef, []))));
  eq(m.w, null, 'width is null for an unknown entry type');
  eq(m.h, null, 'height is null for an unknown entry type');
  eq(meta.fmt.res(m), '-', 'formatted resolution placeholder is hyphen');
}));

results.push(caseResult('truncated-stsd-null', () => {
  // Visual type, but the entry is too short to hold width/height.
  const m = meta.parse(movie(stsdBox(box('avc1', new Uint8Array(10)))));
  eq(m.w, null, 'width is null for a truncated entry');
  eq(m.h, null, 'height is null for a truncated entry');
  eq(meta.fmt.res(m), '-', 'formatted resolution placeholder is hyphen');
}));

results.push(caseResult('no-stsd-null', () => {
  const m = meta.parse(movieFromStbl(box('stbl', new Uint8Array(0))));
  eq(m.w, null, 'width is null without an stsd');
  eq(m.h, null, 'height is null without an stsd');
  eq(meta.fmt.res(m), '-', 'formatted resolution placeholder is hyphen');
}));

results.push(caseResult('tags-mdir', () => {
  const bytes = buildMovie({
    udta: box('udta', mdirMeta([
      textAtom('©too', 'UploadMacengMethod https://tiktok.com/@maceng.3gp'),
      textAtom('©ART', 'UploadMacengMethod'),
      textAtom('©cmt', 'old comment'),
      textAtom('©nam', 'Café 🎬'),
      imageAtom('covr', new Uint8Array(100)),
    ])),
  });
  const a = meta.analyze(bytes);
  eq(a.tags.length, 5, 'tag count');
  eq(a.tags[0].key, '©too', 'too key');
  eq(a.tags[0].value, 'UploadMacengMethod https://tiktok.com/@maceng.3gp', 'too value');
  eq(a.tags[0].kind, 'text', 'too kind');
  eq(a.tags[1].key, '©ART', 'ART key');
  eq(a.tags[1].value, 'UploadMacengMethod', 'ART value');
  eq(a.tags[2].key, '©cmt', 'cmt key');
  eq(a.tags[3].value, 'Café 🎬', 'utf8 multi-byte decode');
  eq(a.tags[4].key, 'covr', 'covr key');
  eq(a.tags[4].kind, 'image', 'covr kind');
  eq(a.tags[4].size, 100, 'covr byte size');
  eq(meta.fmt.tag(a.tags[0]), '©too: UploadMacengMethod https://tiktok.com/@maceng.3gp', 'fmt.tag text');
  eq(meta.fmt.tag(a.tags[4]), 'covr: 100 B', 'fmt.tag image size');
  const m = meta.parse(bytes);
  eq(m.w, 1080, 'parse keeps width');
  eq(m.codecKey, 'avc', 'parse keeps codecKey');
}));

results.push(caseResult('tags-mdta', () => {
  const bytes = buildMovie({
    moovMeta: mdtaMeta(
      ['com.apple.quicktime.software', 'com.apple.quicktime.comment'],
      [
        indexedBox(1, dataBox(1, utf8Bytes('Lavf60.16.100'))),
        indexedBox(2, dataBox(1, utf8Bytes('hello mdta'))),
      ],
    ),
  });
  const a = meta.analyze(bytes);
  eq(a.tags.length, 2, 'mdta tag count');
  eq(a.tags[0].key, 'com.apple.quicktime.software', 'mdta key 1');
  eq(a.tags[0].value, 'Lavf60.16.100', 'mdta value 1');
  eq(a.tags[1].key, 'com.apple.quicktime.comment', 'mdta key 2');
  eq(a.tags[1].value, 'hello mdta', 'mdta value 2');
}));

results.push(caseResult('tags-udta-direct', () => {
  const bytes = buildMovie({
    udta: box('udta', concat([
      box('free', new Uint8Array(4)),
      udtaDirectAtom('©nam', 'Direct title'),
      box('©ART', utf8Bytes('Raw artist')),
    ])),
  });
  const a = meta.analyze(bytes);
  eq(a.tags.length, 2, 'direct tag count');
  eq(a.tags[0].key, '©nam', 'direct key');
  eq(a.tags[0].value, 'Direct title', 'direct length-prefixed utf8');
  eq(a.tags[1].key, '©ART', 'raw fallback key');
  eq(a.tags[1].value, 'Raw artist', 'direct raw text fallback');
}));

results.push(caseResult('atoms-order', () => {
  const mdat1 = box('mdat', new Uint8Array(32));
  const bytes = buildMovie({
    topAfter: [
      box('free', new Uint8Array(0)),
      mdat1,
      size64Box('mdat', new Uint8Array(10)),
      size0Box('free', new Uint8Array(5)),
    ],
  });
  const a = meta.analyze(bytes);
  eq(a.atoms.map((x) => x.type).join(','), 'ftyp,moov,free,mdat,mdat,free', 'top-level atom types in order');
  eq(a.atoms[0].offset, 0, 'ftyp offset');
  eq(a.atoms[0].size, 24, 'ftyp size');
  let chain = true;
  for (let i = 1; i < a.atoms.length; i++) if (a.atoms[i].offset !== a.atoms[i - 1].offset + a.atoms[i - 1].size) chain = false;
  eq(chain, true, 'atom offsets are contiguous');
  eq(a.atoms[2].size, 8, 'empty free size');
  eq(a.atoms[3].size, mdat1.length, 'mdat size');
  eq(a.atoms[4].size, 26, '64-bit size box size');
  eq(a.atoms[5].size, 13, 'size 0 box runs to EOF');
  eq(a.atoms[a.atoms.length - 1].offset + a.atoms[a.atoms.length - 1].size, bytes.length, 'last atom ends at file length');
  const kids = a.moovChildren.map((x) => x.type);
  eq(kids.includes('trak'), true, 'moovChildren includes trak');
  eq(a.moovChildren.every((x) => x.size >= 8 && x.offset >= a.atoms[1].offset), true, 'moovChildren offsets/sizes');
  eq(meta.fmt.atom(a.atoms[0]), 'ftyp (24 B)', 'fmt.atom formatting');
}));

results.push(caseResult('analyze-fragmented-multi-mdat', () => {
  const a = meta.analyze(buildMovie({
    topAfter: [
      box('moof', new Uint8Array(0)),
      box('sidx', new Uint8Array(0)),
      box('mdat', new Uint8Array(16)),
      box('mdat', new Uint8Array(16)),
    ],
  }));
  eq(a.warnings.some((w) => w.code === 'fragmented' && w.types.join(',') === 'moof,sidx'), true, 'fragmented warning with types');
  eq(a.warnings.some((w) => w.code === 'multi-mdat' && w.count === 2), true, 'multi-mdat warning with count');
  eq(a.warnings.some((w) => w.code === 'no-audio'), true, 'no-audio info when no soun track');
  eq(a.warnings.some((w) => w.code === 'hdr'), false, 'no hdr warning for SDR');
  eq(warningCodes(meta.analyze(buildMovie({ audio: true }))).includes('no-audio'), false, 'no-audio absent when soun track exists');
}));

results.push(caseResult('analyze-hdr', () => {
  const pq = meta.analyze(buildMovie({ kids: [nclxBox(16)] }));
  eq(pq.hdr, 'HDR10', 'nclx PQ -> HDR10');
  eq(warning(pq, 'hdr') && warning(pq, 'hdr').label, 'HDR10', 'HDR10 warning label');
  const hlg = meta.analyze(buildMovie({ kids: [nclxBox(18)] }));
  eq(hlg.hdr, 'HLG', 'nclx HLG -> HLG');
  const sdr = meta.analyze(buildMovie({ kids: [nclxBox(1)] }));
  eq(sdr.hdr, 'SDR', 'nclx BT.709 -> SDR');
  eq(warningCodes(sdr).includes('hdr'), false, 'SDR has no hdr warning');
  const master = meta.analyze(buildMovie({ kids: [mdcvBox()] }));
  eq(master.hdr, 'HDR10', 'mdcv -> HDR10');
  const main10 = meta.analyze(buildMovie({ entryType: 'hvc1', kids: [hvcCBox(2)] }));
  eq(main10.hdr, 'unknown', 'HEVC Main10 without transfer -> unknown');
  eq(warning(main10, 'hdr') && warning(main10, 'hdr').label, 'unknown', 'unknown hdr warning');
  const dovi = meta.analyze(buildMovie({ kids: [box('dvcC', new Uint8Array(24))] }));
  eq(dovi.hdr, 'Dolby Vision', 'dvcC -> Dolby Vision');
}));

results.push(caseResult('analyze-res-fps', () => {
  const big = meta.analyze(buildMovie({
    w: 7680, h: 4320,
    mdhd: mdhdBox(1000, 100000),
    stts: sttsBox(10, 10), // 100 fps
  }));
  eq(big.fps, 100, 'fps computed');
  eq(big.warnings.some((w) => w.code === 'res-high' && w.w === 7680 && w.h === 4320), true, 'res-high warning');
  eq(big.warnings.some((w) => w.code === 'fps-high' && w.limit === 60 && w.fps === 100), true, 'fps-high uses 60 limit above 4K');
  const hd = meta.analyze(buildMovie({
    w: 1920, h: 1080,
    mdhd: mdhdBox(1000, 100000),
    stts: sttsBox(10, 5), // 200 fps
  }));
  eq(warningCodes(hd).includes('res-high'), false, 'no res-high for 1080p');
  eq(hd.warnings.some((w) => w.code === 'fps-high' && w.limit === 60 && w.fps === 200), true, 'fps-high uses 60 limit at 1080p');
  const fhd120 = meta.analyze(buildMovie({
    w: 1080, h: 1920,
    mdhd: mdhdBox(12000, 120000),
    stts: sttsBox(10, 100), // 120 fps
  }));
  eq(fhd120.fps, 120, '120 fps computed');
  eq(fhd120.warnings.some((w) => w.code === 'fps-high' && w.limit === 60 && w.fps === 120), true, 'fps-high at 1080p120 (TikTok caps at 60)');
  eq(warningCodes(fhd120).includes('res-over-1080'), false, 'no res-over-1080 for 1080x1920');
  eq(warningCodes(hd).includes('res-over-1080'), false, 'no res-over-1080 for 1920x1080');
  eq(big.warnings.some((w) => w.code === 'res-over-1080' && w.w === 7680 && w.h === 4320), true, 'res-over-1080 also above 4K');
  const qhd = meta.analyze(buildMovie({
    w: 2560, h: 1440,
    mdhd: mdhdBox(1000, 100000),
    stts: sttsBox(10, 5), // 200 fps
  }));
  eq(qhd.warnings.some((w) => w.code === 'res-over-1080' && w.w === 2560 && w.h === 1440), true, 'res-over-1080 warning for 1440p');
  eq(warningCodes(qhd).includes('res-high'), false, 'no res-high for 1440p');
  eq(qhd.warnings.some((w) => w.code === 'fps-high' && w.limit === 60 && w.fps === 200), true, 'fps-high above 60 fps');
}));

results.push(caseResult('metadata-malformed', () => {
  const badUtf8 = dataBox(1, Uint8Array.from([0x41, 0xC3, 0x28, 0xFF, 0x42]));
  const longText = 'a'.repeat(300);
  const hugeSize = new Uint8Array(12);
  setU32(hugeSize, 0, 0xfffffff0);
  setType(hugeSize, 4, '©cmt');
  const bytes = buildMovie({
    udta: box('udta', concat([
      box('©cmt', badUtf8),
      box('©nam', dataBox(1, utf8Bytes(longText))),
      box('©too', new Uint8Array(3)),
      metaBox('mdir', [box('ilst', concat([hugeSize]))]),
      metaBox('mdta', [box('keys', new Uint8Array(6))]),
    ])),
    topAfter: [new Uint8Array([1, 2, 3, 4])],
  });
  let a = null;
  let threw = null;
  try { a = meta.analyze(bytes); } catch (e) { threw = e; }
  eq(threw, null, 'malformed metadata does not throw');
  eq(a.w, 1080, 'width still parsed');
  eq(a.h, 1920, 'height still parsed');
  eq(a.tags.length, 4, 'malformed tag boxes still yield entries');
  eq(a.tags[0].value.includes('\uFFFD'), true, 'invalid UTF-8 decoded with replacement char');
  eq(a.tags[1].value.length, 161, 'long text truncated to cap plus ellipsis');
  eq(a.tags[1].value.endsWith('…'), true, 'truncation marker');
  eq(typeof a.tags[2].value, 'string', 'truncated direct atom yields string');
  eq(Array.isArray(a.atoms), true, 'atoms still an array');
}));

results.push(caseResult('encode-hints', () => {
  const bytes = buildMovie({
    w: 1920, h: 1080,
    tkhd: tkhdBox(90),
    mdhd: mdhdBox(30000, 30030),
    stts: sttsBox(30, 1001),
    kids: [avcCBox(100, 40), nclxBox(18)],
  });
  const a = meta.analyze(bytes);
  eq(a.rotation, 90, 'rotation from tkhd matrix');
  eq(a.w, 1080, 'rotated width');
  eq(a.h, 1920, 'rotated height');
  eq(a.fpsNum, 30000, 'fps numerator');
  eq(a.fpsDen, 1001, 'fps denominator');
  eq(a.hdrMode, 'hlg', 'hdrMode from colr nclx transfer 18');
  eq(a.hdr, 'HLG', 'hdr label');
  eq(a.hasAudio, false, 'hasAudio false without sound track');

  const pq = meta.analyze(buildMovie({ kids: [avcCBox(100, 40), nclxBox(16)] }));
  eq(pq.hdrMode, 'pq', 'hdrMode from colr nclx transfer 16');
  const sdr = meta.analyze(buildMovie({ kids: [avcCBox(100, 40), nclxBox(1)] }));
  eq(sdr.hdrMode, 'sdr', 'hdrMode sdr');
}));

results.push(caseResult('container-sniff', () => {
  const sniff = meta.containerOf;
  eq(typeof sniff, 'function', 'containerOf exported');
  const u8 = (arr) => Uint8Array.from(arr);
  // EBML / Matroska
  eq(sniff(u8([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8])), 'MKV', 'EBML is MKV');
  // RIFF....AVI
  eq(sniff(u8([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('AVI ')])), 'AVI', 'RIFF AVI');
  // FLV: "FLV" + version(1) + flags (bit 0 audio, bit 2 video) + header size.
  // Detection ignores the flags byte, so audio-only and video-only both match.
  eq(sniff(u8([...Buffer.from('FLV'), 0x01, 0x01, 0, 0, 0, 9, 0, 0, 0, 0])), 'FLV', 'FLV audio+video');
  eq(sniff(u8([...Buffer.from('FLV'), 0x01, 0x04, 0, 0, 0, 9, 0, 0, 0, 0])), 'FLV', 'FLV video-only');
  eq(sniff(u8([...Buffer.from('FLV'), 0x01, 0x00, 0, 0, 0, 9, 0, 0, 0, 0])), 'FLV', 'FLV zero flags');
  eq(sniff(u8([...Buffer.from('FLV'), 0x02, 0x01, 0, 0, 0, 9, 0, 0, 0, 0])), '', 'FLV with unknown version');
  // ASF/WMV GUID
  eq(sniff(u8([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0, 0, 0, 0])), 'WMV', 'ASF GUID');
  // MPEG-TS: sync byte at 0 and 188
  const ts = new Uint8Array(200); ts[0] = 0x47; ts[188] = 0x47;
  eq(sniff(ts), 'MPEG-TS', 'MPEG-TS sync');
  // MPEG-PS pack start
  eq(sniff(u8([0, 0, 1, 0xba, 0, 0, 0, 0, 0, 0, 0, 0])), 'MPEG', 'MPEG-PS pack');
  // ISO-BMFF is not a foreign container (the MP4 reader handles it)
  eq(sniff(buildMovie()), '', 'ISO-BMFF returns empty');
  eq(sniff(u8([])), '', 'empty returns empty');
}));

// ------------------------------------------------------------------- main

const width = Math.max(...results.map(r => r.name.length), 8);
console.log('case'.padEnd(width) + '  checks  result');
for (const r of results) console.log(r.name.padEnd(width) + '  ' + String(r.checks).padStart(6) + '  ' + (r.ok ? 'PASS' : 'FAIL'));

if (failures.length) {
  console.error('\nFAILURES:');
  for (const f of failures) console.error('  ' + f);
  process.exit(1);
}
console.log('\nall ' + results.length + ' cases passed (' + checks + ' checks)');
