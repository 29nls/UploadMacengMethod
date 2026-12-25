if (typeof chrome === 'undefined' && typeof browser !== 'undefined') { try { globalThis.chrome = browser; } catch (e) {} }
(() => {
  'use strict';
  if (window.__macengCardLoaded) return;
  window.__macengCardLoaded = true;

  const STR = {
    en: { prompt: 'Drop video here', pick: 'Select Video', change: 'Change Video',
          ready: 'Ready', reading: 'Reading…', analyzing: 'Analyzing…', patching: 'Patching…', reencoding: 'Re-encoding…', preparing: 'Preparing…', uploading: 'Uploading…', processing: 'Processing…', downloading: 'Finishing…', done: 'Done', failed: 'Failed',
          res: 'Resolution', fps: 'FPS', size: 'Size', bitrate: 'Bitrate', codec: 'Codec',
          busy: 'Still processing a video…', fail: 'Patch failed, video not sent: ',
          analysis: 'Analysis', atoms: 'Atoms', metadata: 'Metadata', warnings: 'Warnings',
          none: 'None', more: '+{n} more', tagImage: 'image', moovChildren: 'moov boxes',
          wFragmented: 'Fragmented MP4', wMultiMdat: 'Multiple mdat', wNoAudio: 'No audio track',
          wHdr: 'HDR', wResHigh: 'Above 4K', wResOver1080: 'Above 1080p', wFpsHigh: 'High FPS', wFpsTip: 'TikTok caps at 60 fps', wSizeLarge: 'Large file',
          hdHint: 'Before posting: More options -> Allow high-quality uploads (Upload HD).',
          safeDelivery: '2K/4K is not guaranteed: TikTok may still serve 1080p or 720p depending on the viewer device.',
          hqFallback: 'HQ encode failed; using FastStart patch for the original file.' },
    id: { prompt: 'Letakkan video di sini', pick: 'Pilih Video', change: 'Ganti Video',
          ready: 'Siap', reading: 'Membaca…', analyzing: 'Analisis…', patching: 'Patch…', reencoding: 'Encode ulang…', preparing: 'Menyiapkan…', uploading: 'Mengunggah…', processing: 'Memproses…', downloading: 'Menyelesaikan…', done: 'Selesai', failed: 'Gagal',
          res: 'Resolusi', fps: 'FPS', size: 'Ukuran', bitrate: 'Bitrate', codec: 'Codec',
          busy: 'Masih memproses video…', fail: 'Patch gagal, video tidak dikirim: ',
          analysis: 'Analisis', atoms: 'Atom', metadata: 'Metadata', warnings: 'Peringatan',
          none: 'Tidak ada', more: '+{n} lainnya', tagImage: 'gambar', moovChildren: 'box moov',
          wFragmented: 'MP4 terfragmentasi', wMultiMdat: 'mdat lebih dari satu', wNoAudio: 'Tanpa trek audio',
          wHdr: 'HDR', wResHigh: 'Di atas 4K', wResOver1080: 'Di atas 1080p', wFpsHigh: 'FPS tinggi', wFpsTip: 'TikTok maks 60 fps', wSizeLarge: 'File besar',
          hdHint: 'Sebelum posting: More options -> Allow high-quality uploads (Upload HD).',
          safeDelivery: '2K/4K tidak dijamin: TikTok tetap bisa menyajikan 1080p atau 720p tergantung perangkat penonton.',
          hqFallback: 'Encode HQ gagal; memakai FastStart patch untuk file asli.' }
  };
  let lang = /^id/i.test(navigator.language || '') ? 'id' : 'en';
  let enabled = true, mode = 'auto', hdr = 'off', busy = false, toastTimer = null, nativeBtn = null, nativeLayer = null;
  const isSafe = (v) => v === 'safe' || v === 'safe2k' || v === 'safe4k';
  const normMode = (v) => (v === 'hq' ? 'hq' : isSafe(v) ? v : 'auto');
  let serverUrl = '', serverToken = '';
  const LEGACY_SERVER = /^https?:\/\/(127\.0\.0\.1|localhost):8787\/?$/i;
  const cleanServerUrl = (raw) => { const s = String(raw || '').trim(); return LEGACY_SERVER.test(s) ? '' : s; };
  const FALLBACK_FMT = {
    size: (n) => { const u = ['B','KB','MB','GB']; let i = 0, x = Number(n) || 0; while (x >= 1024 && i < 3) { x /= 1024; i++; } return x.toFixed(i ? 1 : 0) + ' ' + u[i]; },
    res: (m) => (m && m.w != null && m.h != null ? m.w + '×' + m.h : '-'),
    fps: (m) => (m && m.fps ? String(Math.round(m.fps * 100) / 100) : '-'),
    bitrate: (m) => !m || !m.bitrate ? '-' : m.bitrate >= 1e6 ? (m.bitrate / 1e6).toFixed(1) + ' Mbps' : Math.round(m.bitrate / 1e3) + ' kbps',
  };
  const metaFmt = () => (globalThis.MacengMeta && globalThis.MacengMeta.fmt) || FALLBACK_FMT;
  const configureServer = () => { try { if (globalThis.MacengServer) globalThis.MacengServer.configure({ url: serverUrl, token: serverToken }); } catch (_) {} };
  // Inputs we are handing a patched file to right now. A synthetic "change" whose
  // target is one of these must not reach TikTok before input.files is in place;
  // every other file input (and every other event) is left completely alone.
  const delivering = new WeakSet();
  const analysisData = new WeakMap();
  const S = (k) => (STR[lang] && STR[lang][k]) || STR.en[k] || k;

  /* ---------- shared settings (set from the extension popup) ---------- */
  const store = (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) || null;
  if (store) {
    try {
      store.get({ macengLang: null, macengPatcher: true, macengMode: 'auto', macengHdr: 'off', macengServerUrl: '', macengServerToken: '' }, (r) => {
        if (r && r.macengLang) lang = r.macengLang;
        enabled = !r || r.macengPatcher !== false;
        mode = normMode(r && r.macengMode);
        hdr = r && r.macengHdr ? String(r.macengHdr) : 'off';
        serverUrl = cleanServerUrl(r && r.macengServerUrl);
        serverToken = r && typeof r.macengServerToken === 'string' ? r.macengServerToken.trim() : '';
        configureServer();
        applyLang(); schedule();
      });
      chrome.storage.onChanged.addListener((ch, area) => {
        if (area !== 'local') return;
        if (ch.macengLang && ch.macengLang.newValue) { lang = ch.macengLang.newValue; applyLang(); }
        if (ch.macengPatcher) { enabled = ch.macengPatcher.newValue !== false; schedule(); }
        if (ch.macengMode) { mode = normMode(ch.macengMode.newValue); const c = document.querySelector('.maceng-card'); if (c) setHint(c); }
        if (ch.macengHdr) { hdr = ch.macengHdr.newValue ? String(ch.macengHdr.newValue) : 'off'; }
        if (ch.macengServerUrl) { serverUrl = cleanServerUrl(ch.macengServerUrl.newValue); configureServer(); }
        if (ch.macengServerToken) { serverToken = typeof ch.macengServerToken.newValue === 'string' ? ch.macengServerToken.newValue.trim() : ''; configureServer(); }
      });
    } catch (_) {}
  }

  const VIDEO_ACCEPT = 'video/*,.mp4,.m4v,.mov,.mkv,.avi,.flv,.wmv,.mpeg,.mpg';
  // Mobile pickers read a broad video/* list as "media" and some Android builds
  // jump straight to the camera when `capture` is present. Narrow to MP4/MOV and
  // drop capture there so the chooser lands on the gallery.
  const MOBILE_ACCEPT = '.mp4,.m4v,.mov,video/mp4,video/quicktime';
  // A touchscreen laptop is not a phone: narrowing its picker would drop MKV/AVI
  // from the file dialog. Phones/tablets are identified by a mobile user agent
  // (or userAgentData.mobile), plus iPadOS which reports Macintosh + touch.
  const isMobileDevice = () => {
    try {
      if (navigator.userAgentData && navigator.userAgentData.mobile === true) return true;
      const ua = navigator.userAgent || '';
      if (/Android|iPhone|iPod|Mobile/i.test(ua)) return true;
      if (/iPad/i.test(ua)) return true;
      return /Macintosh/i.test(ua) && navigator.maxTouchPoints > 1;
    } catch (_) { return false; }
  };
  const isVideoInput = (el) => el && el.tagName === 'INPUT' && el.type === 'file' && !el.disabled &&
    (!el.accept || /video|mp4|mov|mkv|avi|flv|wmv|mpeg|mpg/i.test(el.accept));
  // TikTok's own accept list may hide MKV/AVI/FLV from the OS picker; widen it
  // for the input we drive and restore the original once the dialog closes.
  function relaxAccept(input) {
    if (!input) return;
    const mobile = isMobileDevice();
    const hadAccept = input.hasAttribute('accept');
    const original = input.accept;
    const next = mobile ? MOBILE_ACCEPT : VIDEO_ACCEPT;
    const hadCapture = input.hasAttribute('capture');
    const originalCapture = hadCapture ? input.getAttribute('capture') : null;
    // Only mobile drops capture: it forces the camera on Android.
    const droppedCapture = mobile && hadCapture;
    if (hadAccept && !droppedCapture && original === next) return;
    input.accept = next;
    if (droppedCapture) input.removeAttribute('capture');
    const restore = () => {
      try {
        if (input.accept === next) {
          if (hadAccept) input.accept = original;
          else input.removeAttribute('accept');
        }
      } catch (_) {}
      try {
        if (droppedCapture && !input.hasAttribute('capture')) {
          input.setAttribute('capture', originalCapture === null ? '' : originalCapture);
        }
      } catch (_) {}
      input.removeEventListener('change', restore);
      input.removeEventListener('cancel', restore);
    };
    input.addEventListener('change', restore);
    input.addEventListener('cancel', restore);
  }
  // Include open shadow roots: some TikTok builds host the picker inside one.
  function allFileInputs(root = document, out = []) {
    let list = [];
    try { list = Array.from(root.querySelectorAll('input[type="file"]')); } catch (_) {}
    out.push(...list);
    let all = [];
    try { all = Array.from(root.querySelectorAll('*')); } catch (_) {}
    for (const el of all) if (el.shadowRoot) allFileInputs(el.shadowRoot, out);
    return out;
  }
  const findInput = () => allFileInputs().find(isVideoInput) || null;

  function toast(msg) {
    let el = document.querySelector('.maceng-toast');
    if (!el) { el = document.createElement('div'); el.className = 'maceng-toast'; (document.body || document.documentElement).appendChild(el); }
    el.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), 3500);
  }
  // Caption editor heuristics, most specific first. Returns the hit or null.
  // Anything contenteditable/textarea/role=textbox that sits in the page chrome
  // (header/nav/footer/search/comment box) is not a caption editor.
  const EDITOR_HINTS = '.public-DraftEditor-content, [data-contents="true"], [class*="caption-editor" i], ' +
    '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], textarea';
  const CAPTION_HINT = /caption|captiontextarea|judul|deskripsi|description|keterangan|keterangan video|\bpost\b|posting|title|ceritakan|tulis|write|add a|tambahkan/i;
  const NOT_EDITOR = 'header, nav, footer, [role="banner"], [role="navigation"], [role="contentinfo"], [role="search"], ' +
    '[type="search"], [class*="search" i], [id*="search" i], [aria-label*="search" i], [placeholder*="search" i], ' +
    '[class*="comment" i], [data-e2e*="comment" i], [data-e2e*="search" i]';
  const visible = (el) => {
    try { const s = getComputedStyle(el); return !(s && (s.display === 'none' || s.visibility === 'hidden')); }
    catch (_) { return false; }
  };
  const closestAny = (el, sel) => {
    let cur = el;
    for (let i = 0; i < 24 && cur && cur.nodeType === 1; i++, cur = cur.parentElement) {
      try { if (cur.matches(sel)) return cur; } catch (_) { return null; }
    }
    return null;
  };
  function hintText(el) {
    let s = '';
    try { s = [el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.getAttribute('name'), el.getAttribute('data-e2e'), el.className].join(' '); }
    catch (_) {}
    return String(s || '');
  }
  function editorCandidate() {
    let all;
    try { all = Array.from(document.querySelectorAll(EDITOR_HINTS)); } catch (_) { return null; }
    for (const el of all) {
      if (!visible(el)) continue;
      if (closestAny(el, NOT_EDITOR)) continue;
      // A textbox that is only a caption by its own label/attr still counts; an
      // unlabeled one inside a <form>/dialog counts; loose ones in page chrome do not.
      const scoped = closestAny(el, 'form, [role="dialog"], [aria-modal="true"]');
      const hint = CAPTION_HINT.test(hintText(el));
      if (hint || scoped) return { el, signal: hint ? 'caption-hint' : 'scoped-editor' };
    }
    return null;
  }
  let editorElsewhere = false;
  function isEditorPage() {
    const hit = editorCandidate();
    editorElsewhere = !hit && !!closestAny(document.activeElement, 'input, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"]');
    return !!hit;
  }
  function dashed(el) {
    try { const s = getComputedStyle(el); return ['Top','Right','Bottom','Left'].some(k => s['border' + k + 'Style'] === 'dashed'); }
    catch (_) { return false; }
  }
  function findZone(start) {
    let cur = start, fallback = null;
    for (let i = 0; i < 14 && cur && cur !== document.body; i++, cur = cur.parentElement) {
      if (dashed(cur)) return cur;
      const r = cur.getBoundingClientRect();
      if (r.width >= 240 && r.height >= 140 && r.height < 900 &&
          !cur.querySelector('header, nav, [role="tablist"]') && !fallback) fallback = cur;
    }
    return fallback;
  }

  /* ---------- card helpers (all null-safe: the card may not exist yet) ---------- */
  const q = (card, s) => card.querySelector(s);
  function applyLang() {
    const card = document.querySelector('.maceng-card');
    if (!card) return;
    card.querySelectorAll('[data-i]').forEach(n => { n.textContent = S(n.dataset.i); });
    q(card, '.maceng-state').textContent = S(card.dataset.state || 'ready');
    q(card, '.maceng-btn').textContent = S(card.dataset.btn || 'pick');
    setHint(card);
    if (analysisData.has(card)) renderAnalysis(card, analysisData.get(card));
  }
  // Quality reminder plus the delivery caveat for the 2K/4K profiles. Text only,
  // no mode logic: the hint is the same sentence TikTok's own settings use.
  function setHint(card) {
    const h = card && q(card, '.maceng-hint');
    if (!h) return;
    h.textContent = S('hdHint') + (mode === 'safe2k' || mode === 'safe4k' ? ' ' + S('safeDelivery') : '');
  }
  function setState(card, key) {
    if (!card) return;
    card.dataset.state = key;
    q(card, '.maceng-state').textContent = S(key);
  }
  function paint(card, n) {
    if (!card) return;
    q(card, '.maceng-pct').textContent = n + '%';
    q(card, '.maceng-track i').style.width = n + '%';
  }

  /* ---------- analysis panel (atoms / metadata tags / warnings) ---------- */
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function setAnalysisOpen(card, open) {
    if (!card) return;
    const btn = q(card, '.maceng-analysis-btn');
    const panel = q(card, '.maceng-analysis');
    if (btn) btn.setAttribute('aria-expanded', String(!!open));
    if (panel) { if (open) panel.removeAttribute('hidden'); else panel.setAttribute('hidden', ''); }
  }
  function warnText(w) {
    if (!w || !w.code) return '';
    if (w.code === 'fragmented') return S('wFragmented') + (w.types && w.types.length ? ' (' + w.types.join(', ') + ')' : '');
    if (w.code === 'multi-mdat') return S('wMultiMdat') + (w.count ? ' ×' + w.count : '');
    if (w.code === 'no-audio') return S('wNoAudio');
    if (w.code === 'hdr') return S('wHdr') + (w.label ? ': ' + w.label : '');
    if (w.code === 'res-high') return S('wResHigh') + (w.w != null && w.h != null ? ' (' + w.w + '×' + w.h + ')' : '');
    if (w.code === 'res-over-1080') return S('wResOver1080') + (w.w != null && w.h != null ? ' (' + w.w + '×' + w.h + ')' : '');
    if (w.code === 'fps-high') return S('wFpsHigh') + (w.fps ? ' (' + w.fps + ' fps)' : '') + ' · ' + S('wFpsTip');
    if (w.code === 'size-large') return S('wSizeLarge');
    return String(w.code);
  }
  function addAtomRows(container, rows, cap) {
    const list = Array.isArray(rows) ? rows : [];
    const F = metaFmt();
    const sizeText = (n) => (F && F.size ? F.size(n || 0) : String(n || 0));
    const limit = Math.min(list.length, cap);
    for (let i = 0; i < limit; i++) {
      const r = list[i] || {};
      const row = el('div', 'maceng-atom');
      row.appendChild(el('b', null, r.type || '?'));
      row.appendChild(el('span', null, sizeText(r.size)));
      container.appendChild(row);
    }
    if (list.length > cap) container.appendChild(el('span', 'maceng-an-empty', S('more').replace('{n}', list.length - cap)));
  }
  function renderAnalysis(card, meta) {
    if (!card) return;
    analysisData.set(card, meta || null);
    const atomsBox = q(card, '.maceng-an-atoms');
    const moovBox = q(card, '.maceng-an-moov');
    const tagsBox = q(card, '.maceng-an-tags');
    const warnBox = q(card, '.maceng-an-warnings');
    if (!atomsBox || !moovBox || !tagsBox || !warnBox) return;
    atomsBox.textContent = '';
    moovBox.textContent = '';
    tagsBox.textContent = '';
    warnBox.textContent = '';

    const atoms = meta && Array.isArray(meta.atoms) ? meta.atoms : [];
    if (!atoms.length) atomsBox.appendChild(el('span', 'maceng-an-empty', S('none')));
    else addAtomRows(atomsBox, atoms, 12);

    const moovKids = meta && Array.isArray(meta.moovChildren) ? meta.moovChildren : [];
    if (moovKids.length) {
      moovBox.appendChild(el('span', 'maceng-an-sub', S('moovChildren')));
      addAtomRows(moovBox, moovKids, 8);
    }

    const F = metaFmt();
    const sizeText = (n) => (F && F.size ? F.size(n || 0) : String(n || 0));
    const tags = meta && Array.isArray(meta.tags) ? meta.tags : [];
    if (!tags.length) tagsBox.appendChild(el('span', 'maceng-an-empty', S('none')));
    else {
      const cap = 20;
      const limit = Math.min(tags.length, cap);
      for (let i = 0; i < limit; i++) {
        const t = tags[i] || {};
        const row = el('div', 'maceng-tag');
        row.appendChild(el('b', null, t.key || '?'));
        let val;
        if (t.kind === 'image') val = S('tagImage') + ' · ' + sizeText(t.size);
        else if (t.value) val = t.value;
        else if (t.size != null) val = sizeText(t.size);
        else val = '-';
        row.appendChild(el('span', null, val));
        tagsBox.appendChild(row);
      }
      if (tags.length > cap) tagsBox.appendChild(el('span', 'maceng-an-empty', S('more').replace('{n}', tags.length - cap)));
    }

    const warns = meta && Array.isArray(meta.warnings) ? meta.warnings : [];
    if (!warns.length) warnBox.appendChild(el('span', 'maceng-an-empty', S('none')));
    else for (const w of warns) {
      const chip = el('span', 'maceng-warn' + (w && w.code === 'no-audio' ? ' info' : ''), warnText(w));
      if (w && w.code) chip.dataset.w = w.code;
      warnBox.appendChild(chip);
    }
  }

  // Stage-based progress: each percentage below is set by work that actually
  // finished (read/chunk boundaries, patch, verify, deliver), never a timer.
  const STAGE = { readEnd: 45, patchDone: 60, verifyDone: 85, reencodeStart: 50, reencodeEnd: 80, repatchDone: 90, delivered: 100 };
  // Peak memory is roughly input + output (a 3.9 GB file needs ~8 GB): a format ceiling, not a practical one.
  const MAX_BYTES = 0xFFFFFFFF;
  const MAX_SIZE_MSG = 'File > 4 GB tidak didukung. File too large (max 4 GB).';
  const EMPTY_MSG = 'File kosong. Empty file.';
  const REENCODE_MAX_MSG = 'Patch gagal; file > 512 MB tidak dapat di-encode ulang. Patch failed; file is too large to re-encode (max 512 MB).';
  const REENCODE_DIM_MSG = 'Patch gagal; resolusi > 4K tidak didukung untuk encode ulang. Patch failed; resolution above 4K is not supported for re-encode.';
  function setField(card, k, v) { if (card) q(card, '[data-f="' + k + '"]').textContent = v; }
  function markChips(card, meta, file) {
    if (!card) return;
    const name = String((file && file.name) || '').toLowerCase();
    const extOf = (e) => name.endsWith('.' + e);
    const containers = {
      mkv: ['mkv', 'webm'], avi: ['avi'], flv: ['flv'], wmv: ['wmv', 'asf'],
      mpeg: ['mpeg', 'mpg'], mp4: ['mp4', 'm4v'], mov: ['mov'],
    };
    card.querySelectorAll('.maceng-chips i').forEach(c => {
      const k = c.dataset.k;
      if (containers[k]) {
        const byName = containers[k].some(extOf);
        const byMeta = !!meta && meta.container === k.toUpperCase();
        c.classList.toggle('on', byName || byMeta);
        return;
      }
      c.classList.toggle('on', !!meta && k === meta.codecKey);
    });
  }
  function showInfo(card, file, meta) {
    if (!card) return;
    const F = metaFmt();
    q(card, '.maceng-file').textContent = file.name;
    setField(card, 'res', F.res(meta));
    setField(card, 'fps', F.fps(meta));
    setField(card, 'size', F.size(file.size));
    setField(card, 'bitrate', F.bitrate(meta));
    setField(card, 'codec', meta ? meta.codec : '-');
    renderAnalysis(card, meta);
    card.classList.add('has-file');
  }
  // Everything delivered is an ISO-BMFF MP4; a .mkv/.avi/.flv/.wmv/.mpg name
  // would make TikTok Studio's uploader reject the bytes it is handed.
  function mp4Name(name) {
    const s = String(name || '');
    return /\.(?:mkv|webm|avi|flv|wmv|asf|mpg|mpeg|m4v)$/i.test(s)
      ? s.replace(/\.[^.]+$/, '.mp4') : s;
  }

  // One buffer for the whole file: the page holds this single copy plus the
  // patcher's own output, regardless of how chunks arrive.
  async function readAll(file, card) {
    const CH = 8 * 1024 * 1024;
    const out = new Uint8Array(file.size);
    for (let o = 0; o < file.size; o += CH) {
      const end = Math.min(o + CH, file.size);
      out.set(new Uint8Array(await file.slice(o, end).arrayBuffer()), o);
      paint(card, Math.round(end / file.size * STAGE.readEnd));
    }
    paint(card, STAGE.readEnd);
    return out;
  }

  // Hand a file to TikTok's own input exactly once. input.files is set BEFORE any
  // flag is raised, so a synthetic event (ours or a re-entrant one) that fires
  // while a handler is running sees the patched file and is not gated; the gate
  // holds only during the two dispatch calls, and the finally block guarantees
  // it is released even if a page handler throws.
  function deliver(input, file) {
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    const had = delivering.has(input);
    delivering.add(input);
    try {
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } finally { picked.delete(input); if (!had) delivering.delete(input); }
  }

  // Metadata of the file handed to TikTok this session, so Options can offer a
  // post-upload check against the public rendition ladder. No video bytes leave
  // the page: the record is name/dimensions only, stored in chrome.storage.local.
  function rememberUpload(file, meta, mode, hdr) {
    try {
      const store = (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) || null;
      if (!store || typeof store.set !== 'function') return;
      store.set({
        macengLastUpload: {
          name: String((file && file.name) || '').slice(0, 200),
          w: meta && Number.isFinite(meta.w) ? meta.w : 0,
          h: meta && Number.isFinite(meta.h) ? meta.h : 0,
          fps: meta && Number.isFinite(meta.fps) ? meta.fps : 0,
          mode: normMode(mode),
          hdr: hdr || 'off',
          at: Date.now(),
        },
      });
    } catch (_) {}
  }
  // Opt-in Telegram upload notification. Only metadata is sent to the extension
  // service worker; video bytes never leave the browser. The worker skips the
  // send when the feature is off or token/chat id are missing.
  function notifyUpload(file, meta) {
    try {
      if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') return;
      chrome.runtime.sendMessage({
        type: 'MACENG_TELEGRAM_UPLOAD',
        payload: {
          name: String((file && file.name) || '').slice(0, 200),
          size: Number(file && file.size) || 0,
          width: meta && Number.isFinite(meta.w) ? meta.w : 0,
          height: meta && Number.isFinite(meta.h) ? meta.h : 0,
          fps: meta && Number.isFinite(meta.fps) ? meta.fps : 0,
          codec: meta && meta.codec ? String(meta.codec).slice(0, 40) : '',
        },
      }, () => { try { void chrome.runtime.lastError; } catch (_) {} });
    } catch (_) {}
  }

  /* ---------- upload button discovery ----------
     Ordered layers; the first one that yields an element wins. Every layer is
     individually safe (a miss returns null, never throws into the page):
       own   : our own overlay/card - never the page's button (regression guard)
       label : label[for=<input id>] of that input
       attrs : nearest real control (button/label/role=button/a/summary) around the input
       zone  : control or pointer-styled leaf inside the upload zone matching a text hint
       e2e   : [data-e2e*="upload"]-style attribute, only on a real control
     A wrapper whose class merely contains "upload" is never a control: clicking
     it does nothing, and on TikTok Studio that wrapper sits directly around the
     input, so it used to swallow the click. No input -> the handle is the input
     itself (or none); openPicker() then clicks the input directly. */
  const CLICKABLE = 'button, label, [role="button"], a[href], summary';
  const CONTROL = 'button, label, [role="button"], a[href], summary, input[type="file"]';
  function isControl(el) {
    try { return !!el && el.nodeType === 1 && el.matches(CONTROL); } catch (_) { return false; }
  }
  function pointerLike(el) {
    try { return getComputedStyle(el).cursor === 'pointer'; } catch (_) { return false; }
  }
  const BTN_TEXT = /pilih video|select video|choose video|unggah video|upload video|vídeo|vidéo|video hochladen|uw video|carica video|動画を選択|视频|上傳|上传|동영상|видео/i;
  const UPLOAD_ATTR = '[data-e2e*="upload" i], [data-testid*="upload" i], [aria-label*="upload" i], [aria-label*="unggah" i], [title*="upload" i], [title*="unggah" i]';
  // Our own overlay/card, and anything inside it, is never the page's button.
  function inOwn(el) {
    let cur = el;
    for (let i = 0; i < 24 && cur && cur.nodeType === 1 && cur !== document.body; i++, cur = cur.parentElement) {
      try { if (cur.matches('.maceng-overlay, .maceng-card')) return true; } catch (_) { return false; }
    }
    return false;
  }
  function clickableIn(el) {
    const found = closestAny(el, CLICKABLE);
    return found && found !== document.body && !inOwn(found) ? found : null;
  }
  // Deepest text/hint match inside the zone that also looks clickable. Covers
  // div/span buttons with a click handler but no button role.
  function textHit(root) {
    let best = null;
    let all;
    try { all = Array.from(root.querySelectorAll('*')); } catch (_) { return null; }
    for (const el of all) {
      if (inOwn(el) || !visible(el) || !pointerLike(el)) continue;
      const t = String(el.textContent || '').trim() + ' ' + hintText(el);
      if (!BTN_TEXT.test(t)) continue;
      if (!best || (best.contains && best.contains(el))) best = el;
    }
    return best;
  }
  function isButtonish(el) {
    try { if (el.matches('button, [role="button"]')) return true; } catch (_) { return false; }
    return false;
  }
  const hit = (layer, el, input) => ({ layer, el: el || null, input: input || null });
  const owningLabel = (input) => {
    let lab = null;
    try { lab = input.closest('label'); } catch (_) {}
    if (lab || !input.id) return lab;
    try { return document.querySelector('label[for="' + String(input.id).replace(/["\\]/g, '\\$&') + '"]'); } catch (_) { return null; }
  };
  function discoverButton() {
    const input = findInput();
    if (input) {
      // label: the input's own <label>, which usually carries the visible text.
      const lab = owningLabel(input);
      if (lab && visible(lab) && !inOwn(lab)) return hit('label', lab, input);
      // attrs: nearest clickable ancestor of the input.
      const anc = clickableIn(input.parentElement);
      if (anc && visible(anc)) return hit('attrs', anc, input);
    }
    // zone: text/label hints, searched only inside the upload zone, and only
    // among button-ish elements (so a wrapper's paragraph text is never a hit).
    const anchor = (input && (owningLabel(input) || input.parentElement)) || null;
    const zone = (anchor && (findZone(anchor) || anchor.parentElement)) || null;
    if (zone) {
      const cands = [];
      for (const el of [zone].concat(Array.from(zone.children || []))) {
        if (isButtonish(el) || el.tagName === 'LABEL' || el.tagName === 'A') cands.push(el);
        if (el && el.querySelectorAll) cands.push(...Array.from(el.querySelectorAll('button, [role="button"], label, a[role="button"]')));
      }
      for (const el of cands) {
        if (!el || inOwn(el) || !visible(el)) continue;
        const t = String(el.textContent || '').trim() + ' ' + hintText(el);
        if (BTN_TEXT.test(t)) return hit('zone', el, input);
      }
      const leaf = textHit(zone);
      if (leaf) return hit('zone', leaf, input);
    }
    // e2e: attribute hints only, and never taken as the sole signal - the
    // attribute must sit on a clickable element, not merely near the drop area.
    try {
      for (const el of Array.from(document.querySelectorAll(UPLOAD_ATTR))) {
        if (inOwn(el) || !isControl(el) || !visible(el)) continue;
        return hit('e2e', el, input);
      }
    } catch (_) {}
    if (input) return hit('input', null, input);
    return null;
  }

  // Fallback for files the FastStart patcher rejects (fragmented MP4, multiple
  // mdat, broken sample tables, failed verification): re-encode locally through
  // the bundled FFmpeg.wasm worker, then run the patcher again so the audio-tail
  // trick, metadata tag and verification all apply to the new container. Fails
  // closed (video not delivered) when the encoder is unavailable, the file is
  // over the wasm size cap, or either step errors.
  const ENCODE_UNAVAILABLE_MSG = 'Encoder lokal tidak tersedia. Local encoder unavailable.';
  const HDR_SOURCE_MSG = 'Video sumber sudah HDR; pilih HDR Off untuk mempertahankan file asli. Source video is already HDR; choose HDR Off to keep the original.';
  async function reencodeFallback(bytes, card, meta, originalErr, runMode, hdrMode) {
    const R = globalThis.MacengReencode;
    if (!R || !R.available()) throw originalErr || new Error(ENCODE_UNAVAILABLE_MSG);
    if (R.tooLarge(bytes)) throw new Error(REENCODE_MAX_MSG);
    if (meta && R.tooBigDims(meta.w, meta.h)) throw new Error(REENCODE_DIM_MSG);
    setState(card, 'reencoding');
    let painted = STAGE.reencodeStart;
    paint(card, painted);
    let sourceAmve = null;
    try {
      const P = globalThis.MacengMp4Patcher;
      if (P && typeof P.extractAmve === 'function') sourceAmve = P.extractAmve(bytes);
    } catch (_) {}
    const encoded = await R.run(bytes, {
      meta,
      mode: normMode(runMode),
      hdr: hdrMode && hdrMode !== 'off' ? hdrMode : 'off',
      onProgress: (p) => {
        const n = STAGE.reencodeStart + Math.round(p * (STAGE.reencodeEnd - STAGE.reencodeStart));
        if (n > painted) { painted = n; paint(card, n); }
      },
    });
    if (painted < STAGE.reencodeEnd) paint(card, STAGE.reencodeEnd);
    setState(card, 'patching');
    const res = globalThis.MacengMp4Patcher.processAndReport(encoded, sourceAmve ? { sourceAmve } : undefined);
    paint(card, STAGE.repatchDone);
    return res;
  }

  async function processFile(file, pickedInput) {
    if (busy) { toast(S('busy')); return; }
    busy = true;
    const card = document.querySelector('.maceng-card');
    if (card) {
      card.classList.add('busy', 'has-file');
      q(card, '.maceng-file').textContent = file.name;
      ['res','fps','bitrate','codec'].forEach(k => setField(card, k, '…'));
      setField(card, 'size', metaFmt().size(file.size));
      markChips(card, null);
      setAnalysisOpen(card, false);
      renderAnalysis(card, null);
    }
    paint(card, 0);
    setState(card, 'reading');

    let out = null, note = '', meta = null, warn = '', sentMeta = null;
    try {
      // Reject empty/oversized files before anything is read or allocated.
      if (!file.size) throw new Error(EMPTY_MSG);
      if (file.size > MAX_BYTES) throw new Error(MAX_SIZE_MSG);
      if (serverUrl) {
        const Svr = globalThis.MacengServer;
        if (!Svr || typeof Svr.run !== 'function') throw new Error('Server client tidak tersedia. Server client unavailable.');
        configureServer();
        const hdrOn = !!hdr && hdr !== 'off';
        setState(card, 'uploading');
        paint(card, STAGE.readEnd);
        let uploadPainted = STAGE.readEnd;
        const result = await Svr.run(file, {
          mode: normMode(mode),
          hdr: hdrOn ? hdr : 'off',
          name: file.name,
          onProgress: (p) => {
            // Upload is the first half of the server path; processing/download
            // share the rest, so cap this segment short of the finished mark.
            const pct = Math.max(0, Math.min(100, Number(p && p.pct) || 0));
            const n = STAGE.readEnd + Math.round((pct / 100) * 25);
            if (n > uploadPainted) { uploadPainted = n; paint(card, n); }
          },
        });
        paint(card, STAGE.verifyDone);
        if (!result || !result.bytes || !result.bytes.byteLength) throw new Error('Server tidak mengembalikan video. Server returned no video.');
        meta = result.meta || null;
        sentMeta = meta;
        if (meta) { showInfo(card, file, meta); markChips(card, meta, file); }
        setState(card, 'downloading');
        paint(card, STAGE.verifyDone);
        out = new File([result.bytes], mp4Name(file.name), { type: 'video/mp4', lastModified: Date.now() });
      } else {
        const bytes = await readAll(file, card);
        setState(card, 'analyzing');
        meta = null;
        // AVI/FLV/WMV/MPEG/TS are not ISO-BMFF, so the MP4 reader rejects them.
        // They are decoded and re-encoded to MP4 locally, then patched.
        const C = globalThis.MacengMeta && globalThis.MacengMeta.containerOf;
        const srcContainer = C ? C(bytes) : '';
        if (srcContainer) {
          const R = globalThis.MacengReencode;
          if (!R || typeof R.transcode !== 'function' || !R.available()) throw new Error(ENCODE_UNAVAILABLE_MSG);
          if (R.tooLarge(bytes)) throw new Error(REENCODE_MAX_MSG);
          setState(card, 'reencoding');
          const encoded = await R.transcode(bytes, {
            mode: normMode(mode),
            hdr: !hdr || hdr === 'off' ? 'off' : hdr,
            sourceExt: '.' + srcContainer.toLowerCase(),
            meta: null,
            onProgress: (p) => {
              paint(card, STAGE.reencodeStart + Math.round(p * (STAGE.reencodeEnd - STAGE.reencodeStart)));
            },
          });
          paint(card, STAGE.reencodeEnd);
          setState(card, 'patching');
          const patched = globalThis.MacengMp4Patcher.processAndReport(encoded);
          paint(card, STAGE.repatchDone);
          const outMeta = globalThis.MacengMeta && globalThis.MacengMeta.analyze
            ? globalThis.MacengMeta.analyze(patched.bytes) : null;
          if (outMeta) { outMeta.container = srcContainer; showInfo(card, file, outMeta); markChips(card, outMeta, file); }
          meta = outMeta;
          sentMeta = outMeta || meta;
          setState(card, 'preparing');
          out = new File([patched.bytes], mp4Name(file.name), { type: 'video/mp4', lastModified: Date.now() });
        } else {
        try {
          const M = globalThis.MacengMeta;
          meta = M && M.analyze ? M.analyze(bytes) : M.parse(bytes);
        } catch (_) {
          try { meta = globalThis.MacengMeta.parse(bytes); } catch (_) {}
        }
        showInfo(card, file, meta);
        markChips(card, meta, file);

        setState(card, 'patching');
        let res = null;
        const hdrOff = !hdr || hdr === 'off';
        if (!hdrOff && meta && meta.hdrMode && meta.hdrMode !== 'sdr') throw new Error(HDR_SOURCE_MSG);
        if (mode === 'hq' || isSafe(mode) || !hdrOff) {
          // HQ mode, TikTok-safe profiles and HDR conversion always re-encode first, then patch the new container.
          try {
            res = await reencodeFallback(bytes, card, meta, null, normMode(mode), hdrOff ? 'off' : hdr);
          } catch (hqErr) {
            // HDR and TikTok-safe profiles promise a specific output profile, so a
            // failed re-encode fails closed instead of delivering the original file.
            if (!hdrOff || isSafe(mode)) throw hqErr;
            setState(card, 'patching');
            try {
              res = globalThis.MacengMp4Patcher.processAndReport(bytes);
              paint(card, STAGE.patchDone);
              paint(card, STAGE.verifyDone);
              warn = S('hqFallback');
            } catch (_) {
              throw hqErr;
            }
          }
        } else {
          try {
            res = globalThis.MacengMp4Patcher.processAndReport(bytes);
            paint(card, STAGE.patchDone);   // processAndReport resolves only after verification passed
            paint(card, STAGE.verifyDone);
          } catch (patchErr) {
            res = await reencodeFallback(bytes, card, meta, patchErr, 'auto', 'off');
          }
        }

        setState(card, 'preparing');
        out = new File([res.bytes], mp4Name(file.name), { type: 'video/mp4', lastModified: Date.now() });
        // The delivered file may differ from the source (safe/HQ re-encode, fps cap):
        // remember the delivered dimensions for the Options quality check.
        try {
          const M = globalThis.MacengMeta;
          sentMeta = (M && M.analyze && res && res.bytes) ? (M.analyze(res.bytes) || meta) : meta;
        } catch (_) { sentMeta = meta; }
        }
      }
    } catch (err) {
      note = S('fail') + (err && err.message ? err.message : err);
    }

    // Patch berhasil -> kirim ke TikTok. Patch gagal -> JANGAN kirim apa pun (video asli tidak diteruskan).
    const target = (pickedInput && pickedInput.isConnected) ? pickedInput : (findInput() || pickedInput);
    if (!note) {
      try {
        if (target) { deliver(target, out); paint(card, STAGE.delivered); notifyUpload(file, meta); rememberUpload(file, sentMeta || meta, mode, hdr); }
        else toast('Input TikTok tidak ditemukan');
      } catch (err) { toast(String(err && err.message || err)); }
    } else {
      try { if (target) target.value = ''; } catch (_) {}   // kosongkan input agar bisa pilih file yang sama lagi
    }

    if (card) card.classList.toggle('failed', !!note);
    if (note) { paint(card, 0); }
    setState(card, note ? 'failed' : 'done');
    if (note) toast(S('failed') + ' - ' + note);
    else if (warn) toast(warn);
    busy = false;
    if (card) {
      card.classList.remove('busy');
      card.dataset.btn = 'change';
      q(card, '.maceng-btn').textContent = S('change');
    }
    // Errs toward keeping the card: the overlay is dropped only when a caption
    // editor is actually present (or the user is typing somewhere else), and the
    // MutationObserver re-decorates once the editor closes.
    setTimeout(() => {
      if (!card || !card.isConnected) return;
      const ed = isEditorPage();
      if ((ed && !editorElsewhere) || (editorElsewhere && !globalThis.__macengKeepCard)) removeOverlay();
    }, 800);
  }

  /* Intercept at the very top of the capture path (window), registered at document_start,
     so TikTok never sees the unpatched file - for both "input" and "change".
     Hub, not suppress: the page's own handlers MUST still run, because TikTok reads
     the file from the very <input> we are about to replace. The window listener only
     claims the event (capture on window, then stopPropagation), records it and queues
     the coherent dispatch: patch first, then deliver once, then re-dispatch one
     synthetic event that the page receives normally. It is a no-op outside video
     file inputs, so unrelated events never touch the page. */
  function claim(e) { try { e.stopPropagation(); } catch (_) {} }
  function onPick(e) {
    const t = e.target;
    if (!isVideoInput(t)) return;
    // Our own hand-off passes through untouched: the page must receive it (it
    // reads the file from this very input). Claiming here would drop the event.
    if (delivering.has(t)) return;
    if (!enabled || !t.files || !t.files.length) return;       // cleared input (e.g. after a failed patch): let TikTok handle it
    claim(e);
    if (e.type !== 'change') return;                            // one run per pick: "input" only marks the selection
    picked.add(t);                                              // arm only after the event left the page's handlers
    setTimeout(() => {
      if (!picked.delete(t)) return;                             // busy: the second pick was refused, drop it here
      const f = t.files && t.files[0];
      if (f) processFile(f, t); else release(t);
    }, 0);
  }
  const picked = new WeakSet();
  // Return the input after a failed patch without a change event; the card's
  // change button then clears .value so the same file can be picked again.
  function release(input) {
    try { input.files = new DataTransfer().files; } catch (_) {
      try { input.value = ''; } catch (_) {}
    }
  }
  window.addEventListener('change', onPick, true);
  window.addEventListener('input', onPick, true);

  function removeOverlay() {
    document.querySelectorAll('.maceng-overlay').forEach(n => n.remove());
    document.querySelectorAll('.maceng-zone').forEach(n => n.classList.remove('maceng-zone'));
  }

  function openPicker() {
    // The file input is the one element whose click() is guaranteed to open the
    // OS picker under a real user gesture. TikTok's own button may hang its
    // picker off pointerdown/mousedown or internal state that a programmatic
    // click() never triggers, so the input goes first and the native control
    // stays as the fallback when the page exposes no input yet.
    const found = discoverButton();
    const i = (found && found.input) || findInput();
    if (i && i.isConnected) { try { relaxAccept(i); i.click(); return; } catch (_) {} }
    if (nativeBtn && nativeBtn.isConnected) { nativeBtn.click(); return; }
    if (found && found.el && found.el.isConnected) found.el.click();
  }

  function decorate() {
    if (!enabled || isEditorPage()) { removeOverlay(); return; }
    if (document.querySelector('.maceng-overlay')) return;
    const found = discoverButton();
    const input = (found && found.input) || findInput();
    if (!found && !input) return;
    const btn = found && found.el ? found.el : null;
    const start = (btn && btn.parentElement) || (input && input.parentElement);
    if (!start) return;
    nativeBtn = btn;
    nativeLayer = found ? found.layer : null;
    const zone = findZone(start) || start;
    if (getComputedStyle(zone).position === 'static') zone.style.position = 'relative';
    zone.classList.add('maceng-zone');

    const ov = document.createElement('div');
    ov.className = 'maceng-overlay';
    ov.innerHTML = `
      <div class="maceng-card" data-state="ready" data-btn="pick">
        <div class="maceng-head"><b>MACENG</b><span class="maceng-state"></span></div>
        <div class="maceng-chips">
          <i data-k="avc">H.264/AVC</i><i data-k="hevc">H.265/HEVC</i><i data-k="mp4">MP4</i><i data-k="mov">MOV</i><i data-k="mkv">MKV</i><i data-k="avi">AVI</i><i data-k="flv">FLV</i><i data-k="wmv">WMV</i><i data-k="mpeg">MPEG</i>
        </div>
        <div class="maceng-prompt" data-i="prompt"></div>
        <button type="button" class="maceng-btn"></button>
        <div class="maceng-file"></div>
        <div class="maceng-grid">
          <div><span data-i="res"></span><b data-f="res">-</b></div>
          <div><span data-i="fps"></span><b data-f="fps">-</b></div>
          <div><span data-i="size"></span><b data-f="size">-</b></div>
          <div><span data-i="bitrate"></span><b data-f="bitrate">-</b></div>
          <div class="wide"><span data-i="codec"></span><b data-f="codec">-</b></div>
        </div>
        <button type="button" class="maceng-analysis-btn" aria-expanded="false" data-i="analysis"></button>
        <div class="maceng-analysis" hidden>
          <div class="maceng-an-sec">
            <span class="maceng-an-h" data-i="atoms"></span>
            <div class="maceng-an-atoms"></div>
            <div class="maceng-an-moov"></div>
          </div>
          <div class="maceng-an-sec">
            <span class="maceng-an-h" data-i="metadata"></span>
            <div class="maceng-an-tags"></div>
          </div>
          <div class="maceng-an-sec">
            <span class="maceng-an-h" data-i="warnings"></span>
            <div class="maceng-an-warnings"></div>
          </div>
        </div>
        <div class="maceng-prog"><div class="maceng-track"><i></i></div><span class="maceng-pct">0%</span></div>
        <div class="maceng-hint"></div>
      </div>`;
    const cardEl = ov.querySelector('.maceng-card');
    const abtn = ov.querySelector('.maceng-analysis-btn');
    if (abtn && cardEl) abtn.addEventListener('click', (e) => {
      if (e && e.preventDefault) e.preventDefault();
      if (e && e.stopPropagation) e.stopPropagation();
      setAnalysisOpen(cardEl, abtn.getAttribute('aria-expanded') !== 'true');
    });
    // our click must not also reach TikTok's own zone handlers (would open/handle twice)
    ov.addEventListener('click', (e) => {
      const t = e.target;
      const inAnalysis = t && t.closest && (t.closest('.maceng-analysis-btn') || t.closest('.maceng-analysis'));
      e.stopPropagation();
      e.preventDefault();
      if (!inAnalysis && !busy) openPicker();
    });
    ov.addEventListener('dragenter', () => zone.classList.add('maceng-drag'));
    ov.addEventListener('dragover', (e) => e.preventDefault());
    ov.addEventListener('dragleave', (e) => { if (!ov.contains(e.relatedTarget)) zone.classList.remove('maceng-drag'); });
    ov.addEventListener('drop', (e) => {
      e.preventDefault(); e.stopPropagation();
      zone.classList.remove('maceng-drag');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) processFile(f, findInput());
    });
    zone.appendChild(ov);
    applyLang();
  }

  let timer = null;
  function schedule() { clearTimeout(timer); timer = setTimeout(() => { try { decorate(); } catch (_) {} }, 200); }
  new MutationObserver(schedule).observe(document, { childList: true, subtree: true });
  schedule();
})();
