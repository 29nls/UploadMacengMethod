/* MACENG: iOS/WebKit hardware WebCodecs re-encode path (clean-room).
   Decodes the source H.264/HEVC video track with VideoDecoder, re-encodes it
   to H.264 with VideoEncoder (hardware preferred), passes the AAC audio track
   through unchanged, and muxes a FastStart MP4 with decode-time interleaved
   samples. Unsupported sources throw, so reencode.js can fall back to the
   bundled FFmpeg.wasm worker. */
(() => {
  'use strict';
  if (globalThis.MacengWebCodecs) return;

  const MAX_ENCODE_FPS = 60.001;
  const VIDEO_TS = 90000;
  const AUDIO_TS_FALLBACK = 48000;
  const MAX_BITRATE_KBPS = 15000;
  const AUTO_MIN_BITRATE_KBPS = 1200;
  const HQ_MIN_BITRATE_KBPS = 6000;
  const DEFAULT_HQ_BITRATE_KBPS = 10000;
  const DEFAULT_AUTO_BITRATE_KBPS = 6000;
  const SAFE_PROFILES = {
    safe: { shortEdge: 1080, minKbps: 12000, maxKbps: 15000 },
    safe2k: { shortEdge: 1440, minKbps: 20000, maxKbps: 26000 },
    safe4k: { shortEdge: 2160, minKbps: 40000, maxKbps: 52000 },
  };
  const isSafeMode = (m) => Object.prototype.hasOwnProperty.call(SAFE_PROFILES, m);
  const H264_CODECS = ['avc1.64002a', 'avc1.4d402a', 'avc1.64001f', 'avc1.42e01f'];
  const VISUAL_TYPES = new Set(['avc1', 'avc3', 'hvc1', 'hev1']);

  function tagOf(x) { return Object.prototype.toString.call(x); }
  function toU8(x) {
    if (x instanceof Uint8Array || tagOf(x) === '[object Uint8Array]') return x;
    if (x instanceof ArrayBuffer || tagOf(x) === '[object ArrayBuffer]') return new Uint8Array(x);
    if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
    throw new Error('Buffer video tidak valid.');
  }
  function rdU16(b, o) { return new DataView(b.buffer, b.byteOffset + o, 2).getUint16(0, false); }
  function rdU32(b, o) { return new DataView(b.buffer, b.byteOffset + o, 4).getUint32(0, false); }
  function rdI32(b, o) { return new DataView(b.buffer, b.byteOffset + o, 4).getInt32(0, false); }
  function rdU64(b, o) { return new DataView(b.buffer, b.byteOffset + o, 8).getBigUint64(0, false); }
  function wU16(b, o, v) { new DataView(b.buffer, b.byteOffset + o, 2).setUint16(0, v >>> 0, false); }
  function wU32(b, o, v) { new DataView(b.buffer, b.byteOffset + o, 4).setUint32(0, v >>> 0, false); }
  function wU64(b, o, v) { new DataView(b.buffer, b.byteOffset + o, 8).setBigUint64(0, BigInt(Math.round(v)), false); }
  function ascii(b, o, n) {
    let s = '';
    for (let i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]);
    return s;
  }
  function encAscii(s) {
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xff;
    return u;
  }
  function concat(parts) {
    let n = 0;
    for (const p of parts) if (p) n += p.length;
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of parts) {
      if (!p) continue;
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
  function box(type, ...parts) {
    const payload = concat(parts);
    const out = new Uint8Array(8 + payload.length);
    wU32(out, 0, out.length);
    out.set(encAscii(type), 4);
    out.set(payload, 8);
    return out;
  }
  function fullBox(type, version, flags, ...parts) {
    const h = new Uint8Array(4);
    h[0] = version & 0xff;
    h[1] = (flags >>> 16) & 0xff;
    h[2] = (flags >>> 8) & 0xff;
    h[3] = flags & 0xff;
    return box(type, h, ...parts);
  }
  function u32Bytes(v) {
    const b = new Uint8Array(4);
    wU32(b, 0, v);
    return b;
  }
  function readHeader(b, offset, limit) {
    if (offset + 8 > limit) return null;
    let size = rdU32(b, offset);
    const type = ascii(b, offset + 4, 4);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > limit) return null;
      size = Number(rdU64(b, offset + 8));
      header = 16;
    } else if (size === 0) size = limit - offset;
    if (size < header || offset + size > limit) return null;
    return { type, start: offset, payload: offset + header, end: offset + size, size, header };
  }
  function parseBoxes(b, start, end) {
    const out = [];
    let o = start;
    while (o + 8 <= end) {
      const h = readHeader(b, o, end);
      if (!h) break;
      out.push(h);
      o = h.end;
    }
    return out;
  }
  function childBox(b, parent, type) {
    for (const h of parseBoxes(b, parent.payload, parent.end)) if (h.type === type) return h;
    return null;
  }

  // ---- source demux -----------------------------------------------------

  function parseStts(raw) {
    const h = readHeader(raw, 0, raw.length);
    if (!h) return null;
    const p = h.payload;
    if (p + 8 > raw.length) return null;
    const count = rdU32(raw, p + 4);
    if (p + 8 + count * 8 > raw.length) return null;
    const out = [];
    for (let i = 0; i < count; i++) {
      const c = rdU32(raw, p + 8 + i * 8);
      const d = rdU32(raw, p + 12 + i * 8);
      for (let j = 0; j < c; j++) out.push(d);
    }
    return out;
  }
  function parseCtts(raw) {
    if (!raw) return null;
    const h = readHeader(raw, 0, raw.length);
    if (!h) return null;
    const p = h.payload;
    if (p + 8 > raw.length) return null;
    const version = raw[p];
    const count = rdU32(raw, p + 4);
    if (p + 8 + count * 8 > raw.length) return null;
    const out = [];
    for (let i = 0; i < count; i++) {
      const c = rdU32(raw, p + 8 + i * 8);
      const off = version === 1 ? rdI32(raw, p + 12 + i * 8) : rdU32(raw, p + 12 + i * 8);
      for (let j = 0; j < c; j++) out.push(off);
    }
    return out;
  }
  function parseTrackTables(b, trak, boxOf) {
    const stbl = childBox(b, childBox(b, childBox(b, trak, 'mdia'), 'minf'), 'stbl');
    if (!stbl) throw new Error('Track MP4 tidak memiliki stbl.');
    const stsd = boxOf(stbl, 'stsd');
    const stts = boxOf(stbl, 'stts');
    const stsc = boxOf(stbl, 'stsc');
    const stsz = boxOf(stbl, 'stsz');
    const stco = boxOf(stbl, 'stco') || boxOf(stbl, 'co64');
    const ctts = boxOf(stbl, 'ctts');
    const stss = boxOf(stbl, 'stss');
    if (!stsd || !stts || !stsc || !stsz || !stco) throw new Error('Tabel sampel MP4 tidak lengkap.');

    const stsdPayload = stsd.payload;
    const entryCount = rdU32(b, stsdPayload + 4);
    if (!entryCount) throw new Error('stsd tidak memiliki sample entry.');
    const entryStart = stsdPayload + 8;
    const entry = readHeader(b, entryStart, stsd.end);
    if (!entry) throw new Error('Sample entry stsd tidak valid.');

    const stszPayload = stsz.payload;
    const fixed = rdU32(b, stszPayload + 4);
    const sampleCount = rdU32(b, stszPayload + 8);
    const sizes = new Array(sampleCount);
    if (fixed > 0) sizes.fill(fixed);
    else {
      if (stszPayload + 12 + sampleCount * 4 > stsz.end) throw new Error('stsz terpotong.');
      for (let i = 0; i < sampleCount; i++) sizes[i] = rdU32(b, stszPayload + 12 + i * 4);
    }
    const durations = parseStts(b.slice(stts.start, stts.end));
    if (!durations || durations.length !== sampleCount) throw new Error('stts tidak cocok dengan jumlah sampel.');

    const stscRaw = b.slice(stsc.start, stsc.end);
    const stscPayload = stsc.payload;
    const stscCount = rdU32(b, stscPayload + 4);
    const stscRows = [];
    if (stscPayload + 8 + stscCount * 12 > stsc.end) throw new Error('stsc terpotong.');
    for (let i = 0; i < stscCount; i++) {
      const o = stscPayload + 8 + i * 12;
      stscRows.push({ firstChunk: rdU32(b, o), samplesPerChunk: rdU32(b, o + 4), sdi: rdU32(b, o + 8) });
    }
    if (!stscRows.length) throw new Error('stsc kosong.');

    const stcoPayload = stco.payload;
    const chunkCount = rdU32(b, stcoPayload + 4);
    const is64 = stco.type === 'co64';
    const offsets = new Array(chunkCount);
    if (stcoPayload + 8 + chunkCount * (is64 ? 8 : 4) > stco.end) throw new Error('stco terpotong.');
    for (let i = 0; i < chunkCount; i++) {
      offsets[i] = is64 ? Number(rdU64(b, stcoPayload + 8 + i * 8)) : rdU32(b, stcoPayload + 8 + i * 4);
    }

    const samples = new Array(sampleCount);
    let sampleIndex = 0;
    for (let ci = 0; ci < offsets.length && sampleIndex < sampleCount; ci++) {
      let spc = stscRows[0].samplesPerChunk;
      for (const r of stscRows) if (r.firstChunk <= ci + 1) spc = r.samplesPerChunk;
      let pos = offsets[ci];
      for (let j = 0; j < spc && sampleIndex < sampleCount; j++) {
        const size = sizes[sampleIndex];
        if (pos < 0 || pos + size > b.length) throw new Error('Sampel MP4 di luar batas file.');
        samples[sampleIndex] = { offset: pos, size };
        pos += size;
        sampleIndex++;
      }
    }
    if (sampleIndex !== sampleCount) throw new Error('stsc/stco tidak mencakup semua sampel.');

    const comps = parseCtts(ctts ? b.slice(ctts.start, ctts.end) : null);
    let ptsMin = 0;
    let dts = 0;
    for (let i = 0; i < sampleCount; i++) {
      const dur = durations[i];
      const comp = comps && comps.length === sampleCount ? comps[i] : 0;
      const pts = dts + comp;
      if (pts < ptsMin) ptsMin = pts;
      samples[i].dtsTicks = dts;
      samples[i].durTicks = dur;
      samples[i].ptsTicks = pts;
      dts += dur;
    }
    if (ptsMin < 0) for (const s of samples) s.ptsTicks -= ptsMin;

    const keySet = new Set();
    if (stss) {
      const sp = stss.payload;
      const kc = rdU32(b, sp + 4);
      if (sp + 8 + kc * 4 > stss.end) throw new Error('stss terpotong.');
      for (let i = 0; i < kc; i++) keySet.add(rdU32(b, sp + 8 + i * 4) - 1);
    }
    for (let i = 0; i < sampleCount; i++) {
      samples[i].isKey = stss ? keySet.has(i) : true;
    }
    return { entry, stsdRaw: b.slice(stsd.start, stsd.end), sttsRaw: b.slice(stts.start, stts.end), stszRaw: b.slice(stsz.start, stsz.end), stscRaw, sizes, durations, samples, totalTicks: dts };
  }

  function parseRotation(b, tkhd) {
    if (!tkhd) return 0;
    const p = tkhd.payload;
    const version = b[p];
    const m = p + (version === 1 ? 52 : 40);
    if (m + 20 > tkhd.end) return 0;
    const a = rdI32(b, m), bb = rdI32(b, m + 4), dd = rdI32(b, m + 16);
    if (a === 0 && dd === 0) return bb > 0 ? 90 : bb < 0 ? 270 : 0;
    if (a < 0 && dd < 0) return 180;
    if (Math.abs(bb) === 0x10000) return bb > 0 ? 90 : 270;
    return 0;
  }

  function avcCodecString(type, desc) {
    if (!desc || desc.length < 4) throw new Error('avcC tidak valid.');
    const hex = (n) => n.toString(16).padStart(2, '0');
    return (type === 'avc3' ? 'avc3' : 'avc1') + '.' + hex(desc[1]) + hex(desc[2]) + hex(desc[3]);
  }
  function hevcCodecString(type, desc) {
    if (!desc || desc.length < 13) throw new Error('hvcC tidak valid.');
    const b1 = desc[1];
    const space = ['', 'A', 'B', 'C'][(b1 >> 6) & 3];
    const tier = (b1 & 0x20) ? 'H' : 'L';
    const profile = b1 & 0x1f;
    const compatBE = rdU32(desc, 2);
    let compat = 0;
    for (let bit = 0; bit < 32; bit++) compat = ((compat << 1) | ((compatBE >>> bit) & 1)) >>> 0;
    const level = desc[12];
    const constraints = [];
    for (let i = 6; i <= 11; i++) constraints.push(desc[i]);
    while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop();
    const cstr = constraints.map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');
    return (type === 'hev1' ? 'hev1' : 'hvc1') + '.' + space + profile + '.' + compat.toString(16).toUpperCase() + '.' + tier + level + (cstr ? '.' + cstr : '');
  }

  function demux(input) {
    const bytes = toU8(input);
    const top = parseBoxes(bytes, 0, bytes.length);
    const ftyp = top.find((x) => x.type === 'ftyp');
    const moov = top.find((x) => x.type === 'moov');
    if (!ftyp || !moov) throw new Error('Wadah MP4/MOV tidak valid.');
    if (top.some((x) => ['moof', 'sidx', 'mfra'].includes(x.type))) throw new Error('Fragmented MP4 butuh jalur FFmpeg.');
    if (childBox(bytes, moov, 'mvex')) throw new Error('Fragmented MP4 (mvex) butuh jalur FFmpeg.');

    const moovKids = parseBoxes(bytes, moov.payload, moov.end);
    let video = null;
    let audio = null;
    for (const trak of moovKids) {
      if (trak.type !== 'trak') continue;
      const mdia = childBox(bytes, trak, 'mdia');
      if (!mdia) continue;
      const hdlr = childBox(bytes, mdia, 'hdlr');
      if (!hdlr) continue;
      const handler = ascii(bytes, hdlr.payload + 8, 4);
      if (handler !== 'vide' && handler !== 'soun') continue;
      const tkhd = childBox(bytes, trak, 'tkhd');
      const mdhd = childBox(bytes, mdia, 'mdhd');
      if (!mdhd) continue;
      const mdhdp = mdhd.payload;
      const version = bytes[mdhdp];
      const timescale = version === 1 ? rdU32(bytes, mdhdp + 20) : rdU32(bytes, mdhdp + 12);
      const durationTicks = version === 1 ? Number(rdU64(bytes, mdhdp + 24)) : rdU32(bytes, mdhdp + 16);
      const boxOf = (parent, type) => {
        for (const h of parseBoxes(bytes, parent.payload, parent.end)) if (h.type === type) return h;
        return null;
      };
      const tables = parseTrackTables(bytes, trak, boxOf);
      const entry = tables.entry;
      const entryType = entry.type;
      const entryPayload = entry.payload;

      if (handler === 'vide') {
        if (video) continue;
        if (!VISUAL_TYPES.has(entryType)) throw new Error('Codec video ' + entryType + ' belum didukung jalur WebCodecs.');
        let width = rdU16(bytes, entryPayload + 24);
        let height = rdU16(bytes, entryPayload + 26);
        if ((!width || !height) && tkhd) {
          const tv = bytes[tkhd.payload];
          const wo = tkhd.payload + (tv === 1 ? 88 : 76);
          width = Math.round(rdU32(bytes, wo) / 65536);
          height = Math.round(rdU32(bytes, wo + 4) / 65536);
        }
        if (!width || !height) throw new Error('Dimensi video tidak ditemukan.');
        const childStart = entry.start + 86;
        const children = parseBoxes(bytes, childStart, entry.end);
        const configBox = children.find((c) => c.type === 'avcC' || c.type === 'hvcC');
        if (!configBox) throw new Error('Konfigurasi codec video tidak ditemukan.');
        const description = bytes.slice(configBox.payload, configBox.end);
        const codecString = configBox.type === 'avcC'
          ? avcCodecString(entryType, description)
          : hevcCodecString(entryType, description);
        const amveBox = children.find((c) => c.type === 'amve');
        const amve = amveBox && amveBox.size - amveBox.header === 8 ? bytes.slice(amveBox.payload, amveBox.end) : null;
        const rotation = parseRotation(bytes, tkhd);
        let total = 0;
        for (const d of tables.durations) total += d;
        const fps = total > 0 ? (tables.samples.length * timescale) / total : 0;
        video = {
          entryType, width, height, rotation, codecString, description, amve,
          timescale, durationTicks, fps, samples: tables.samples,
          totalTicks: tables.totalTicks
        };
      } else {
        if (audio) continue;
        if (entryType !== 'mp4a') throw new Error('Codec audio ' + entryType + ' butuh jalur FFmpeg.');
        const sampleRate = rdU32(bytes, entryPayload + 24) >>> 16;
        audio = {
          entryType, timescale: timescale || AUDIO_TS_FALLBACK, durationTicks,
          stsdRaw: tables.stsdRaw, sttsRaw: tables.sttsRaw, stszRaw: tables.stszRaw,
          samples: tables.samples, sizes: tables.sizes, totalTicks: tables.totalTicks,
          sampleRate, channelCount: rdU16(bytes, entryPayload + 16) || 2
        };
      }
    }
    if (!video) throw new Error('Track video tidak ditemukan.');
    return { bytes, ftypRaw: bytes.slice(ftyp.start, ftyp.end), video, audio };
  }

  // ---- muxer ------------------------------------------------------------

  function matrixIdentity() {
    const m = new Uint8Array(36);
    wU32(m, 0, 0x00010000); wU32(m, 4, 0); wU32(m, 8, 0);
    wU32(m, 12, 0); wU32(m, 16, 0x00010000); wU32(m, 20, 0);
    wU32(m, 24, 0); wU32(m, 28, 0); wU32(m, 32, 0x40000000);
    return m;
  }
  function makeMvhd(timescale, duration, nextTrackId) {
    const p = new Uint8Array(96);
    wU32(p, 8, timescale);
    wU32(p, 12, duration);
    wU32(p, 16, 0x00010000);
    wU16(p, 20, 0x0100);
    p.set(matrixIdentity(), 32);
    wU32(p, 92, nextTrackId);
    return fullBox('mvhd', 0, 0, p);
  }
  function makeTkhd(trackId, duration, width, height, volume) {
    const p = new Uint8Array(80);
    wU32(p, 8, trackId);
    wU32(p, 16, duration);
    wU16(p, 32, volume || 0);
    p.set(matrixIdentity(), 36);
    wU32(p, 72, Math.round(width * 65536) >>> 0);
    wU32(p, 76, Math.round(height * 65536) >>> 0);
    return fullBox('tkhd', 0, 3, p);
  }
  function makeMdhd(timescale, duration) {
    const p = new Uint8Array(20);
    wU32(p, 8, timescale);
    wU32(p, 12, duration);
    wU16(p, 16, 0x55c4);
    return fullBox('mdhd', 0, 0, p);
  }
  function makeHdlr(handler, name) {
    const nb = encAscii(name);
    const body = new Uint8Array(20 + nb.length + 1);
    body.set(encAscii(handler), 4);
    body.set(nb, 20);
    return fullBox('hdlr', 0, 0, body);
  }
  function makeDinf() {
    return box('dinf', fullBox('dref', 0, 0, u32Bytes(1), fullBox('url ', 0, 1)));
  }
  function makeVmhd() { return fullBox('vmhd', 0, 1, new Uint8Array(8)); }
  function makeSmhd() { return fullBox('smhd', 0, 0, new Uint8Array(4)); }
  function makeStsd(entries) {
    return fullBox('stsd', 0, 0, u32Bytes(entries.length), ...entries);
  }
  function makeStts(durations) {
    const runs = [];
    for (const d of durations) {
      const last = runs[runs.length - 1];
      if (last && last.delta === d) last.count++;
      else runs.push({ count: 1, delta: d });
    }
    const parts = [u32Bytes(runs.length)];
    for (const r of runs) {
      const e = new Uint8Array(8);
      wU32(e, 0, r.count);
      wU32(e, 4, r.delta);
      parts.push(e);
    }
    return fullBox('stts', 0, 0, ...parts);
  }
  function makeStss(keyIndices) {
    if (!keyIndices.length) return null;
    return fullBox('stss', 0, 0, u32Bytes(keyIndices.length), ...keyIndices.map((n) => u32Bytes(n)));
  }
  function makeStsz(sizes) {
    const entries = new Uint8Array(sizes.length * 4);
    for (let i = 0; i < sizes.length; i++) wU32(entries, i * 4, sizes[i]);
    return fullBox('stsz', 0, 0, u32Bytes(0), u32Bytes(sizes.length), entries);
  }
  function makeStsc(chunks) {
    const runs = [];
    for (let i = 0; i < chunks.length; i++) {
      const spc = chunks[i].sampleCount;
      const last = runs[runs.length - 1];
      if (last && last.spc === spc) continue;
      runs.push({ firstChunk: i + 1, spc });
    }
    const entries = new Uint8Array(runs.length * 12);
    for (let i = 0; i < runs.length; i++) {
      wU32(entries, i * 12, runs[i].firstChunk);
      wU32(entries, i * 12 + 4, runs[i].spc);
      wU32(entries, i * 12 + 8, 1);
    }
    return fullBox('stsc', 0, 0, u32Bytes(runs.length), entries);
  }
  function makeStco(offsets, use64) {
    const step = use64 ? 8 : 4;
    const entries = new Uint8Array(offsets.length * step);
    for (let i = 0; i < offsets.length; i++) {
      if (use64) wU64(entries, i * 8, offsets[i]);
      else wU32(entries, i * 4, offsets[i]);
    }
    return fullBox(use64 ? 'co64' : 'stco', 0, 0, u32Bytes(offsets.length), entries);
  }
  function makeAvc1(width, height, avcC, amve) {
    const p = new Uint8Array(78);
    wU16(p, 6, 1);
    wU16(p, 24, width);
    wU16(p, 26, height);
    wU32(p, 28, 0x00480000);
    wU32(p, 32, 0x00480000);
    wU16(p, 40, 1);
    wU16(p, 74, 0x0018);
    wU16(p, 76, 0xffff);
    const parts = [p, box('avcC', avcC)];
    if (amve) parts.push(box('amve', amve));
    return box('avc1', ...parts);
  }
  function makeMdatHeader(payloadSize) {
    if (8 + payloadSize <= 0xffffffff) {
      const h = new Uint8Array(8);
      wU32(h, 0, 8 + payloadSize);
      h.set(encAscii('mdat'), 4);
      return h;
    }
    const h = new Uint8Array(16);
    wU32(h, 0, 1);
    h.set(encAscii('mdat'), 4);
    wU64(h, 8, 16 + payloadSize);
    return h;
  }
  function makeTrak({ handler, trackId, durationMs, durationTicks, timescale, width, height, volume, stbl }) {
    const minfParts = [handler === 'vide' ? makeVmhd() : makeSmhd(), makeDinf(), stbl];
    const mdia = box('mdia',
      makeMdhd(timescale, durationTicks),
      makeHdlr(handler, handler === 'vide' ? 'VideoHandler' : 'SoundHandler'),
      box('minf', ...minfParts));
    return box('trak',
      makeTkhd(trackId, durationMs, width || 0, height || 0, volume || 0),
      mdia);
  }
  function interleaveSamples(videoSamples, audioSamples, videoTimescale, audioTimescale) {
    let vi = 0, ai = 0;
    const vSpans = new Array(videoSamples.length);
    const aSpans = new Array(audioSamples.length);
    const vChunks = [];
    const aChunks = [];
    const ops = [];
    let rel = 0;
    while (vi < videoSamples.length || ai < audioSamples.length) {
      const vTime = vi < videoSamples.length ? videoSamples[vi].ptsTicks / videoTimescale : Infinity;
      const aTime = ai < audioSamples.length ? audioSamples[ai].dtsTicks / audioTimescale : Infinity;
      const takeVideo = vi < videoSamples.length && (ai >= audioSamples.length || vTime < aTime);
      if (takeVideo) {
        const s = videoSamples[vi];
        vSpans[vi] = rel;
        const last = vChunks[vChunks.length - 1];
        if (last && last.relOffset + last.byteLength === rel) {
          last.sampleCount++;
          last.byteLength += s.data.length;
        } else {
          vChunks.push({ relOffset: rel, sampleCount: 1, byteLength: s.data.length });
        }
        ops.push({ data: s.data, destRel: rel });
        rel += s.data.length;
        vi++;
      } else {
        const s = audioSamples[ai];
        aSpans[ai] = rel;
        const last = aChunks[aChunks.length - 1];
        if (last && last.relOffset + last.byteLength === rel) {
          last.sampleCount++;
          last.byteLength += s.data.length;
        } else {
          aChunks.push({ relOffset: rel, sampleCount: 1, byteLength: s.data.length });
        }
        ops.push({ data: s.data, destRel: rel });
        rel += s.data.length;
        ai++;
      }
    }
    return { ops, vChunks, aChunks, vSpans, aSpans, payloadSize: rel };
  }

  function muxMp4(demuxed, encodedChunks, opts) {
    const video = demuxed.video;
    const audio = demuxed.audio;
    const targetFps = opts.targetFps || 30;
    const width = opts.width;
    const height = opts.height;
    const avcC = opts.avcC;
    if (!encodedChunks.length) throw new Error('Encoder tidak menghasilkan chunk video.');
    const nV = encodedChunks.length;
    const baseUs = encodedChunks[0].timestampUs;
    const ticks = new Array(nV);
    for (let i = 0; i < nV; i++) {
      const raw = Number.isFinite(encodedChunks[i].timestampUs) ? encodedChunks[i].timestampUs : (i * 1e6 / targetFps);
      let t = Math.round(((raw - baseUs) * VIDEO_TS) / 1e6);
      if (t < 0) t = 0;
      if (i > 0 && t <= ticks[i - 1]) t = ticks[i - 1] + 1;
      ticks[i] = t;
    }
    const videoSamples = [];
    for (let i = 0; i < nV; i++) {
      let dur;
      if (i + 1 < nV) dur = Math.max(1, ticks[i + 1] - ticks[i]);
      else {
        const dUs = encodedChunks[i].durationUs > 0 ? encodedChunks[i].durationUs : 1e6 / targetFps;
        dur = Math.max(1, Math.round((dUs * VIDEO_TS) / 1e6));
      }
      videoSamples.push({
        data: encodedChunks[i].data,
        ptsTicks: ticks[i],
        durTicks: dur,
        isKey: encodedChunks[i].isKey || i === 0
      });
    }
    const videoSizes = videoSamples.map((s) => s.data.length);
    const videoDurations = videoSamples.map((s) => s.durTicks);
    let videoTotalTicks = 0;
    for (const d of videoDurations) videoTotalTicks += d;
    const videoKeyIndices = [];
    for (let i = 0; i < nV; i++) if (videoSamples[i].isKey) videoKeyIndices.push(i + 1);

    const audioSamples = audio ? audio.samples.map((s) => ({
      data: demuxed.bytes.subarray(s.offset, s.offset + s.size),
      dtsTicks: s.dtsTicks,
      durTicks: s.durTicks
    })) : [];
    const audioTimescale = audio ? audio.timescale : AUDIO_TS_FALLBACK;
    let audioTotalTicks = 0;
    for (const s of audioSamples) audioTotalTicks += s.durTicks;

    const plan = interleaveSamples(videoSamples, audioSamples, VIDEO_TS, audioTimescale);
    const vStsc = makeStsc(plan.vChunks);
    const aStsc = audio ? makeStsc(plan.aChunks) : null;
    const vStts = makeStts(videoDurations);
    const vStss = makeStss(videoKeyIndices);
    const vStsz = makeStsz(videoSizes);
    const hdrMode = opts.hdrMode && opts.hdrMode !== 'off' ? opts.hdrMode : null;
    let vStsd;
    let ftyp;
    if (hdrMode) {
      const HM = globalThis.MacengHdrMeta;
      if (!HM) throw new Error('Modul metadata HDR tidak tersedia.');
      const hdrBoxes = HM.buildHdrBoxes(hdrMode, { width, height, fps: targetFps });
      const amve = video.amve || (HM.needsAmve(hdrMode) ? HM.defaultAmvePayload() : null);
      vStsd = makeStsd([HM.buildHevc1(width, height, avcC, hdrBoxes, amve)]);
      ftyp = HM.buildFtyp();
    } else {
      vStsd = makeStsd([makeAvc1(width, height, avcC, video.amve)]);
      ftyp = demuxed.ftypRaw;
    }

    const movieSec = Math.max(videoTotalTicks / VIDEO_TS, audioTotalTicks / audioTimescale, 0.001);
    const movieDurationMs = Math.max(1, Math.round(movieSec * 1000));

    function buildMoov(vOffsets, aOffsets, use64) {
      const vStbl = box('stbl', vStsd, vStts, vStss || new Uint8Array(0), vStsc, vStsz, makeStco(vOffsets, use64));
      const vTrak = makeTrak({
        handler: 'vide', trackId: 1, durationMs: movieDurationMs,
        durationTicks: videoTotalTicks, timescale: VIDEO_TS,
        width, height, volume: 0, stbl: vStbl
      });
      const traks = [vTrak];
      if (audio) {
        const aStbl = box('stbl',
          audio.stsdRaw,
          audio.sttsRaw,
          aStsc,
          audio.stszRaw,
          makeStco(aOffsets, use64));
        const aTrak = makeTrak({
          handler: 'soun', trackId: 2, durationMs: movieDurationMs,
          durationTicks: audioTotalTicks, timescale: audioTimescale,
          width: 0, height: 0, volume: 0x0100, stbl: aStbl
        });
        traks.push(aTrak);
      }
      return box('moov', makeMvhd(1000, movieDurationMs, traks.length + 1), ...traks);
    }

    const placeholderV = plan.vChunks.map(() => 0);
    const placeholderA = audio ? plan.aChunks.map(() => 0) : [];
    const mdatHeader = makeMdatHeader(plan.payloadSize);
    let moov = buildMoov(placeholderV, placeholderA, false);
    let mediaStart = ftyp.length + moov.length + mdatHeader.length;
    if (mediaStart + plan.payloadSize > 0xffffffff) throw new Error('Output WebCodecs melebihi 4 GB.');
    const vOffsets = plan.vChunks.map((c) => mediaStart + c.relOffset);
    const aOffsets = plan.aChunks.map((c) => mediaStart + c.relOffset);
    const finalMoov = buildMoov(vOffsets, aOffsets, false);
    if (finalMoov.length !== moov.length) throw new Error('Ukuran moov berubah saat offset ditulis.');
    moov = finalMoov;

    const out = new Uint8Array(mediaStart + plan.payloadSize);
    let at = 0;
    out.set(ftyp, at); at += ftyp.length;
    out.set(moov, at); at += moov.length;
    out.set(mdatHeader, at); at += mdatHeader.length;
    const base = at;
    for (const op of plan.ops) out.set(op.data, base + op.destRel);
    return out;
  }

  // ---- capabilities & encoder selection ---------------------------------

  function isSupported() {
    const G = globalThis;
    const canvasOk = typeof G.OffscreenCanvas === 'function' ||
      (typeof document !== 'undefined' && typeof document.createElement === 'function');
    return typeof G.VideoEncoder === 'function' &&
      typeof G.VideoDecoder === 'function' &&
      typeof G.EncodedVideoChunk === 'function' &&
      typeof G.VideoFrame === 'function' &&
      canvasOk &&
      typeof G.VideoEncoder.isConfigSupported === 'function' &&
      typeof G.VideoDecoder.isConfigSupported === 'function';
  }
  function prefersHardware() {
    if (!isSupported()) return false;
    try {
      if (typeof navigator === 'undefined') return false;
      const ua = String(navigator.userAgent || '');
      if (/iPhone|iPad|iPod/i.test(ua)) return true;
      return /Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1;
    } catch (_) { return false; }
  }

  function targetBitrateKbps(meta, mode) {
    const src = meta && Number.isFinite(meta.bitrate) ? meta.bitrate : 0;
    if (isSafeMode(mode)) {
      const p = SAFE_PROFILES[mode];
      const scaled = src > 0 ? Math.round((src * 0.877) / 1000) : p.minKbps;
      return Math.max(p.minKbps, Math.min(p.maxKbps, scaled));
    }
    if (!(src > 0)) return mode === 'hq' ? DEFAULT_HQ_BITRATE_KBPS : DEFAULT_AUTO_BITRATE_KBPS;
    const scaled = Math.round((src * 0.877) / 1000);
    const floor = mode === 'hq' ? HQ_MIN_BITRATE_KBPS : AUTO_MIN_BITRATE_KBPS;
    return Math.max(floor, Math.min(MAX_BITRATE_KBPS, scaled));
  }
  function targetDimensions(displayW, displayH, maxShortEdge) {
    const w0 = Math.max(2, Math.round(displayW));
    const h0 = Math.max(2, Math.round(displayH));
    const shortSide = Math.min(w0, h0);
    const scale = shortSide > maxShortEdge ? maxShortEdge / shortSide : 1;
    const w = Math.max(2, Math.floor((w0 * scale) / 2) * 2);
    const h = Math.max(2, Math.floor((h0 * scale) / 2) * 2);
    return { width: w, height: h };
  }
  async function selectHdrEncoderConfig(width, height, fps, bitrate) {
    const framerate = Math.max(1, Math.min(60, Number.isFinite(fps) && fps > 1 ? fps : 30));
    const codecs = (globalThis.MacengHdr && Array.isArray(globalThis.MacengHdr.HDR_CODECS))
      ? globalThis.MacengHdr.HDR_CODECS : ['hvc1.2.4.L120.B0', 'hvc1.2.4.L150.B0'];
    for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
      for (const codec of codecs) {
        for (const latencyMode of ['quality', 'realtime']) {
          const cfg = {
            codec, width, height,
            bitrate: Math.max(100000, Math.round(bitrate)),
            framerate, latencyMode, hardwareAcceleration
          };
          try {
            if (typeof VideoEncoder.isConfigSupported !== 'function') continue;
            const res = await VideoEncoder.isConfigSupported(cfg);
            if (res && res.supported) return res.config || cfg;
          } catch (_) {}
        }
      }
    }
    return null;
  }
  async function selectEncoderConfig(width, height, fps, bitrate) {
    const framerate = Math.max(1, Math.min(60, Number.isFinite(fps) && fps > 1 ? fps : 30));
    for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
      for (const codec of H264_CODECS) {
        for (const latencyMode of ['realtime', 'quality']) {
          const cfg = {
            codec, width, height,
            bitrate: Math.max(100000, Math.round(bitrate)),
            framerate, latencyMode, hardwareAcceleration,
            avc: { format: 'avc' }
          };
          try {
            if (typeof VideoEncoder.isConfigSupported !== 'function') continue;
            const res = await VideoEncoder.isConfigSupported(cfg);
            if (res && res.supported) return res.config || cfg;
          } catch (_) {}
        }
      }
    }
    return null;
  }
  function makeCanvas(width, height) {
    let canvas = null;
    if (typeof OffscreenCanvas === 'function') {
      try { canvas = new OffscreenCanvas(width, height); } catch (_) { canvas = null; }
    }
    if (!canvas) {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
        throw new Error('Canvas tidak tersedia.');
      }
      canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
    }
    if ((!canvas.width || !canvas.height)) { canvas.width = width; canvas.height = height; }
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d', { alpha: false }) : null;
    if (!ctx) throw new Error('Canvas 2D tidak tersedia.');
    return { canvas, ctx };
  }
  function drawRotated(ctx, w, h, rotation, source) {
    ctx.save();
    if (rotation === 90) {
      ctx.translate(w, 0);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(source, 0, 0, h, w);
    } else if (rotation === 180) {
      ctx.translate(w, h);
      ctx.rotate(Math.PI);
      ctx.drawImage(source, 0, 0, w, h);
    } else if (rotation === 270) {
      ctx.translate(0, h);
      ctx.rotate(-Math.PI / 2);
      ctx.drawImage(source, 0, 0, h, w);
    } else {
      ctx.drawImage(source, 0, 0, w, h);
    }
    ctx.restore();
  }
  function copyMetaDescription(desc) {
    if (!desc) return null;
    try {
      if (desc instanceof ArrayBuffer || tagOf(desc) === '[object ArrayBuffer]') {
        return new Uint8Array(desc.slice(0));
      }
      if (ArrayBuffer.isView(desc)) {
        return new Uint8Array(desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength));
      }
    } catch (_) {}
    return null;
  }
  function yieldTask() {
    return new Promise((resolve) => {
      if (typeof setTimeout === 'function') setTimeout(resolve, 0);
      else resolve();
    });
  }

  function makeHdrVideoFrame(converted, width, height, timestamp, duration, mode) {
    const raw = converted.buffer;
    const ab = raw && raw.buffer ? raw.buffer : raw;
    const transfers = (mode === 'hlg' || mode === 'dv84') ? ['hlg', 'arib-std-b67'] : ['pq', 'smpte2084'];
    let lastErr = null;
    for (const transfer of transfers) {
      try {
        return new VideoFrame(ab, {
          format: 'I420P10',
          codedWidth: width,
          codedHeight: height,
          timestamp,
          duration,
          colorSpace: { primaries: 'bt2020', transfer, matrix: 'bt2020-ncl', fullRange: false }
        });
      } catch (err) { lastErr = err; }
    }
    throw lastErr || new Error('VideoFrame I420P10 HDR tidak didukung.');
  }

  async function encode(input, opts) {
    if (!isSupported()) throw new Error('WebCodecs tidak tersedia.');
    const o = opts || {};
    const bytes = toU8(input);
    const meta = o.meta || null;
    const H = globalThis.MacengHdr || null;
    const HM = globalThis.MacengHdrMeta || null;
    const hdrMode = H ? H.normalizeMode(o.hdr) : (o.hdr && o.hdr !== 'off' ? String(o.hdr) : 'off');
    const hdrOn = hdrMode !== 'off';
    if (meta && meta.hdrMode && meta.hdrMode !== 'sdr') {
      throw new Error(hdrOn
        ? 'Sumber sudah HDR (' + meta.hdrMode + '); konversi HDR hanya untuk sumber SDR. Source is already HDR; choose HDR Off.'
        : 'Sumber HDR (' + meta.hdrMode + ') butuh jalur FFmpeg.');
    }
    if (hdrOn && (!H || !HM)) throw new Error('Modul HDR tidak tersedia.');
    const onProgress = typeof o.onProgress === 'function' ? o.onProgress : () => {};
    const demuxed = demux(bytes);
    const v = demuxed.video;
    if (!v.samples.length) throw new Error('Track video kosong.');
    const firstKey = v.samples.findIndex((s) => s.isKey);
    if (firstKey < 0) throw new Error('Keyframe video tidak ditemukan.');

    const decoderConfig = {
      codec: v.codecString,
      codedWidth: v.width,
      codedHeight: v.height,
      description: v.description
    };
    let decSupport = null;
    try { decSupport = await VideoDecoder.isConfigSupported(decoderConfig); } catch (_) {}
    if (!decSupport || !decSupport.supported) throw new Error('VideoDecoder tidak mendukung ' + v.codecString + '.');

    const rot = ((Math.round(v.rotation) % 360) + 360) % 360;
    const displayW = (rot === 90 || rot === 270) ? v.height : v.width;
    const displayH = (rot === 90 || rot === 270) ? v.width : v.height;
    const safeMode = isSafeMode(o.mode);
    const dims = targetDimensions(displayW, displayH, safeMode ? SAFE_PROFILES[o.mode].shortEdge : 1080);
    const sourceFps = v.fps > 1 ? v.fps : 30;
    const targetFps = sourceFps > MAX_ENCODE_FPS ? (safeMode ? 60 : 59.94) : sourceFps;
    const bitrate = targetBitrateKbps(meta, safeMode ? o.mode : (o.mode === 'hq' ? 'hq' : 'auto')) * 1000;
    const encCfg = hdrOn
      ? await selectHdrEncoderConfig(dims.width, dims.height, targetFps, bitrate)
      : await selectEncoderConfig(dims.width, dims.height, targetFps, bitrate);
    if (!encCfg) {
      throw new Error(hdrOn
        ? 'VideoEncoder HEVC Main10 hardware tidak tersedia untuk HDR. Hardware HEVC Main10 encoder is not available for HDR.'
        : 'VideoEncoder H.264 hardware tidak tersedia.');
    }
    if (hdrOn && encCfg.codec && !/^hvc1\.2\.4\./i.test(String(encCfg.codec))) {
      throw new Error('VideoEncoder tidak memakai HEVC Main10 untuk HDR.');
    }
    onProgress(0.1);

    const encoded = [];
    const hdrMetaByTs = new Map();
    let lastHdrMeta = null;
    let descBytes = null;
    let nalLengthSize = 4;
    let encErr = null;
    let decErr = null;
    const encoder = new VideoEncoder({
      output(chunk, chunkMeta) {
        try {
          if (!descBytes && chunkMeta && chunkMeta.decoderConfig && chunkMeta.decoderConfig.description) {
            descBytes = copyMetaDescription(chunkMeta.decoderConfig.description);
            if (hdrOn && descBytes && descBytes.length > 21) {
              nalLengthSize = (descBytes[21] & 3) + 1;
              descBytes[21] = (descBytes[21] & 0xfc) | 3;
            }
          }
          const buf = new Uint8Array(chunk.byteLength);
          chunk.copyTo(buf);
          let data = buf;
          if (hdrOn) {
            const key = Math.max(0, Math.round(Number(chunk.timestamp)));
            const hm = hdrMetaByTs.get(key) || lastHdrMeta;
            if (hdrMode === 'hdr10plus') {
              const payload = (hm && hm.payload) || HM.buildHdr10PlusPayload({
                maxscl: [0, 0, 0], averageMaxrgb: 0, percentiles: []
              });
              data = HM.injectHdr10Plus(data, payload, nalLengthSize);
            } else if (hdrMode === 'dv81' || hdrMode === 'dv84') {
              const bucket = (hm && hm.bucket) || 'mid';
              data = HM.injectDolbyVision(data, HM.dvRpu(hdrMode, bucket), nalLengthSize);
            } else if (hdrMode !== 'hlg') {
              throw new Error('Mode HDR tidak dikenal: ' + hdrMode);
            }
          }
          encoded.push({
            data,
            isKey: chunk.type === 'key',
            timestampUs: Number(chunk.timestamp),
            durationUs: Number(chunk.duration)
          });
        } catch (err) { encErr = err || new Error('VideoEncoder output gagal.'); }
      },
      error(err) { encErr = err || new Error('VideoEncoder error.'); }
    });

    const { canvas, ctx } = makeCanvas(dims.width, dims.height);
    let hdrConv = null;
    if (hdrOn) hdrConv = H.createGpuConverter(dims.width, dims.height, hdrMode);
    const keyInterval = Math.max(1, Math.round(targetFps));
    const decimate = sourceFps > MAX_ENCODE_FPS;
    const minGapUs = Math.round(1e6 / 59.94);
    let nextEmitUs = -1;
    let frameSerial = 0;
    let decoded = 0;
    const total = Math.max(1, v.samples.length - firstKey);
    let decoder = null;
    try {
      encoder.configure(encCfg);
      decoder = new VideoDecoder({
        output(frame) {
          try {
            if (encErr || decErr) return;
            const rawTs = Number.isFinite(frame.timestamp) ? frame.timestamp : 0;
            if (decimate && nextEmitUs >= 0 && rawTs < nextEmitUs) return;
            if (decimate) nextEmitUs = rawTs + minGapUs;
            drawRotated(ctx, dims.width, dims.height, rot, frame);
            const durUs = Math.max(1000, Math.round(Number.isFinite(frame.duration) && frame.duration > 0 ? frame.duration : (1e6 / targetFps)));
            const ts = Math.max(0, Math.round(rawTs));
            let outFrame;
            if (hdrOn) {
              const converted = hdrConv.convert(canvas);
              if (hdrMode === 'hdr10plus') {
                const stats = H.statsFromPlanes(converted, dims.width, dims.height, 4);
                const entry = { payload: HM.buildHdr10PlusPayload(stats) };
                hdrMetaByTs.set(ts, entry);
                lastHdrMeta = entry;
              } else if (hdrMode === 'dv81' || hdrMode === 'dv84') {
                const entry = { bucket: H.brightnessBucket(converted, dims.width, dims.height, 8) };
                hdrMetaByTs.set(ts, entry);
                lastHdrMeta = entry;
              }
              outFrame = makeHdrVideoFrame(converted, dims.width, dims.height, ts, durUs, hdrMode);
            } else {
              outFrame = new VideoFrame(canvas, { timestamp: ts, duration: durUs });
            }
            try {
              encoder.encode(outFrame, { keyFrame: frameSerial % keyInterval === 0 });
            } finally {
              try { outFrame.close(); } catch (_) {}
            }
            frameSerial++;
          } catch (err) {
            encErr = err || new Error('Frame encode gagal.');
          } finally {
            try { frame.close(); } catch (_) {}
            decoded++;
            if (decoded % 6 === 0 || decoded === total) {
              onProgress(0.1 + Math.min(0.75, (decoded / total) * 0.75));
            }
          }
        },
        error(err) { decErr = err || new Error('VideoDecoder error.'); }
      });
      decoder.configure(decoderConfig);

      for (let i = firstKey; i < v.samples.length; i++) {
        if (decErr) throw decErr;
        if (encErr) throw encErr;
        const s = v.samples[i];
        const tsUs = Math.max(0, Math.round((s.ptsTicks * 1e6) / v.timescale));
        const durUs = Math.max(1, Math.round((s.durTicks * 1e6) / v.timescale));
        decoder.decode(new EncodedVideoChunk({
          type: s.isKey ? 'key' : 'delta',
          timestamp: tsUs,
          duration: durUs,
          data: bytes.subarray(s.offset, s.offset + s.size)
        }));
        while (((decoder.decodeQueueSize || 0) > 4 || (encoder.encodeQueueSize || 0) > 4) &&
               !decErr && !encErr) {
          await yieldTask();
        }
      }
      if (decErr) throw decErr;
      if (encErr) throw encErr;
      await decoder.flush();
      if (decErr) throw decErr;
      if (encErr) throw encErr;
      await encoder.flush();
      if (decErr) throw decErr;
      if (encErr) throw encErr;
      if (!descBytes || !descBytes.length) throw new Error(hdrOn ? 'VideoEncoder tidak menghasilkan hvcC.' : 'VideoEncoder tidak menghasilkan avcC.');
      if (!encoded.length) throw new Error('VideoEncoder tidak menghasilkan video.');
      for (let i = 1; i < encoded.length; i++) {
        if (!(encoded[i].timestampUs >= encoded[i - 1].timestampUs)) {
          throw new Error('Output encoder tidak monotonic; butuh jalur FFmpeg.');
        }
      }
      onProgress(0.9);
      const out = muxMp4(demuxed, encoded, {
        width: dims.width, height: dims.height, avcC: descBytes, targetFps,
        hdrMode: hdrOn ? hdrMode : null
      });
      onProgress(1);
      return out;
    } finally {
      try { if (hdrConv) hdrConv.close(); } catch (_) {}
      try { if (decoder && decoder.state !== 'closed') decoder.close(); } catch (_) {}
      try { if (encoder && encoder.state !== 'closed') encoder.close(); } catch (_) {}
    }
  }

  // FFmpeg x265 fallback: re-muxes an HEVC Main10 MP4 into the HDR container,
  // injecting HDR10+ SEI / Dolby Vision RPU NALs per sample and writing the
  // colr/mdcv/clli/dvvC/amve boxes. x265 must run with bframes=0 so samples
  // stay in display order.
  function remuxHdr(input, hdrMode) {
    const HM = globalThis.MacengHdrMeta;
    if (!HM) throw new Error('Modul metadata HDR tidak tersedia.');
    const H = globalThis.MacengHdr;
    const mode = H && typeof H.normalizeMode === 'function' ? H.normalizeMode(hdrMode) : String(hdrMode || 'off');
    if (mode === 'off') throw new Error('Mode HDR tidak dikenal: ' + hdrMode);
    const bytes = toU8(input);
    const demuxed = demux(bytes);
    const v = demuxed.video;
    if (v.entryType !== 'hvc1' && v.entryType !== 'hev1') throw new Error('Remux HDR membutuhkan video HEVC.');
    const desc = v.description;
    if (!desc || desc.length < 23) throw new Error('hvcC tidak valid.');
    const nalLengthSize = (desc[21] & 3) + 1;
    const chunks = [];
    for (const s of v.samples) {
      let data = bytes.subarray(s.offset, s.offset + s.size);
      if (mode === 'hdr10plus') {
        const payload = HM.buildHdr10PlusPayload({ maxscl: [0, 0, 0], averageMaxrgb: 0, percentiles: [] });
        data = HM.injectHdr10Plus(data, payload, nalLengthSize);
      } else if (mode === 'dv81' || mode === 'dv84') {
        data = HM.injectDolbyVision(data, HM.dvRpu(mode, 'mid'), nalLengthSize);
      } else if (mode !== 'hlg') {
        throw new Error('Mode HDR tidak dikenal: ' + hdrMode);
      }
      chunks.push({
        data,
        isKey: s.isKey,
        timestampUs: (s.ptsTicks * 1e6) / v.timescale,
        durationUs: (s.durTicks * 1e6) / v.timescale
      });
    }
    return muxMp4(demuxed, chunks, {
      width: v.width, height: v.height, avcC: desc, targetFps: v.fps || 30, hdrMode: mode
    });
  }

  // Cached HDR readiness probe: true once a HEVC Main10 encoder config is
  // confirmed supported, false once probed and unsupported, null until probed.
  let hdrReadyCache = null;
  async function probeHdr() {
    if (hdrReadyCache !== null) return hdrReadyCache;
    if (!isSupported()) { hdrReadyCache = false; return hdrReadyCache; }
    try { hdrReadyCache = !!(await selectHdrEncoderConfig(640, 360, 30, 2000000)); } catch (_) { hdrReadyCache = false; }
    return hdrReadyCache;
  }
  function hdrReady() {
    return hdrReadyCache;
  }
  globalThis.MacengWebCodecs = {
    isSupported,
    prefersHardware,
    hdrReady,
    probeHdr,
    demux,
    encode,
    remuxHdr,
    targetDimensions,
    targetBitrateKbps,
    _internals: { muxMp4, makeAvc1, makeStsd, parseRotation, avcCodecString, hevcCodecString }
  };
})();
