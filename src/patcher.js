
/* UploadMacengMethod FastStart — our own implementation. */
'use strict';
/*
 * UploadMacengMethod FastStart Patch — independent implementation.
 *
 * Technique (understood by diffing a real before/after file pair, not
 * copied from any third-party source):
 *  - Reorders the container to classic "fast start" layout: ftyp, moov,
 *    a small free spacer, then mdat — moov moves BEFORE the media data.
 *  - Rescales the whole movie's timescale (mvhd) to a plain round value
 *    (1000), proportionally rescaling every tkhd/elst entry that's
 *    expressed in that timescale.
 *  - Shifts every existing chunk offset (stco/co64) by a constant delta
 *    to account for the new moov position — no sample table is rewritten,
 *    no track is added or cloned, no sample is inserted anywhere.
 *  - Updates the encoder tag (udta/meta/ilst ©too or mdta encoder) to
 *    UploadMacengMethod without URL/handle; artist, comment and all other
 *    metadata are preserved untouched.
 *  - Audio keeps the same codec, channel count, sample count and sample
 *    table, but the last few audio samples are overwritten in place with
 *    a fixed filler pattern, so those tail bytes differ from the source.
 *    Still no codec/channel-layout requirements, unlike a padding-based
 *    approach.
 */
const MacengFastStartEngine = (function () {
  const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'udta', 'ilst']);
  const TAG_TEXT = 'UploadMacengMethod';
  // Fixed AAC filler byte template (a generic codec-level filler pattern,
  // not creative content) used to overwrite the trailing audio samples —
  // truncated to match each sample's original byte length, so sample
  // count/sizes/chunk layout never change.
  const AUDIO_TAIL_FILLER = Uint8Array.from([
    0xa0, 0x98, 0x00, 0x40, 0x01, 0x28, 0x00, 0x64, 0x00, 0x00, 0x03, 0x50, 0x00, 0x00, 0x38, 0x00
  ]);
  const AUDIO_TAIL_SAMPLE_COUNT = 4;

  function u32(b, o) { return new DataView(b.buffer, b.byteOffset + o, 4).getUint32(0, false); }
  function u64(b, o) { return Number(new DataView(b.buffer, b.byteOffset + o, 8).getBigUint64(0, false)); }
  function wU32(b, o, v) { new DataView(b.buffer, b.byteOffset + o, 4).setUint32(0, v >>> 0, false); }
  function wU64(b, o, v) { new DataView(b.buffer, b.byteOffset + o, 8).setBigUint64(0, BigInt(Math.round(v)), false); }
  // Views an input without copying: a byte array (even one created in another
  // realm) is used as-is; only other buffers are wrapped.
  function asU8(x) {
    if (x instanceof Uint8Array || Object.prototype.toString.call(x) === '[object Uint8Array]') return x;
    return new Uint8Array(x);
  }
  function typeOf(b, o) { return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]); }
  function setType(b, o, t) { for (let i = 0; i < 4; i++) b[o + i] = t.charCodeAt(i); }
  function concat(parts) {
    let n = 0; for (const p of parts) n += p.length;
    const out = new Uint8Array(n); let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  function box(type, payload) {
    const size = 8 + payload.length;
    if (size > 0xffffffff) throw new Error('UploadMacengMethod FastStart: box ' + type + ' too large.');
    const out = new Uint8Array(size);
    wU32(out, 0, size); setType(out, 4, type); out.set(payload, 8);
    return out;
  }
  function readHeader(data, offset, limit) {
    if (offset + 8 > limit) return null;
    let size = u32(data, offset);
    const type = typeOf(data, offset + 4);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > limit) throw new Error('UploadMacengMethod FastStart: truncated ' + type + '.');
      size = u64(data, offset + 8); header = 16;
    } else if (size === 0) size = limit - offset;
    if (size < header || offset + size > limit) throw new Error('UploadMacengMethod FastStart: invalid ' + type + ' box.');
    return { type, offset, size, header, end: offset + size };
  }
  function parseTree(data, start, end) {
    const out = []; let o = start;
    while (o + 8 <= end) {
      const h = readHeader(data, o, end);
      if (!h) break;
      const node = { type: h.type, raw: data.slice(h.offset, h.end), children: null };
      if (CONTAINERS.has(h.type)) node.children = parseTree(data, h.offset + h.header, h.end);
      out.push(node); o = h.end;
    }
    return out;
  }
  function child(n, t) { return n.children ? n.children.find(c => c.type === t) || null : null; }
  function path(n, ts) { let c = n; for (const t of ts) { c = child(c, t); if (!c) return null; } return c; }
  function payloadStart(leaf) { return u32(leaf.raw, 0) === 1 ? 16 : 8; }
  function serialize(n) { return n.children ? box(n.type, concat(n.children.map(serialize))) : n.raw; }
  function cloneTree(n) { return { type: n.type, raw: n.raw ? n.raw.slice() : null, children: n.children ? n.children.map(cloneTree) : null }; }
  function tracks(moov) { return moov.children.filter(c => c.type === 'trak'); }
  function handlerOf(trak) {
    const h = path(trak, ['mdia', 'hdlr']);
    if (!h) return '';
    const p = payloadStart(h);
    return typeOf(h.raw, p + 8);
  }

  // mdhd/mvhd layout. tkhd is handled separately (see readTkhdDuration below).
  function readTimeHeader(leaf) {
    const p = payloadStart(leaf); const v = leaf.raw[p];
    return v === 1
      ? { version: 1, timescaleOffset: p + 20, durationOffset: p + 24, width: 8, timescale: u32(leaf.raw, p + 20), duration: u64(leaf.raw, p + 24) }
      : { version: 0, timescaleOffset: p + 12, durationOffset: p + 16, width: 4, timescale: u32(leaf.raw, p + 12), duration: u32(leaf.raw, p + 16) };
  }
  function readTkhdDuration(tkhd) {
    const p = payloadStart(tkhd); const v = tkhd.raw[p];
    const durationOffset = v === 1 ? p + 28 : p + 20;
    const width = v === 1 ? 8 : 4;
    return { durationOffset, width, duration: width === 8 ? u64(tkhd.raw, durationOffset) : u32(tkhd.raw, durationOffset) };
  }
  function bumpDuration(leaf, newDuration) {
    const info = readTimeHeader(leaf);
    const raw = leaf.raw.slice();
    if (info.width === 8) wU64(raw, info.durationOffset, newDuration);
    else wU32(raw, info.durationOffset, newDuration);
    leaf.raw = raw;
  }
  function bumpTkhdDuration(tkhd, newDuration) {
    const info = readTkhdDuration(tkhd);
    const raw = tkhd.raw.slice();
    if (info.width === 8) wU64(raw, info.durationOffset, newDuration);
    else wU32(raw, info.durationOffset, newDuration);
    tkhd.raw = raw;
  }

  function zeroTimestamps(node) {
    if (node.type === 'mvhd' || node.type === 'tkhd' || node.type === 'mdhd') {
      const raw = node.raw.slice();
      const p = payloadStart(node);
      const version = raw[p];
      if (version === 1) { wU64(raw, p + 4, 0); wU64(raw, p + 12, 0); }
      else { wU32(raw, p + 4, 0); wU32(raw, p + 8, 0); }
      node.raw = raw;
      return;
    }
    if (node.children) for (const c of node.children) zeroTimestamps(c);
  }

  // Zero the 32-byte "compressorname" field of the video sample entry
  // (avc1/hvc1) — it commonly carries an encoder/device identification
  // string left over from the original export.
  function zeroCompressorName(outMoov) {
    for (const trak of tracks(outMoov)) {
      if (handlerOf(trak) !== 'vide') continue;
      const stsd = path(trak, ['mdia', 'minf', 'stbl', 'stsd']);
      if (!stsd) continue;
      const p = payloadStart(stsd);
      const entryStart = p + 8; // version/flags(4) + entry_count(4)
      // VisualSampleEntry content layout (after the 8-byte entry box header):
      // reserved(6)+data_ref_index(2)+pre_defined(2)+reserved(2)+pre_defined(12)
      // +width(2)+height(2)+horizres(4)+vertres(4)+reserved(4)+frame_count(2)
      // = 42 bytes, then compressorname(32 bytes).
      const compressorOffset = entryStart + 8 + 42;
      if (compressorOffset + 32 > stsd.raw.byteLength) continue;
      const raw = stsd.raw.slice();
      for (let i = 0; i < 32; i++) raw[compressorOffset + i] = 0;
      stsd.raw = raw;
    }
  }

  function rescaleMovieTimescale(outMoov, newTimescale) {
    const mvhd = child(outMoov, 'mvhd');
    const mvhdInfo = readTimeHeader(mvhd);
    const oldTimescale = mvhdInfo.timescale;
    if (oldTimescale === newTimescale) return;
    const ratio = newTimescale / oldTimescale;

    {
      const raw = mvhd.raw.slice();
      wU32(raw, mvhdInfo.timescaleOffset, newTimescale);
      const newDur = Math.round(mvhdInfo.duration * ratio);
      if (mvhdInfo.width === 8) wU64(raw, mvhdInfo.durationOffset, newDur);
      else wU32(raw, mvhdInfo.durationOffset, newDur);
      mvhd.raw = raw;
    }

    for (const trak of tracks(outMoov)) {
      const tkhd = child(trak, 'tkhd');
      const d = readTkhdDuration(tkhd);
      bumpTkhdDuration(tkhd, Math.round(d.duration * ratio));

      const elst = path(trak, ['edts', 'elst']);
      if (elst) {
        const p = payloadStart(elst);
        const version = elst.raw[p];
        const entryCount = u32(elst.raw, p + 4);
        const entryWidth = version === 1 ? 20 : 12;
        const raw = elst.raw.slice();
        for (let i = 0; i < entryCount; i++) {
          const entryOffset = p + 8 + i * entryWidth;
          if (version === 1) {
            const dv = new DataView(raw.buffer, raw.byteOffset + entryOffset, 8);
            dv.setBigUint64(0, BigInt(Math.round(Number(dv.getBigUint64(0, false)) * ratio)), false);
          } else {
            wU32(raw, entryOffset, Math.round(u32(raw, entryOffset) * ratio));
          }
        }
        elst.raw = raw;
      }
    }
  }

  function readChunkOffsets(trak) {
    const stbl = path(trak, ['mdia', 'minf', 'stbl']);
    const n = stbl.children.find(c => c.type === 'stco' || c.type === 'co64');
    if (!n) throw new Error('UploadMacengMethod FastStart: stco/co64 not found.');
    const is64 = n.type === 'co64'; const p = payloadStart(n); const count = u32(n.raw, p + 4);
    const offs = new Array(count); let o = p + 8;
    for (let i = 0; i < count; i++) { offs[i] = is64 ? u64(n.raw, o) : u32(n.raw, o); o += is64 ? 8 : 4; }
    return { is64, offsets: offs };
  }
  function setChunkOffsets(trak, offsets, forceUse64) {
    const stbl = path(trak, ['mdia', 'minf', 'stbl']);
    const idx = stbl.children.findIndex(c => c.type === 'stco' || c.type === 'co64');
    const old = stbl.children[idx];
    const use64 = forceUse64 || offsets.some(v => v > 0xffffffff);
    const step = use64 ? 8 : 4;
    const p = payloadStart(old);
    const payload = new Uint8Array(8 + offsets.length * step);
    payload.set(old.raw.slice(p, p + 4), 0);
    wU32(payload, 4, offsets.length);
    let o = 8;
    for (const v of offsets) { if (use64) wU64(payload, o, v); else wU32(payload, o, v); o += step; }
    stbl.children[idx] = { type: use64 ? 'co64' : 'stco', raw: box(use64 ? 'co64' : 'stco', payload), children: null };
  }

  function makeDataAtom(text) {
    const utf8 = new TextEncoder().encode(text);
    const payload = new Uint8Array(8 + utf8.byteLength);
    wU32(payload, 0, 1); wU32(payload, 4, 0); payload.set(utf8, 8);
    return box('data', payload);
  }

  // ---- encoder metadata update (pure byte surgery inside moov) ----
  const ENCODER_ATOM = '\u00a9too';

  function rawBoxes(buf, start, end) {
    const out = []; let o = start;
    while (o + 8 <= end) {
      const h = readHeader(buf, o, end);
      if (!h) break;
      out.push(h); o = h.end;
    }
    return out;
  }
  function safeRawBoxes(buf, start, end) {
    try { return rawBoxes(buf, start, end); } catch (_) { return []; }
  }
  function boxSlice(buf, h) { return buf.slice(h.offset, h.end); }
  function asciiAt(buf, start, end) {
    let s = ''; for (let i = start; i < end; i++) s += String.fromCharCode(buf[i]); return s;
  }

  // Parses a meta box (ISO FullBox or QuickTime plain layout) into its child
  // box headers and hdlr handler type. Never throws on malformed metadata.
  function parseMetaBox(raw) {
    let h;
    try { h = readHeader(raw, 0, raw.length); } catch (_) { return null; }
    if (!h || h.type !== 'meta') return null;
    const payload = h.offset + h.header;
    const end = h.end;
    const looksBox = (p) => {
      if (p + 8 > end) return false;
      const sz = u32(raw, p);
      return sz >= 8 && p + sz <= end;
    };
    let body = payload + 4;
    if (payload + 4 > end) body = end;
    else if (u32(raw, payload) === 0) body = payload + 4;
    else if (looksBox(payload) && !looksBox(payload + 4)) body = payload;
    else if (!looksBox(payload + 4)) body = end;
    const kids = safeRawBoxes(raw, body, end);
    const hdlr = kids.find(k => k.type === 'hdlr');
    let hdlrType = '';
    if (hdlr) {
      const hp = hdlr.offset + hdlr.header;
      if (hp + 12 <= hdlr.end) hdlrType = typeOf(raw, hp + 8);
    }
    return { raw, payload, body, end, kids, hdlrType };
  }

  function readMdtaKeys(buf, keysBox) {
    const p = keysBox.offset + keysBox.header;
    if (p + 8 > keysBox.end) return [];
    const count = u32(buf, p + 4);
    const names = [];
    let o = p + 8;
    for (let i = 0; i < count && o + 8 <= keysBox.end; i++) {
      const size = u32(buf, o);
      if (size < 8 || o + size > keysBox.end) break;
      names.push(asciiAt(buf, o + 8, o + size));
      o += size;
    }
    return names;
  }

  function isEncoderKey(name) {
    const k = name.toLowerCase();
    return k === 'encoder' || k.endsWith('.encoder');
  }

  function metaWithIlst(raw, info, ilst, atoms) {
    const parts = [];
    if (info.body > info.payload) parts.push(raw.slice(info.payload, info.body));
    for (const k of info.kids) {
      if (k === ilst) parts.push(box('ilst', concat(atoms)));
      else parts.push(boxSlice(raw, k));
    }
    return box('meta', concat(parts));
  }

  // Updates only the encoder entries of an mdta meta box; artist, comment and
  // every unrelated key/value are preserved byte-for-byte.
  function rewriteMdta(raw, info, tagText) {
    const ilst = info.kids.find(k => k.type === 'ilst');
    if (!ilst) return { raw, found: false };
    const keysBox = info.kids.find(k => k.type === 'keys');
    const keys = keysBox ? readMdtaKeys(raw, keysBox) : [];
    const items = safeRawBoxes(raw, ilst.offset + ilst.header, ilst.end);
    let found = false;
    let changed = false;
    const out = [];
    for (const it of items) {
      const idx = u32(raw, it.offset + 4);
      const name = idx >= 1 && idx <= keys.length ? keys[idx - 1] : '';
      if (name && isEncoderKey(name)) {
        found = true;
        changed = true;
        out.push(box(it.type, makeDataAtom(tagText)));
      } else {
        out.push(boxSlice(raw, it));
      }
    }
    if (!changed) return { raw, found };
    return { raw: metaWithIlst(raw, info, ilst, out), found };
  }

  // Ensures an mdir ilst has exactly one ©too encoder atom equal to tagText;
  // every other atom (©ART, ©cmt, ©nam, covr, ...) is preserved verbatim.
  function rewriteMdir(raw, info, tagText) {
    const ilst = info.kids.find(k => k.type === 'ilst');
    if (!ilst) return { raw, found: false };
    const atoms = safeRawBoxes(raw, ilst.offset + ilst.header, ilst.end);
    let found = false;
    let changed = false;
    const out = [];
    for (const atom of atoms) {
      if (atom.type === ENCODER_ATOM) {
        if (!found) {
          out.push(box(ENCODER_ATOM, makeDataAtom(tagText)));
          found = true;
          changed = true;
        } else {
          changed = true; // drop duplicate encoder atoms
        }
      } else {
        out.push(boxSlice(raw, atom));
      }
    }
    if (!found) {
      out.push(box(ENCODER_ATOM, makeDataAtom(tagText)));
      found = true;
      changed = true;
    }
    if (!changed) return { raw, found };
    return { raw: metaWithIlst(raw, info, ilst, out), found };
  }

  // Rewrites a udta box: updates direct ©too atoms and encoder entries inside
  // its meta boxes; all other metadata atoms/boxes are kept untouched.
  function rewriteUdta(raw, tagText) {
    let h;
    try { h = readHeader(raw, 0, raw.length); } catch (_) { return { raw, found: false }; }
    if (!h || h.type !== 'udta') return { raw, found: false };
    const kids = safeRawBoxes(raw, h.offset + h.header, h.end);
    let found = false;
    let changed = false;
    const out = [];
    for (const k of kids) {
      const childRaw = boxSlice(raw, k);
      if (k.type === 'meta') {
        const info = parseMetaBox(childRaw);
        let res = { raw: childRaw, found: false };
        if (info) {
          if (info.hdlrType === 'mdta') res = rewriteMdta(childRaw, info, tagText);
          else if (info.hdlrType === 'mdir') res = rewriteMdir(childRaw, info, tagText);
        }
        if (res.found) found = true;
        if (res.raw !== childRaw) changed = true;
        out.push(res.raw);
      } else if (k.type === ENCODER_ATOM) {
        found = true;
        changed = true;
        out.push(box(ENCODER_ATOM, makeDataAtom(tagText)));
      } else {
        out.push(childRaw);
      }
    }
    if (!changed) return { raw, found };
    return { raw: box('udta', concat(out)), found };
  }

  function makeCanonicalEncoderUdta(tagText) {
    const hdlrPayload = new Uint8Array(20);
    hdlrPayload.set(new TextEncoder().encode('mdir'), 8);
    const meta = box('meta', concat([
      new Uint8Array(4),
      box('hdlr', hdlrPayload),
      box('ilst', box(ENCODER_ATOM, makeDataAtom(tagText)))
    ]));
    return box('udta', meta);
  }

  // Updates encoder metadata in place across every udta/meta box under moov
  // (mdir ilst ©too, QuickTime direct ©too, mdta keyed encoder). Artist,
  // comment, titles, artwork and all other metadata are preserved; existing
  // metadata boxes are never dropped. Only when the file has no encoder entry
  // at all is one canonical udta/meta/ilst ©too added.
  function sanitizeMoovMetadata(outMoov, tagText) {
    let encoderFound = false;
    const children = [];
    for (const c of outMoov.children) {
      if (c.type === 'udta') {
        const res = rewriteUdta(c.raw, tagText);
        if (res.found) encoderFound = true;
        children.push(res.raw === c.raw ? c : { type: 'udta', raw: res.raw, children: null });
      } else if (c.type === 'meta') {
        const info = parseMetaBox(c.raw);
        let res = { raw: c.raw, found: false };
        if (info) {
          if (info.hdlrType === 'mdta') res = rewriteMdta(c.raw, info, tagText);
          else if (info.hdlrType === 'mdir') res = rewriteMdir(c.raw, info, tagText);
        }
        if (res.found) encoderFound = true;
        children.push(res.raw === c.raw ? c : { type: 'meta', raw: res.raw, children: null });
      } else {
        children.push(c);
      }
    }
    outMoov.children = children;
    if (!encoderFound) {
      outMoov.children.push({
        type: 'udta',
        raw: makeCanonicalEncoderUdta(tagText),
        children: null
      });
    }
  }

  function readStsz(trak) {
    const n = path(trak, ['mdia', 'minf', 'stbl', 'stsz']);
    const p = payloadStart(n);
    const defSize = u32(n.raw, p + 4), count = u32(n.raw, p + 8);
    const sizes = new Array(count);
    if (defSize) sizes.fill(defSize);
    else { let o = p + 12; for (let i = 0; i < count; i++, o += 4) sizes[i] = u32(n.raw, o); }
    return sizes;
  }
  function readStsc(trak) {
    const n = path(trak, ['mdia', 'minf', 'stbl', 'stsc']);
    const p = payloadStart(n); const count = u32(n.raw, p + 4); const rows = [];
    let o = p + 8; for (let i = 0; i < count; i++, o += 12) rows.push([u32(n.raw, o), u32(n.raw, o + 4), u32(n.raw, o + 8)]);
    return rows;
  }

  // Maps every sample of a track to its [absoluteOffset, size] in the
  // ORIGINAL file, using that track's own (untouched) stsz/stsc/chunk
  // offset tables. Needed to locate the trailing audio samples to
  // overwrite in-place inside mdat.
  function getSampleSpans(trak) {
    const sizes = readStsz(trak);
    const stsc = readStsc(trak);
    const { offsets } = readChunkOffsets(trak);
    const spans = [];
    let sampleIndex = 0;
    for (let chunkNum = 1; chunkNum <= offsets.length && sampleIndex < sizes.length; chunkNum++) {
      let entry = stsc[0];
      for (const e of stsc) if (e[0] <= chunkNum) entry = e;
      const count = Math.min(entry[1], sizes.length - sampleIndex);
      let pos = offsets[chunkNum - 1];
      for (let j = 0; j < count; j++) {
        const len = sizes[sampleIndex++];
        spans.push([pos, len]);
        pos += len;
      }
    }
    return spans;
  }

  // Overwrites the last `count` samples of the audio track inside `target`,
  // whose media data starts at `mediaStart` (sample offsets stay relative to
  // mdat content start) with the fixed AAC filler pattern, truncated to each
  // sample's own byte length. Leaves every other byte — including all of the
  // video track and every earlier audio sample — untouched.
  function overwriteAudioTail(target, mediaStart, audioTrak, mdatContentStart, count) {
    const spans = getSampleSpans(audioTrak);
    const n = Math.min(count, spans.length);
    for (let i = spans.length - n; i < spans.length; i++) {
      const [absOffset, size] = spans[i];
      const relOffset = mediaStart + (absOffset - mdatContentStart);
      if (relOffset < mediaStart || relOffset + size > target.length) {
        throw new Error('UploadMacengMethod FastStart: audio tail sample out of range.');
      }
      for (let b = 0; b < size; b++) {
        target[relOffset + b] = b < AUDIO_TAIL_FILLER.length ? AUDIO_TAIL_FILLER[b] : 0;
      }
    }
  }

  function makeMdatHeader(payloadLength) {
    const size8 = 8 + payloadLength;
    if (size8 <= 0xffffffff) {
      const h = new Uint8Array(8); wU32(h, 0, size8); setType(h, 4, 'mdat'); return h;
    }
    const h = new Uint8Array(16); wU32(h, 0, 1); setType(h, 4, 'mdat'); wU64(h, 8, 16 + payloadLength); return h;
  }

  function patchContainer(input, opts) {
    opts = opts || {};
    const newMovieTimescale = opts.movieTimescale || 1000;
    input = asU8(input);

    const top = []; let o = 0;
    while (o + 8 <= input.length) {
      const h = readHeader(input, o, input.length);
      if (!h) break;
      top.push(h); o = h.end;
    }
    const ftyp = top.find(x => x.type === 'ftyp');
    const moovTop = top.find(x => x.type === 'moov');
    const mdats = top.filter(x => x.type === 'mdat');
    if (!ftyp || !moovTop || mdats.length !== 1) {
      throw new Error('UploadMacengMethod FastStart: membutuhkan ftyp, moov, dan tepat satu mdat.');
    }
    if (top.some(x => ['moof', 'sidx', 'mfra'].includes(x.type))) {
      throw new Error('UploadMacengMethod FastStart: fragmented MP4 tidak didukung.');
    }
    const mdat = mdats[0];
    const mdatContentStart = mdat.offset + mdat.header;
    // A view, never a copy: the media bytes are written once, straight into
    // their final place in the output below.
    const mediaView = input.subarray(mdatContentStart, mdat.end);
    const mediaLength = mediaView.length;

    const moov = { type: 'moov', raw: input.slice(moovTop.offset, moovTop.end), children: parseTree(input, moovTop.offset + moovTop.header, moovTop.end) };
    const outMoov = cloneTree(moov);
    const audioTrakOriginal = tracks(moov).find(t => handlerOf(t) === 'soun');

    // Update encoder metadata only (©too = TAG_TEXT, no URL/handle); artist,
    // comment and all other metadata are preserved. Done before the
    // placeholder moov pass so chunk offsets account for the final moov size.
    sanitizeMoovMetadata(outMoov, TAG_TEXT);

    zeroTimestamps(outMoov);
    zeroCompressorName(outMoov);
    rescaleMovieTimescale(outMoov, newMovieTimescale);

    const ftypBytes = input.slice(ftyp.offset, ftyp.end);
    const free = box('free', new Uint8Array(0));
    const mdatHeader = makeMdatHeader(mediaLength);

    // Pass 1: placeholder chunk offsets (0) just to measure moov's size.
    const originalOffsets = tracks(outMoov).map(t => readChunkOffsets(t));
    tracks(outMoov).forEach((t, i) => setChunkOffsets(t, originalOffsets[i].offsets.map(() => 0), originalOffsets[i].is64));
    const moovPlaceholder = serialize(outMoov);

    const newMediaStart = ftypBytes.length + moovPlaceholder.length + free.length + mdatHeader.length;
    const shift = newMediaStart - (mdat.offset + mdat.header);

    // Pass 2: apply the real shift to every track's existing chunk offsets.
    tracks(outMoov).forEach((t, i) => {
      const shifted = originalOffsets[i].offsets.map(v => v + shift);
      setChunkOffsets(t, shifted, originalOffsets[i].is64 || shifted.some(v => v > 0xffffffff));
    });
    const moovBytes = serialize(outMoov);
    if (moovBytes.length !== moovPlaceholder.length) {
      throw new Error('UploadMacengMethod FastStart: ukuran moov berubah setelah finalisasi offset.');
    }

    // One allocation for the whole result; the media data is copied into it
    // exactly once and the audio tail is patched in place afterwards.
    const output = new Uint8Array(newMediaStart + mediaLength);
    let writeAt = 0;
    for (const part of [ftypBytes, moovBytes, free, mdatHeader]) { output.set(part, writeAt); writeAt += part.length; }
    const mediaStart = writeAt;
    output.set(mediaView, mediaStart);
    if (audioTrakOriginal) {
      overwriteAudioTail(output, mediaStart, audioTrakOriginal, mdatContentStart, AUDIO_TAIL_SAMPLE_COUNT);
    }

    return {
      bytes: output,
      report: {
        engine: 'UploadMacengMethod FastStart (Classic-style)',
        videoUntouched: true,
        audioTailOverwritten: audioTrakOriginal ? AUDIO_TAIL_SAMPLE_COUNT : 0,
        moovMovedBeforeMdat: true,
        movieTimescale: newMovieTimescale
      }
    };
  }

  // Verifies a patch only reordered the container: same ftyp brand, same
  // tracks/handlers, every chunk offset moved by the media shift, stsz/stsc
  // byte-identical, the video track 100% byte-identical, and the audio track
  // byte-identical except for (at most) its last AUDIO_TAIL_SAMPLE_COUNT
  // samples, which are expected to have been overwritten with filler. For a
  // file without audio the whole mdat payload must match.
  function verifyDetailed(originalInput, outputInput) {
    const a = asU8(originalInput);
    const b = asU8(outputInput);
    // Failure reasons, so the caller can name the actual problem instead of a
    // generic "verification failed": 'unreadable' | 'structure' | 'tables' | 'media'.
    const fail = (reason) => ({ ok: false, reason });

    function parseFile(buf) {
      const top = []; let o = 0;
      while (o + 8 <= buf.length) {
        const h = readHeader(buf, o, buf.length);
        if (!h) break;
        top.push(h); o = h.end;
      }
      const ftyp = top.find(x => x.type === 'ftyp');
      const moovTop = top.find(x => x.type === 'moov');
      const mdats = top.filter(x => x.type === 'mdat');
      if (!ftyp || !moovTop || mdats.length !== 1) return null;
      const moov = { type: 'moov', raw: buf.slice(moovTop.offset, moovTop.end), children: parseTree(buf, moovTop.offset + moovTop.header, moovTop.end) };
      return {
        buf, moov, mdatContentStart: mdats[0].offset + mdats[0].header, mdatEnd: mdats[0].end,
        ftypType: typeOf(buf, ftyp.offset + 8)   // major_brand, not the box type
      };
    }

    // Chunk-offset table of a track, or null when it has none.
    function offsetsOf(trak) {
      try { return readChunkOffsets(trak).offsets; } catch (_) { return null; }
    }

    // The reorder moves media data by exactly (new mdat start - old mdat start),
    // so every chunk offset must differ from its input value by that same
    // amount — a corrupted stco/co64 entry breaks this.
    function offsetsShiftedBy(traksA, traksB, shift) {
      let seen = 0;
      for (let i = 0; i < traksA.length; i++) {
        const oa = offsetsOf(traksA[i]), ob = offsetsOf(traksB[i]);
        if (!oa || !ob) { if (!!oa !== !!ob) return false; continue; }
        if (oa.length !== ob.length) return false;
        for (let j = 0; j < oa.length; j++) {
          if (ob[j] - oa[j] !== shift) return false;
          seen++;
        }
      }
      return seen > 0;
    }

    // Per-sample [offset, length] spans, or null when the track has no complete
    // stsz/stsc/stco set (then only whole-media comparison is meaningful).
    function spansOf(trak) {
      try { return getSampleSpans(trak); } catch (_) { return null; }
    }
    // Word-wise equality over two views of equal length; copies nothing.
    function sameBytes(x, y) {
      const n = x.length;
      if (n !== y.length) return false;
      const words = n >>> 2;
      if (words) {
        const dx = new DataView(x.buffer, x.byteOffset, n);
        const dy = new DataView(y.buffer, y.byteOffset, n);
        for (let w = 0; w < words; w++) {
          const o = w * 4;
          if (dx.getUint32(o) !== dy.getUint32(o)) return false;
        }
      }
      for (let i = words * 4; i < n; i++) if (x[i] !== y[i]) return false;
      return true;
    }
    function sameSpan(fa, fb, sa, sb) {
      if (sa[1] !== sb[1]) return false;
      return sameBytes(fa.buf.subarray(sa[0], sa[0] + sa[1]), fb.buf.subarray(sb[0], sb[0] + sb[1]));
    }
    function sameMediaPayload(fa, fb) {
      return sameBytes(
        fa.buf.subarray(fa.mdatContentStart, fa.mdatEnd),
        fb.buf.subarray(fb.mdatContentStart, fb.mdatEnd)
      );
    }

    try {
      const fa = parseFile(a), fb = parseFile(b);
      if (!fa || !fb) return fail('unreadable');
      // Required boxes: ftyp keeps its brand, the output still has an mvhd.
      if (fa.ftypType !== fb.ftypType) return fail('structure');
      if (!child(fb.moov, 'mvhd')) return fail('structure');

      const traksA = tracks(fa.moov), traksB = tracks(fb.moov);
      if (traksA.length !== traksB.length) return fail('structure');
      for (let i = 0; i < traksA.length; i++) {
        if (handlerOf(traksA[i]) !== handlerOf(traksB[i])) return fail('structure');
        // No sample table is rewritten besides the chunk-offset one: stsz/stsc
        // must come through byte-identical.
        for (const t of ['stsz', 'stsc']) {
          const x = path(traksA[i], ['mdia', 'minf', 'stbl', t]);
          const y = path(traksB[i], ['mdia', 'minf', 'stbl', t]);
          if (!!x !== !!y) return fail('structure');
          if (x && !sameBytes(x.raw, y.raw)) return fail('structure');
        }
      }
      if (!offsetsShiftedBy(traksA, traksB, fb.mdatContentStart - fa.mdatContentStart)) return fail('structure');

      const videoA = traksA.find(t => handlerOf(t) === 'vide');
      const videoB = traksB.find(t => handlerOf(t) === 'vide');
      const audioA = traksA.find(t => handlerOf(t) === 'soun');
      const audioB = traksB.find(t => handlerOf(t) === 'soun');

      if (!!videoA !== !!videoB || !!audioA !== !!audioB) return fail('structure');

      // No audio track: the engine must leave every media byte alone, so the
      // whole mdat payload is compared directly (no sample tables needed).
      if (!audioA) return sameMediaPayload(fa, fb) ? { ok: true } : fail('media');

      if (videoA) {
        const videoSpansA = spansOf(videoA);
        const videoSpansB = spansOf(videoB);
        // A parseable track without a complete stsz/stsc/stco set cannot be
        // sample-compared: report it as such instead of a generic mismatch.
        if (!videoSpansA || !videoSpansB) return fail('tables');
        if (videoSpansA.length !== videoSpansB.length) return fail('structure');
        for (let i = 0; i < videoSpansA.length; i++) {
          if (!sameSpan(fa, fb, videoSpansA[i], videoSpansB[i])) return fail('media');
        }
      }

      const audioSpansA = spansOf(audioA);
      const audioSpansB = spansOf(audioB);
      if (!audioSpansA || !audioSpansB) return fail('tables');
      if (audioSpansA.length !== audioSpansB.length) return fail('structure');
      // Only the trailing filler samples may differ.
      const tailStart = Math.max(0, audioSpansA.length - AUDIO_TAIL_SAMPLE_COUNT);
      for (let i = 0; i < tailStart; i++) {
        if (!sameSpan(fa, fb, audioSpansA[i], audioSpansB[i])) return fail('media');
      }
      return { ok: true };
    } catch (_) {
      return fail('unreadable');
    }
  }

  // Boolean wrapper kept for callers that only need pass/fail.
  function verifyUntouched(originalInput, outputInput) {
    return verifyDetailed(originalInput, outputInput).ok;
  }

  return { patchContainer, verifyUntouched, verifyDetailed };
})();

window.MacengFastStart = MacengFastStartEngine;

/* ======================================================================
 * UploadMacengMethod - adapter (MacengMp4Patcher)
 * Menjembatani MacengFastStart dengan upload-card.js (processAndReport).
 * ====================================================================== */
(function (g) {
  'use strict';
  const E = g.MacengFastStart;
  if (!E) return;
  // Brand checks go through Object.prototype.toString so they also hold for
  // buffers created in another realm. A Uint8Array input is returned as the
  // same instance — copying here would double a 1 GB upload's memory.
  const tagOf = (x) => Object.prototype.toString.call(x);
  const toU8 = (x) => {
    if (x instanceof Uint8Array || tagOf(x) === '[object Uint8Array]') return x;
    if (x instanceof ArrayBuffer || tagOf(x) === '[object ArrayBuffer]') return new Uint8Array(x);
    if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
    throw new Error('Buffer video tidak valid.');
  };
  // Peak memory is roughly input + output (a 3.9 GB file needs ~8 GB): a format ceiling, not a practical one.
  const MAX_BYTES = 0xFFFFFFFF;
  const TOO_LARGE = 'File > 4 GB tidak didukung. File too large (max 4 GB).';
  const EMPTY = 'File kosong. Empty file.';
  const VERIFY_GENERIC = 'Hasil patch gagal diverifikasi (video track berubah). Patch verification failed.';
  const VERIFY_MSG = {
    tables: 'Tabel sampel tidak lengkap (stsz/stsc/stco); patch tidak dapat diverifikasi. Incomplete sample table; patch could not be verified.',
    structure: 'Struktur hasil patch tidak valid. Patch structure verification failed.',
    unreadable: 'Hasil patch tidak dapat dibaca ulang. Patched output could not be re-read; patch verification failed.'
  };
  // Size from the descriptor alone (File/Blob, ArrayBuffer, typed array/view).
  const declaredSize = (input) => {
    if (!input) return -1;
    if (typeof input.size === 'number') return input.size;
    if (typeof input.byteLength === 'number') return input.byteLength;
    if (typeof input.length === 'number') return input.length;
    return -1;
  };
  const tooLarge = (input) => declaredSize(input) > MAX_BYTES;
  const isEmpty = (input) => declaredSize(input) === 0;
  function processAndReport(input) {
    // Both checks read the descriptor only, before any conversion or copy.
    if (isEmpty(input)) throw new Error(EMPTY);
    if (tooLarge(input)) throw new Error(TOO_LARGE);
    const u8 = toU8(input);
    if (!u8.length) throw new Error(EMPTY);
    const res = E.patchContainer(u8);
    const check = E.verifyDetailed(u8, res.bytes);
    if (!check.ok) throw new Error(VERIFY_MSG[check.reason] || VERIFY_GENERIC);
    return res;
  }
  g.MacengMp4Patcher = {
    version: '{{VERSION}}',
    engine: 'UploadMacengMethod',
    processAndReport,
    // Internal helpers, exposed for the regression suite (tools/test-patcher.mjs).
    _verify: E.verifyUntouched,
    _verifyDetailed: E.verifyDetailed,
    _toU8: toU8,
    _tooLarge: tooLarge,
    patchWithReport: processAndReport,
    quickPatch: (b) => processAndReport(b).bytes,
    patchContainer: (b) => processAndReport(b).bytes
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
