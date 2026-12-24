/* MACENG: tiny MP4/MOV metadata + atom reader (resolution, fps, bitrate, codec, tags, atoms). Runs locally. */
(() => {
  'use strict';
  const AVC_PROFILES = { 66: 'Baseline', 77: 'Main', 88: 'Extended', 100: 'High', 110: 'High10', 122: 'High422', 244: 'High444' };
  const HEVC_PROFILES = { 1: 'Main', 2: 'Main10', 3: 'MainStill' };
  const MAX_TAG_CHARS = 160;
  const LARGE_FILE = 512 * 1024 * 1024;
  const FRAG_TYPES = ['moof', 'sidx', 'mfra'];

  function gcd(a, b) {
    let x = Math.abs(a), y = Math.abs(b);
    while (y) { const t = x % y; x = y; y = t; }
    return x || 1;
  }

  function reader(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const t4 = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
    function* boxes(s, e) {
      let o = s;
      while (o + 8 <= e) {
        let size = dv.getUint32(o), hdr = 8;
        const t = t4(o + 4);
        if (size === 1) { if (o + 16 > e) return; size = Number(dv.getBigUint64(o + 8)); hdr = 16; }
        else if (size === 0) size = e - o;
        if (o + size > e) size = e - o;
        if (size < hdr) return;
        yield { t, o, s: o + hdr, e: o + size, size };
        o += size;
      }
    }
    const find = (b, t) => { if (!b) return null; for (const x of boxes(b.s, b.e)) if (x.t === t) return x; return null; };
    return { dv, t4, boxes, find };
  }

  // UTF-8-safe decode with code-point boundary truncation; never throws.
  function utf8(bytes, s, e, max) {
    while (e > s && bytes[e - 1] === 0) e--;
    const cap = max || MAX_TAG_CHARS;
    let out = '', i = s, truncated = false;
    while (i < e) {
      if (out.length >= cap) { truncated = true; break; }
      const b = bytes[i++];
      let cp;
      if (b < 0x80) cp = b;
      else if (b >= 0xC2 && b < 0xE0) {
        if (i >= e) break;
        const b2 = bytes[i++];
        if ((b2 & 0xC0) !== 0x80) { out += '\uFFFD'; continue; }
        cp = ((b & 0x1F) << 6) | (b2 & 0x3F);
      } else if (b >= 0xE0 && b < 0xF0) {
        if (i + 1 >= e) break;
        const b2 = bytes[i++], b3 = bytes[i++];
        if ((b2 & 0xC0) !== 0x80 || (b3 & 0xC0) !== 0x80) { out += '\uFFFD'; continue; }
        cp = ((b & 0x0F) << 12) | ((b2 & 0x3F) << 6) | (b3 & 0x3F);
        if (cp >= 0xD800 && cp <= 0xDFFF) cp = 0xFFFD;
      } else if (b >= 0xF0 && b < 0xF5) {
        if (i + 2 >= e) break;
        const b2 = bytes[i++], b3 = bytes[i++], b4 = bytes[i++];
        if ((b2 & 0xC0) !== 0x80 || (b3 & 0xC0) !== 0x80 || (b4 & 0xC0) !== 0x80) { out += '\uFFFD'; continue; }
        cp = ((b & 0x07) << 18) | ((b2 & 0x3F) << 12) | ((b3 & 0x3F) << 6) | (b4 & 0x3F);
        if (cp > 0x10FFFF) cp = 0xFFFD;
      } else { out += '\uFFFD'; continue; }
      out += String.fromCodePoint(cp);
    }
    return truncated ? out + '…' : out;
  }

  function parse(bytes) {
    const { dv, t4, boxes, find } = reader(bytes);

    const root = { s: 0, e: bytes.length };
    const ftyp = find(root, 'ftyp');
    const container = ftyp && t4(ftyp.s) === 'qt  ' ? 'MOV' : 'MP4';
    const moov = find(root, 'moov');
    if (!moov) throw new Error('moov tidak ditemukan');

    for (const trak of boxes(moov.s, moov.e)) {
      if (trak.t !== 'trak') continue;
      const mdia = find(trak, 'mdia');
      const hdlr = find(mdia, 'hdlr');
      if (!hdlr || t4(hdlr.s + 8) !== 'vide') continue;

      const out = { container, w: null, h: null, fps: 0, fpsNum: 0, fpsDen: 0, rotation: 0, bitrate: 0, codecKey: '', codec: '-' };

      const mdhd = find(mdia, 'mdhd');
      let ts = 0, dur = 0;
      if (mdhd) {
        if (bytes[mdhd.s] === 1) { ts = dv.getUint32(mdhd.s + 20); dur = Number(dv.getBigUint64(mdhd.s + 24)); }
        else { ts = dv.getUint32(mdhd.s + 12); dur = dv.getUint32(mdhd.s + 16); }
      }
      const seconds = ts ? dur / ts : 0;

      const stbl = find(find(mdia, 'minf'), 'stbl');
      const stsd = find(stbl, 'stsd');
      if (stsd) {
        // stsd payload = version/flags(4) + entry_count(4), then entry header(8).
        // VisualSampleEntry carries width/height at +24/+26 relative to that
        // header; anything else (and entries too short to reach them) has no
        // readable dimensions -> null, never a garbage number.
        const es = stsd.s + 16, type = t4(stsd.s + 12);
        const visual = ['avc1', 'avc3', 'hvc1', 'hev1', 'av01', 'vp09'].includes(type);
        if (visual && es + 28 <= stsd.e) {
          out.w = dv.getUint16(es + 24);
          out.h = dv.getUint16(es + 26);
        }
        const kids = { s: es + 78, e: stsd.e };
        if (type === 'avc1' || type === 'avc3') {
          out.codecKey = 'avc';
          const c = find(kids, 'avcC');
          out.codec = 'H.264' + (c ? ' ' + (AVC_PROFILES[bytes[c.s + 1]] || '') + ' L' + (bytes[c.s + 3] / 10).toFixed(1) : '');
        } else if (type === 'hvc1' || type === 'hev1') {
          out.codecKey = 'hevc';
          const c = find(kids, 'hvcC');
          out.codec = 'H.265' + (c ? ' ' + (HEVC_PROFILES[bytes[c.s + 1] & 31] || '') + ' L' + (bytes[c.s + 12] / 30).toFixed(1) : '');
        } else if (type === 'av01') { out.codecKey = 'av1'; out.codec = 'AV1'; }
        else if (type === 'vp09') { out.codecKey = 'vp9'; out.codec = 'VP9'; }
        else out.codec = type.trim();
      }

      // Display rotation from the tkhd transform; 90/270 swaps stored w/h.
      const tkhd = find(trak, 'tkhd');
      if (tkhd) {
        const mo = tkhd.s + (bytes[tkhd.s] === 1 ? 52 : 40);
        const a = dv.getInt32(mo);
        const b = dv.getInt32(mo + 4);
        const d = dv.getInt32(mo + 16);
        let rot = 0;
        if (a === 0 && d === 0) rot = b > 0 ? 90 : b < 0 ? 270 : 0;
        else if (a < 0 && d < 0) rot = 180;
        else if (Math.abs(b) === 0x10000) rot = b > 0 ? 90 : 270;
        out.rotation = rot;
        if (out.w != null && (rot === 90 || rot === 270)) { const x = out.w; out.w = out.h; out.h = x; }
      }

      const stts = find(stbl, 'stts');
      if (stts && ts) {
        const n = dv.getUint32(stts.s + 4);
        let cnt = 0, tot = 0;
        for (let i = 0; i < n; i++) { const c = dv.getUint32(stts.s + 8 + i * 8), d = dv.getUint32(stts.s + 12 + i * 8); cnt += c; tot += c * d; }
        if (tot) {
          out.fps = cnt * ts / tot;
          const g = gcd(cnt * ts, tot);
          out.fpsNum = Math.round(cnt * ts / g);
          out.fpsDen = Math.round(tot / g);
        }
      }

      const stsz = find(stbl, 'stsz');
      if (stsz && seconds) {
        const fixed = dv.getUint32(stsz.s + 4), n = dv.getUint32(stsz.s + 8);
        let sum = 0;
        if (fixed) sum = fixed * n;
        else for (let i = 0; i < n; i++) sum += dv.getUint32(stsz.s + 12 + i * 4);
        out.bitrate = sum * 8 / seconds;
      }
      return out;
    }
    throw new Error('track video tidak ditemukan');
  }

  /* Metadata tags: mdir ilst, mdta keys+ilst, direct QuickTime udta. */

  function readKeys(rd, bytes, keysBox) {
    const { dv } = rd;
    const out = [];
    if (!keysBox || keysBox.s + 8 > keysBox.e) return out;
    let n = dv.getUint32(keysBox.s + 4);
    if (n > 4096) n = 4096;
    let o = keysBox.s + 8;
    for (let i = 0; i < n && o + 8 <= keysBox.e; i++) {
      const sz = dv.getUint32(o);
      if (sz < 8 || o + sz > keysBox.e) break;
      out.push(utf8(bytes, o + 8, o + sz, 128));
      o += sz;
    }
    return out;
  }

  function readIlst(rd, bytes, ilst, keys, tags) {
    const { dv, boxes, find } = rd;
    for (const atom of boxes(ilst.s, ilst.e)) {
      let key;
      if (keys) {
        const idx = dv.getUint32(atom.o + 4);
        key = keys[idx - 1] || ('#' + idx);
      } else key = atom.t;
      const data = find(atom, 'data');
      let value = '', kind = 'text', size = Math.max(0, atom.e - atom.s);
      if (key === 'covr') {
        kind = 'image';
        size = data ? Math.max(0, data.e - data.s - 8) : size;
      } else if (data) {
        if (data.s + 8 <= data.e) {
          const dtype = dv.getUint32(data.s) & 0xFFFFFF;
          const vs = data.s + 8;
          size = data.e - vs;
          if (dtype === 13 || dtype === 14 || dtype === 12 || dtype === 27) kind = 'image';
          else if (dtype === 1 || dtype === 0) { kind = 'text'; value = utf8(bytes, vs, data.e, MAX_TAG_CHARS); }
          else kind = 'binary';
        } else kind = 'binary';
      } else {
        // Some writers omit the data atom; keep short printable text, else binary.
        const raw = utf8(bytes, atom.s, atom.e, MAX_TAG_CHARS);
        if (raw && !/[\u0000-\u001f]/.test(raw)) value = raw;
        else kind = 'binary';
      }
      tags.push({ key, value, kind, size });
    }
  }

  function scanMeta(rd, bytes, meta, tags) {
    const { t4, find } = rd;
    const start = meta.s + 4; // full box: version/flags
    if (start >= meta.e) return;
    const inner = { s: start, e: meta.e };
    const hdlr = find(inner, 'hdlr');
    const handler = hdlr && hdlr.s + 12 <= hdlr.e ? t4(hdlr.s + 8) : '';
    const ilst = find(inner, 'ilst');
    if (!ilst) return;
    if (handler === 'mdta') {
      const keys = find(inner, 'keys');
      readIlst(rd, bytes, ilst, readKeys(rd, bytes, keys), tags);
    } else {
      readIlst(rd, bytes, ilst, null, tags);
    }
  }

  function scanUdta(rd, bytes, udta, tags) {
    const { dv, boxes } = rd;
    for (const a of boxes(udta.s, udta.e)) {
      if (a.t === 'meta') { scanMeta(rd, bytes, a, tags); continue; }
      // direct QuickTime tags are the ©-prefixed atoms; skip other udta boxes
      if (a.o + 4 >= a.e || bytes[a.o + 4] !== 0xA9) continue;
      const len = a.e - a.s;
      let value = '';
      if (len >= 4) {
        // QuickTime text atom: 2-byte length + 2-byte language + UTF-8 text.
        const n = dv.getUint16(a.s);
        if (n > 0 && a.s + 4 + n <= a.e) value = utf8(bytes, a.s + 4, a.s + 4 + n, MAX_TAG_CHARS);
      }
      if (!value) value = utf8(bytes, a.s, a.e, MAX_TAG_CHARS);
      tags.push({ key: a.t, value, kind: 'text', size: len });
    }
  }

  function extractTags(rd, bytes, moov) {
    const { boxes } = rd;
    const tags = [];
    try {
      for (const c of boxes(moov.s, moov.e)) {
        try {
          if (c.t === 'meta') scanMeta(rd, bytes, c, tags);
          else if (c.t === 'udta') scanUdta(rd, bytes, c, tags);
        } catch (_) {}
      }
    } catch (_) {}
    return tags;
  }

  // HDR label from explicit metadata: Dolby Vision (dvh1/dvhe/dvcC/dvvC),
  // colr nclx transfer 16 (PQ -> HDR10) / 18 (HLG), mdcv/clli -> HDR10,
  // HEVC Main10 without explicit transfer -> 'unknown', otherwise 'SDR'.
  function scanTracks(rd, bytes, moov) {
    const { dv, t4, boxes, find } = rd;
    let hasAudio = false, hdr = 'SDR', hdrMode = 'sdr', hdrDone = false;
    for (const trak of boxes(moov.s, moov.e)) {
      if (trak.t !== 'trak') continue;
      const mdia = find(trak, 'mdia');
      const hdlr = find(mdia, 'hdlr');
      if (!hdlr) continue;
      const handler = t4(hdlr.s + 8);
      if (handler === 'soun') { hasAudio = true; continue; }
      if (handler !== 'vide' || hdrDone) continue;
      const stbl = find(find(mdia, 'minf'), 'stbl');
      const stsd = find(stbl, 'stsd');
      if (!stsd) continue;
      const es = stsd.s + 16;
      if (es > stsd.e) continue;
      const type = t4(es - 4);
      const kids = { s: es + 78, e: stsd.e };
      const colr = find(kids, 'colr');
      const mastering = find(kids, 'mdcv') || find(kids, 'clli');
      const dovi = type === 'dvh1' || type === 'dvhe' || !!find(kids, 'dvcC') || !!find(kids, 'dvvC');
      const hvcC = find(kids, 'hvcC');
      const main10 = !!hvcC && hvcC.s + 1 < hvcC.e && (bytes[hvcC.s + 1] & 31) === 2;
      let nclx = 0;
      if (colr && colr.e - colr.s >= 8 && t4(colr.s) === 'nclx') {
        const tc = dv.getUint16(colr.s + 6);
        nclx = tc === 16 ? 1 : tc === 18 ? 2 : 3;
      }
      if (dovi) { hdr = 'Dolby Vision'; hdrMode = 'dv'; }
      else if (nclx === 1) { hdr = 'HDR10'; hdrMode = 'pq'; }
      else if (nclx === 2) { hdr = 'HLG'; hdrMode = 'hlg'; }
      else if (nclx === 3) { hdr = 'SDR'; hdrMode = 'sdr'; }
      else if (mastering) { hdr = 'HDR10'; hdrMode = 'pq'; }
      else if (main10) { hdr = 'unknown'; hdrMode = 'unknown'; }
      else { hdr = 'SDR'; hdrMode = 'sdr'; }
      hdrDone = true;
    }
    return { hasAudio, hdr, hdrMode };
  }

  function analyze(bytes) {
    const base = parse(bytes);
    const rd = reader(bytes);
    const { boxes, find } = rd;
    const moov = find({ s: 0, e: bytes.length }, 'moov');

    const atoms = [];
    for (const b of boxes(0, bytes.length)) atoms.push({ type: b.t, offset: b.o, size: b.size });

    const moovChildren = [];
    if (moov) for (const b of boxes(moov.s, moov.e)) moovChildren.push({ type: b.t, offset: b.o, size: b.size });

    const tags = moov ? extractTags(rd, bytes, moov) : [];
    let tracks = { hasAudio: false, hdr: 'SDR', hdrMode: 'sdr' };
    if (moov) { try { tracks = scanTracks(rd, bytes, moov); } catch (_) {} }

    const warnings = [];
    const frag = [];
    for (const a of atoms) if (FRAG_TYPES.includes(a.type) && !frag.includes(a.type)) frag.push(a.type);
    if (frag.length) warnings.push({ code: 'fragmented', types: frag });
    const mdats = atoms.filter((a) => a.type === 'mdat').length;
    if (mdats > 1) warnings.push({ code: 'multi-mdat', count: mdats });
    if (!tracks.hasAudio) warnings.push({ code: 'no-audio' });
    if (tracks.hdr !== 'SDR') warnings.push({ code: 'hdr', label: tracks.hdr });
    const w = base.w, h = base.h;
    const big = w != null && h != null && (w > 4096 || h > 4096);
    if (big) warnings.push({ code: 'res-high', w, h });
    // TikTok serves at most 1080p; anything larger is downscaled by TikTok or by TikTok-safe mode.
    if (w != null && h != null && Math.min(w, h) > 1080) warnings.push({ code: 'res-over-1080', w, h });
    // TikTok's content posting spec caps at 60 fps; above that its transcoder retimes the video.
    const fpsLimit = 60;
    if (base.fps > fpsLimit) warnings.push({ code: 'fps-high', fps: Math.round(base.fps * 100) / 100, limit: fpsLimit });
    if (bytes.length > LARGE_FILE) warnings.push({ code: 'size-large', size: bytes.length });

    return {
      ...base,
      hdr: tracks.hdr,
      hdrMode: tracks.hdrMode,
      hasAudio: tracks.hasAudio,
      atoms,
      moovChildren,
      tags,
      warnings,
    };
  }

  const fmt = {
    size: (n) => { const u = ['B','KB','MB','GB']; let i = 0, x = n; while (x >= 1024 && i < 3) { x /= 1024; i++; } return x.toFixed(i ? 1 : 0) + ' ' + u[i]; },
    res: (m) => (m && m.w != null && m.h != null ? m.w + '×' + m.h : '-'),
    fps: (m) => (m && m.fps ? String(Math.round(m.fps * 100) / 100) : '-'),
    bitrate: (m) => !m || !m.bitrate ? '-' : m.bitrate >= 1e6 ? (m.bitrate / 1e6).toFixed(1) + ' Mbps' : Math.round(m.bitrate / 1e3) + ' kbps',
    atom: (b) => (!b ? '-' : b.type + ' (' + fmt.size(b.size) + ')'),
    tag: (t) => {
      if (!t) return '-';
      if (t.kind === 'image') return t.key + ': ' + fmt.size(t.size || 0);
      return t.key + ': ' + (t.value || fmt.size(t.size || 0));
    }
  };
  // Container sniffing for files the MP4 reader cannot parse: Matroska/WebM
  // (EBML), AVI/RIFX, FLV, ASF/WMV, MPEG-TS and raw MPEG-PS. Returns a short
  // label or '' when the bytes are a plain ISO-BMFF file (handled elsewhere).
  function containerOf(bytes) {
    if (!bytes || bytes.length < 12) return '';
    const b = bytes;
    const t4 = (o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
    // EBML header: 1A 45 DF A3
    if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'MKV';
    // RIFF .... AVI
    if (t4(0) === 'RIFF' && t4(8) === 'AVI ') return 'AVI';
    // FLV: "FLV" magic then version 1. The flags byte carries audio/video bits,
    // so it is not part of the match (a video-only FLV has flags 0x04).
    if (b[0] === 0x46 && b[1] === 0x4c && b[2] === 0x56 && b[3] === 0x01) return 'FLV';
    // ASF/WMV GUID
    if (b[0] === 0x30 && b[1] === 0x26 && b[2] === 0xb2 && b[3] === 0x75 && b[4] === 0x8e && b[5] === 0x66 && b[6] === 0xcf && b[7] === 0x11) return 'WMV';
    // MPEG-TS sync byte every 188 bytes
    if (b[0] === 0x47 && b.length > 188 && b[188] === 0x47) return 'MPEG-TS';
    // MPEG program stream
    if (b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0xba) return 'MPEG';
    // 3GP/3G2 are ISO-BMFF: let the MP4 reader try them first.
    return '';
  }

  globalThis.MacengMeta = { parse, analyze, fmt, containerOf };
})();
