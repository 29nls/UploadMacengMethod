(() => {
  const form = document.getElementById('procForm');
  const fileInput = document.getElementById('procFile');
  const modeInput = document.getElementById('procMode');
  const normMode = (v) => (v === 'hq' ? 'hq' : v === 'safe' || v === 'safe2k' || v === 'safe4k' ? v : 'auto');
  const hdrInput = document.getElementById('procHdr');
  const serverInput = document.getElementById('procServer');
  const tokenInput = document.getElementById('procToken');
  const submitButton = document.getElementById('procSubmit');
  const cancelButton = document.getElementById('procCancel');
  const checkButton = document.getElementById('procCheck');
  const statusEl = document.getElementById('procStatus');
  const progressEl = document.getElementById('procProgress');
  const resultEl = document.getElementById('procResult');
  const videoEl = document.getElementById('procVideo');
  const downloadEl = document.getElementById('procDownload');
  const metaEl = document.getElementById('procMeta');
  const specButton = document.getElementById('procSpec');
  const specResult = document.getElementById('procSpecResult');

  if (!form) return;

  const DEFAULTS = {
    server: 'https://api.upload.maceng.my.id',
    mode: 'auto',
    hdr: 'off',
  };
  const STORAGE_KEYS = {
    server: 'macengServerUrl',
    token: 'macengServerToken',
    mode: 'macengProcMode',
    hdr: 'macengProcHdr',
  };
  let resultUrl = '';
  let busy = false;
  let specBusy = false;
  let abortController = null;

  function storageGet(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value === null ? fallback : value;
    } catch (_) {
      return fallback;
    }
  }

  function storageSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (_) {}
  }

  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = 'proc-status' + (kind ? ` ${kind}` : '');
  }

  function saveSettings() {
    storageSet(STORAGE_KEYS.server, serverInput.value.trim());
    storageSet(STORAGE_KEYS.token, tokenInput.value);
    storageSet(STORAGE_KEYS.mode, modeInput.value);
    storageSet(STORAGE_KEYS.hdr, hdrInput.value);
  }

  // ---- TUS 1.0 resumable upload -------------------------------------------
  // Chunks go up 8 MB at a time so a dropped connection resumes from the last
  // confirmed Upload-Offset instead of restarting the whole file.
  const TUS_CHUNK = 8 * 1024 * 1024;
  const STAGES = { prepare: 'Menyiapkan', uploading: 'Mengunggah', processing: 'Server memproses video', downloading: 'Menerima hasil' };

  function fmtEta(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '';
    if (sec < 60) return `${Math.max(1, Math.round(sec))} detik`;
    const m = Math.floor(sec / 60);
    return `${m} menit ${Math.round(sec % 60)} detik`;
  }

  function stageText(stage, pct, eta) {
    const label = STAGES[stage] || stage;
    const p = Number.isFinite(pct) ? ` ${Math.round(pct)}%` : '';
    const e = eta ? ` · sisa ${fmtEta(eta)}` : '';
    return `${label}${p}${e}...`;
  }

  function b64(s) {
    return btoa(unescape(encodeURIComponent(String(s))));
  }

  async function tusUpload({ base, file, mode, hdr, token, signal, onStage }) {
    const headers = {
      'Tus-Resumable': '1.0.0',
      'Upload-Length': String(file.size),
      'Upload-Metadata': `name ${b64(file.name || 'video.mp4')},mode ${b64(mode)},hdr ${b64(hdr)}`,
      'Content-Type': 'application/octet-stream',
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    // An older server has no TUS route and no TUS headers in its CORS preflight;
    // that shows up either as 404/405 or as a failed fetch (preflight blocked),
    // so both mean "use the single-request endpoint".
    let created;
    try {
      created = await fetch(`${base}/api/tus`, { method: 'POST', headers, signal });
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      return legacyProcess({ base, file, mode, hdr, token, signal, onStage });
    }
    if (created.status === 404 || created.status === 405) {
      return legacyProcess({ base, file, mode, hdr, token, signal, onStage });
    }
    if (!created.ok) {
      let msg = `HTTP ${created.status}`;
      try { const j = await created.json(); if (j && j.error) msg = j.error; } catch (_) {}
      throw new Error(msg);
    }
    const loc = created.headers.get('Location') || '';
    const id = loc.replace(/^.*\/api\/tus\//, '');
    if (!id) throw new Error('Server tidak mengembalikan Location upload.');

    let offset = Number(created.headers.get('Upload-Offset') || 0);
    const startedAt = Date.now();
    let lastBeat = 0;

    const HEADERS = token ? { Authorization: `Bearer ${token}` } : {};
    const MAX_RETRY = 5;
    let failures = 0;

    while (offset < file.size) {
      const end = Math.min(offset + TUS_CHUNK, file.size);
      const chunk = file.slice(offset, end);
      let res;
      try {
        res = await fetch(`${base}/api/tus/${id}`, {
          method: 'PATCH',
          headers: {
            ...HEADERS,
            'Tus-Resumable': '1.0.0',
            'Upload-Offset': String(offset),
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(end - offset),
          },
          body: chunk,
          signal,
        });
      } catch (err) {
        // Network drop / abort: AbortError must propagate, anything else is a
        // transient failure worth resuming from the server's committed offset.
        if (err && err.name === 'AbortError') throw err;
        res = null;
      }

      // 423 = the previous (dropped) PATCH still holds the session busy on the
      // server; retryable like 409 and 5xx so resume survives a network drop.
      if (!res || res.status === 409 || res.status === 423 || res.status >= 500) {
        failures += 1;
        if (failures > MAX_RETRY) {
          let msg = res ? `HTTP ${res.status}` : 'Koneksi terputus. Connection lost.';
          if (res) { try { const j = await res.json(); if (j && j.error) msg = j.error; } catch (_) {} }
          throw new Error(msg);
        }
        // Ask the server where it actually is, then continue from there.
        try {
          const head = await fetch(`${base}/api/tus/${id}`, { method: 'HEAD', headers: { ...HEADERS, 'Tus-Resumable': '1.0.0' }, signal });
          if (head.ok) {
            const at = Number(head.headers.get('Upload-Offset'));
            if (Number.isFinite(at)) offset = at;
          }
        } catch (_) {}
        await new Promise((r) => setTimeout(r, 800 * failures));
        continue;
      }
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try { const j = await res.json(); if (j && j.error) msg = j.error; } catch (_) {}
        throw new Error(msg);
      }
      failures = 0;
      offset = Number(res.headers.get('Upload-Offset') || end);
      const elapsed = (Date.now() - startedAt) / 1000;
      const rate = offset / Math.max(0.001, elapsed);
      const eta = rate > 0 ? (file.size - offset) / rate : NaN;
      onStage('uploading', (offset / file.size) * 100, eta);
      // Keep the server worker from going idle on a long upload.
      if (Date.now() - lastBeat > 15000) {
        lastBeat = Date.now();
        fetch(`${base}/api/tus/${id}`, { method: 'HEAD', headers: { ...HEADERS, 'Tus-Resumable': '1.0.0' }, signal }).catch(() => {});
      }
    }

    onStage('processing', undefined, NaN);
    const res = await fetch(`${base}/api/tus/${id}/finish`, {
      method: 'POST',
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/octet-stream' },
      signal,
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const j = await res.json(); if (j && j.error) msg = j.error; } catch (_) {}
      throw new Error(msg);
    }
    onStage('downloading', undefined, NaN);
    const blob = await res.blob();
    return {
      blob,
      meta: res.headers.get('X-Maceng-Meta'),
      engine: res.headers.get('X-Maceng-Engine'),
      mode: res.headers.get('X-Maceng-Mode'),
      hdr: res.headers.get('X-Maceng-Hdr'),
    };
  }

  // Single-request fallback for servers that predate the TUS endpoints.
  async function legacyProcess({ base, file, mode, hdr, token, signal, onStage }) {
    const url = new URL(`${base}/api/process`);
    url.searchParams.set('mode', normMode(mode));
    url.searchParams.set('hdr', String(hdr || 'off'));
    url.searchParams.set('name', file.name || 'video.mp4');
    onStage('uploading', 0, NaN);
    const res = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        'Content-Type': 'application/octet-stream',
      },
      body: file,
      signal,
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const j = await res.json(); if (j && j.error) msg = j.error; } catch (_) {}
      throw new Error(msg);
    }
    onStage('downloading', undefined, NaN);
    const blob = await res.blob();
    return {
      blob,
      meta: res.headers.get('X-Maceng-Meta'),
      engine: res.headers.get('X-Maceng-Engine'),
      mode: res.headers.get('X-Maceng-Mode'),
      hdr: res.headers.get('X-Maceng-Hdr'),
    };
  }

  function serverBase() {
    let raw = (serverInput.value || DEFAULTS.server).trim();
    if (!raw) raw = DEFAULTS.server;
    if (!/^https?:\/\//i.test(raw)) raw = `http://${raw}`;
    let url;
    try {
      url = new URL(raw);
    } catch (_) {
      throw new Error('URL server tidak valid.');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('URL server harus http atau https.');
    }
    return url.origin;
  }

  function token() {
    return tokenInput.value.trim();
  }

  function setBusy(value) {
    busy = value;
    submitButton.disabled = value;
    checkButton.disabled = value;
    if (specButton) specButton.disabled = value;
    submitButton.textContent = value ? 'Memproses...' : 'Proses video';
    form.setAttribute('aria-busy', value ? 'true' : 'false');
    if (cancelButton) cancelButton.hidden = !value;
  }

  function decodeMeta(value) {
    if (!value) return null;
    try {
      const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
      const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (_) {
      return null;
    }
  }

  function renderMeta(meta, headers) {
    const parts = [];
    const engine = headers.get('x-maceng-engine');
    const hdr = headers.get('x-maceng-hdr');
    const mode = headers.get('x-maceng-mode');
    const version = headers.get('x-maceng-version');
    if (engine) parts.push(`engine ${engine}`);
    if (hdr) parts.push(`HDR ${hdr}`);
    if (mode) parts.push(`mode ${mode}`);
    if (version) parts.push(`v${version}`);
    if (meta && typeof meta === 'object') {
      for (const key of ['width', 'height', 'fps', 'duration', 'rotation', 'hasAudio']) {
        if (meta[key] !== undefined && meta[key] !== null) parts.push(`${key} ${meta[key]}`);
      }
      if (meta.meta && typeof meta.meta === 'object') {
        for (const key of ['width', 'height', 'fps', 'duration', 'rotation']) {
          if (meta.meta[key] !== undefined && meta.meta[key] !== null) parts.push(`${key} ${meta.meta[key]}`);
        }
      }
    }
    metaEl.textContent = parts.join(' · ');
  }

  async function checkServer(silent) {
    let base;
    try {
      base = serverBase();
    } catch (err) {
      if (!silent) setStatus(err.message, 'error');
      return null;
    }
    saveSettings();
    if (!silent) setStatus('Mengecek server...');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const headers = {};
      if (token()) headers.Authorization = `Bearer ${token()}`;
      const res = await fetch(`${base}/health`, { headers, signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data || !data.ok) throw new Error('Respons server tidak valid.');
      const max = data.limits && data.limits.maxUploadMB ? `, maks ${data.limits.maxUploadMB} MB` : '';
      const auth = data.authRequired ? ', token diperlukan' : '';
      const features = data.features && typeof data.features === 'object'
        ? Object.entries(data.features).filter(([, value]) => value === true).map(([key]) => key)
        : [];
      const formats = Array.isArray(data.formats) && data.formats.length ? data.formats.join('/') : '';
      const support = [
        features.length ? `fitur ${features.join(', ')}` : '',
        formats ? `format ${formats}` : '',
      ].filter(Boolean).join('; ');
      setStatus(`Server ${data.name || 'lokal'} v${data.version || '?'} siap di ${base}${support ? ` (${support})` : ''}${max}${auth}.`, 'ok');
      return data;
    } catch (_) {
      if (!silent || !busy) {
        setStatus(`Server tidak terhubung di ${base}. Pastikan server berjalan, URL benar, dan token cocok.`, 'error');
      }
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function errorFromBlob(blob, status) {
    return blob.text().then((text) => {
      try {
        const data = JSON.parse(text);
        if (data && data.error) return String(data.error);
      } catch (_) {}
      return `HTTP ${status}`;
    }).catch(() => `HTTP ${status}`);
  }

  function boolLabel(value) {
    if (value === true) return 'Ya';
    if (value === false) return 'Tidak';
    return 'Tidak diketahui';
  }

  function hdrLabel(value) {
    if (value === true) return 'Didukung';
    if (value === false) return 'Tidak';
    return 'Tidak diketahui';
  }

  function canPlayLabel(value) {
    if (value === 'probably') return 'Ya (probably)';
    if (value === 'maybe') return 'Mungkin';
    if (value === false) return 'Tidak';
    return 'Tidak diketahui';
  }

  function matchFeature(query) {
    try {
      if (typeof window.matchMedia !== 'function') return null;
      const mql = window.matchMedia(query);
      if (!mql) return null;
      if (mql.media === 'not all') return null;
      return !!mql.matches;
    } catch (_) {
      return null;
    }
  }

  function combineTri(...values) {
    if (values.some((v) => v === true)) return true;
    if (values.every((v) => v === null)) return null;
    return false;
  }

  function gpuSummary() {
    const canvas = document.createElement('canvas');
    let gl = null;
    try { gl = canvas.getContext('webgl2'); } catch (_) {}
    const webgl2 = !!gl;
    if (!gl) { try { gl = canvas.getContext('webgl'); } catch (_) {} }
    if (!gl) return { webgl2: false, renderer: 'tidak tersedia', maxTexture: null, webgpu: false };
    let renderer = '';
    let maxTexture = null;
    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
      maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    } catch (_) {}
    return {
      webgl2,
      renderer: renderer || 'tidak terbaca',
      maxTexture: maxTexture || null,
      webgpu: typeof navigator.gpu !== 'undefined',
    };
  }

  function mediaCapabilitiesSummary() {
    try {
      const mc = navigator.mediaCapabilities;
      if (!mc) return { available: false, decoding: false, encoding: false };
      return {
        available: true,
        decoding: typeof mc.decodingInfo === 'function',
        encoding: typeof mc.encodingInfo === 'function',
      };
    } catch (_) {
      return { available: false, decoding: false, encoding: false };
    }
  }

  function canPlayType(contentType) {
    try {
      const video = document.createElement('video');
      if (typeof video.canPlayType !== 'function') return null;
      const value = video.canPlayType(contentType);
      return value === '' ? false : value;
    } catch (_) {
      return null;
    }
  }

  function probeCanPlay(contentTypes) {
    let checked = false;
    for (const contentType of contentTypes) {
      const value = canPlayType(contentType);
      if (value !== null) checked = true;
      if (value) return { contentType, value };
    }
    return checked ? { contentType: null, value: false } : null;
  }

  async function probeDecoder(codecs, options) {
    if (typeof VideoDecoder !== 'function' || typeof VideoDecoder.isConfigSupported !== 'function') return false;
    const opts = options || {};
    for (const codec of codecs) {
      for (const hardwareAcceleration of opts.hardware || ['prefer-hardware', 'no-preference']) {
        try {
          const res = await VideoDecoder.isConfigSupported({
            codec,
            codedWidth: opts.width || 1920,
            codedHeight: opts.height || 1080,
            hardwareAcceleration,
          });
          if (res && res.supported) return true;
        } catch (_) {}
      }
    }
    return false;
  }

  async function probeEncoder(codecs, options) {
    if (typeof VideoEncoder !== 'function' || typeof VideoEncoder.isConfigSupported !== 'function') return false;
    const opts = options || {};
    for (const codec of codecs) {
      for (const latencyMode of opts.latencyModes || ['quality', 'realtime']) {
        const cfg = {
          codec,
          width: opts.width || 1920,
          height: opts.height || 1080,
          bitrate: opts.bitrate || 8000000,
          framerate: opts.framerate || 30,
          latencyMode,
          hardwareAcceleration: opts.hardwareAcceleration || 'prefer-hardware',
        };
        if (opts.avc) cfg.avc = { format: 'avc' };
        try {
          const res = await VideoEncoder.isConfigSupported(cfg);
          if (res && res.supported) return true;
        } catch (_) {}
      }
    }
    return false;
  }

  async function probeEncodingInfo(contentTypes) {
    if (!navigator.mediaCapabilities || typeof navigator.mediaCapabilities.encodingInfo !== 'function') return null;
    for (const contentType of contentTypes) {
      try {
        const info = await navigator.mediaCapabilities.encodingInfo({
          type: 'record',
          video: { contentType, width: 1920, height: 1080, bitrate: 8000000, framerate: 30 },
        });
        if (info && info.supported) return { contentType, ...info };
      } catch (_) {}
    }
    return null;
  }

  async function probeDecodingInfo(contentTypes, extras) {
    if (!navigator.mediaCapabilities || typeof navigator.mediaCapabilities.decodingInfo !== 'function') return null;
    const base = { width: 1920, height: 1080, bitrate: 8000000, framerate: 30, ...(extras || {}) };
    for (const contentType of contentTypes) {
      try {
        const info = await navigator.mediaCapabilities.decodingInfo({
          type: 'file',
          video: { contentType, ...base },
        });
        if (info && info.supported) return { contentType, ...info };
      } catch (_) {}
    }
    return null;
  }

  async function probeDolbyVision(contentTypes) {
    const codecs = ['dvh1.08.04', 'dvhe.08.04', 'dvh1.08.01', 'dvhe.08.01', 'dvh1.08.07', 'dvhe.08.07'];
    let codec = null;
    if (typeof VideoDecoder === 'function' && typeof VideoDecoder.isConfigSupported === 'function') {
      for (const candidate of codecs) {
        for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
          try {
            const res = await VideoDecoder.isConfigSupported({
              codec: candidate,
              codedWidth: 1920,
              codedHeight: 1080,
              hardwareAcceleration,
            });
            if (res && res.supported) {
              codec = candidate;
              break;
            }
          } catch (_) {}
        }
        if (codec) break;
      }
    }
    const canPlay = probeCanPlay(contentTypes);
    if (!codec && canPlay && canPlay.value && canPlay.contentType) {
      const match = /codecs="([^"]+)"/.exec(canPlay.contentType);
      if (match) codec = match[1];
    }
    return { codec, canPlay };
  }

  function probeFrameColorSpace(transfers) {
    if (typeof VideoFrame !== 'function') return false;
    const width = 16;
    const height = 16;
    const data = new Uint8Array(width * height * 3);
    for (const transfer of transfers) {
      let frame = null;
      try {
        frame = new VideoFrame(data, {
          format: 'I420P10',
          codedWidth: width,
          codedHeight: height,
          timestamp: 0,
          duration: 33333,
          colorSpace: { primaries: 'bt2020', transfer, matrix: 'bt2020-ncl', fullRange: false },
        });
        return true;
      } catch (_) {
      } finally {
        try { if (frame) frame.close(); } catch (_) {}
      }
    }
    return false;
  }

  function devicePlatform(ua) {
    try {
      if (navigator.userAgentData && navigator.userAgentData.platform) return navigator.userAgentData.platform;
    } catch (_) {}
    if (/Android/i.test(ua)) return 'Android';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
    if (/Windows/i.test(ua)) return 'Windows';
    if (/Mac OS X|Macintosh/i.test(ua)) return 'macOS';
    if (/CrOS/i.test(ua)) return 'ChromeOS';
    if (/Linux/i.test(ua)) return 'Linux';
    return navigator.platform || 'tidak diketahui';
  }

  async function platformDetails() {
    try {
      if (!navigator.userAgentData || typeof navigator.userAgentData.getHighEntropyValues !== 'function') return '';
      const data = await navigator.userAgentData.getHighEntropyValues(['platformVersion', 'model', 'architecture', 'bitness']);
      const parts = [];
      if (data.model) parts.push(data.model);
      if (data.platformVersion) parts.push(`platform ${data.platformVersion}`);
      if (data.architecture) parts.push(`${data.architecture}${data.bitness ? ` ${data.bitness}-bit` : ''}`);
      return parts.join(' · ');
    } catch (_) {
      return '';
    }
  }

  function makeNode(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderSpec(result) {
    if (!specResult) return;
    specResult.replaceChildren();
    specResult.hidden = false;
    specResult.appendChild(makeNode('h3', '', 'Spesifikasi perangkat'));

    const dl = document.createElement('dl');
    const addRow = (label, value) => {
      dl.appendChild(makeNode('dt', '', label));
      dl.appendChild(makeNode('dd', '', value));
    };
    const platform = result.platformDetail ? `${result.platform} · ${result.platformDetail}` : result.platform;
    addRow('Perangkat', `${platform} · ${result.mobile ? 'mobile' : 'desktop'}`);
    addRow('User agent', result.ua);
    addRow('Layar', result.screenText);
    addRow('Memori / CPU', `${result.memory} · ${result.cores}`);
    const gpuParts = [
      result.gpu.webgl2 ? 'WebGL2' : 'tanpa WebGL2',
      result.gpu.webgpu ? 'WebGPU' : 'tanpa WebGPU',
      result.gpu.maxTexture ? `tekstur maks ${result.gpu.maxTexture}px` : null,
      result.gpu.renderer,
    ].filter(Boolean);
    addRow('GPU', gpuParts.join(' · '));
    const mc = result.mediaCapabilities;
    addRow('MediaCapabilities', mc.available ? `decoding ${boolLabel(mc.decoding)} · encoding ${boolLabel(mc.encoding)}` : 'tidak tersedia');
    addRow('WebCodecs', `encoder ${boolLabel(result.hasEncoder)} · decoder ${boolLabel(result.hasDecoder)}`);
    const encParts = [
      `hardware ${boolLabel(result.hevcEncodeHw)}`,
      `any ${boolLabel(result.hevcEncodeAny)}`,
      `software ${boolLabel(result.hevcEncodeSw)}`,
    ];
    if (result.hevcEncodeInfo) {
      encParts.push(`smooth ${boolLabel(result.hevcEncodeInfo.smooth)}`);
      encParts.push(`hemat daya ${boolLabel(result.hevcEncodeInfo.powerEfficient)}`);
    }
    addRow('Encoder HEVC Main10', encParts.join(' · '));
    addRow('Encoder H.264', `hardware ${boolLabel(result.h264EncodeHw)} · any ${boolLabel(result.h264EncodeAny)}`);
    addRow('Decoder HEVC Main10', `hardware ${boolLabel(result.hevcDecodeHw)} · any ${boolLabel(result.hevcDecodeAny)} · canPlay ${canPlayLabel(result.hevcCanPlay ? result.hevcCanPlay.value : null)}`);
    addRow('Decoder Dolby Vision', result.dv.codec ? `terdeteksi (${result.dv.codec}) · canPlay ${canPlayLabel(result.dv.canPlay ? result.dv.canPlay.value : null)}` : 'tidak terdeteksi');
    addRow('Layar HDR', `layar ${hdrLabel(result.displayHdrFeature)} · video ${hdrLabel(result.videoHdr)} · gabungan ${hdrLabel(result.displayHdr)}`);
    addRow('Gamut warna', `Rec.2020 ${boolLabel(result.rec2020)} · P3 ${boolLabel(result.p3)}`);
    addRow('Frame 10-bit', `HLG ${boolLabel(result.frameHlg)} · PQ ${boolLabel(result.framePq)}`);
    addRow('Decode HDR media', [
      `HLG ${boolLabel(!!result.hevcDecodeInfoHlg)}`,
      `PQ ${boolLabel(!!result.hevcDecodeInfoPq)}`,
      `HDR10+ ${boolLabel(!!result.hevcDecodeInfoHdr10Plus)}`,
      `DV ${boolLabel(!!result.dvDecodeInfo)}`,
    ].join(' · '));
    specResult.appendChild(dl);

    specResult.appendChild(makeNode('h3', '', 'Mode HDR untuk perangkat ini'));
    const hevcEncode = result.hevcEncodeHw || result.hevcEncodeAny;
    const encHlg = hevcEncode && result.frameHlg;
    const encPq = hevcEncode && result.framePq;
    const decodeBase = result.hevcDecodeHw || result.hevcDecodeAny || !!(result.hevcCanPlay && result.hevcCanPlay.value);
    const playBase = !decodeBase
      ? 'Tidak (decoder HEVC Main10 tidak terdeteksi)'
      : result.displayHdr === true
        ? 'Ya (HEVC Main10, layar HDR)'
        : result.displayHdr === null
          ? 'Tidak diketahui'
          : 'Tidak (layar tidak melaporkan HDR)';
    const dvPlay = (result.dv.codec || (result.dv.canPlay && result.dv.canPlay.value))
      ? (result.displayHdr === true ? 'Ya (decoder DV, layar HDR)' : result.displayHdr === null ? 'Tidak diketahui' : 'Tidak (layar tidak melaporkan HDR)')
      : 'Tidak (decoder DV tidak terdeteksi)';
    const modes = [
      `HLG Rec.2100: encode lokal ${encHlg ? 'Ya' : 'Tidak'}, putar ${playBase}`,
      `HDR10+: encode lokal ${encPq ? 'Ya' : 'Tidak'}, putar ${playBase}; metadata HDR10+ ${result.hevcDecodeInfoHdr10Plus ? 'terdeteksi' : 'tidak terdeteksi'}`,
      `Dolby Vision 8.4 (HLG): encode lokal ${encHlg ? 'Ya' : 'Tidak'}, putar ${dvPlay}; RPU DV dibuat server`,
      `Dolby Vision 8.1 (HDR10): encode lokal ${encPq ? 'Ya' : 'Tidak'}, putar ${dvPlay}; RPU DV dibuat server`,
    ];
    const ul = document.createElement('ul');
    for (const mode of modes) ul.appendChild(makeNode('li', '', mode));
    specResult.appendChild(ul);

    const notes = [];
    if (!result.hasEncoder || !hevcEncode) {
      notes.push('Encoder HEVC Main10 lokal tidak terdeteksi, jadi konversi HDR lewat WebCodecs tidak tersedia di perangkat ini; gunakan server pemrosesan untuk encode HDR.');
    }
    notes.push('Label hardware berasal dari permintaan prefer-hardware; browser tidak mengungkap encoder fisik yang akhirnya dipakai.');
    if (result.displayHdr === true && decodeBase) {
      notes.push('Layar dan decoder HEVC Main10 mendukung HDR; HLG Rec.2100 paling kompatibel.');
    } else if (result.displayHdr === false) {
      notes.push('Layar tidak melaporkan HDR; video HDR tetap bisa dibuat server, tetapi perangkat ini mungkin menampilkannya sebagai SDR.');
    }
    if (!result.dv.codec && !(result.dv.canPlay && result.dv.canPlay.value)) {
      notes.push('Decoder Dolby Vision tidak terdeteksi lewat API browser; mode DV 8.4/8.1 tetap bisa dibuat server sebagai metadata Profile 8.');
    }
    if (result.hevcEncodeInfo && result.hevcEncodeInfo.powerEfficient === true) {
      notes.push('Encoder HEVC dilaporkan hemat daya oleh MediaCapabilities.');
    }
    if (!notes.length) notes.push('Semua pemeriksaan utama lolos.');
    notes.push('HDR10+ metadata dan Dolby Vision tidak dapat diverifikasi penuh lewat API browser; hasil ini memakai deteksi codec yang tersedia.');
    specResult.appendChild(makeNode('p', 'proc-spec-note', notes.join(' ')));
  }

  async function checkSpec() {
    if (busy || specBusy) return;
    specBusy = true;
    if (specButton) specButton.disabled = true;
    if (specResult) {
      specResult.hidden = true;
      specResult.replaceChildren();
    }
    setStatus('Memeriksa spesifikasi perangkat...');
    try {
      const ua = String(navigator.userAgent || '');
      const mobile = (navigator.userAgentData && typeof navigator.userAgentData.mobile === 'boolean')
        ? navigator.userAgentData.mobile
        : /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
      const screenText = `${window.screen.width}×${window.screen.height} @ ${Number(window.devicePixelRatio || 1).toFixed(2)}× · ${window.screen.colorDepth || '?'}-bit`;
      const memory = navigator.deviceMemory ? `${navigator.deviceMemory} GB` : 'tidak dilaporkan';
      const cores = navigator.hardwareConcurrency ? `${navigator.hardwareConcurrency} core` : 'tidak dilaporkan';
      const hevcCodecs = [
        'hvc1.2.4.L120.B0',
        'hvc1.2.4.L150.B0',
        'hvc1.2.4.L123.B0',
        'hvc1.2.4.L153.B0',
        'hev1.2.4.L120.B0',
        'hev1.2.4.L150.B0',
      ];
      const hevcTypes = hevcCodecs.map((codec) => `video/mp4; codecs="${codec}"`);
      const dvTypes = ['dvh1.08.04', 'dvhe.08.04', 'dvh1.08.01', 'dvhe.08.01', 'dvh1.08.07', 'dvhe.08.07']
        .map((codec) => `video/mp4; codecs="${codec}"`);
      const [
        hevcEncodeHw,
        hevcEncodeAny,
        hevcEncodeSw,
        h264EncodeHw,
        h264EncodeAny,
        hevcDecodeHw,
        hevcDecodeAny,
        hevcEncodeInfo,
        hevcDecodeInfoHlg,
        hevcDecodeInfoPq,
        hevcDecodeInfoHdr10Plus,
        dv,
        dvDecodeInfo,
        platformDetail,
      ] = await Promise.all([
        probeEncoder(hevcCodecs, { hardwareAcceleration: 'prefer-hardware' }),
        probeEncoder(hevcCodecs, { hardwareAcceleration: 'no-preference' }),
        probeEncoder(hevcCodecs, { hardwareAcceleration: 'prefer-software' }),
        probeEncoder(['avc1.64002a', 'avc1.4d402a', 'avc1.64001f', 'avc1.42e01f'], { hardwareAcceleration: 'prefer-hardware', avc: true }),
        probeEncoder(['avc1.64002a', 'avc1.4d402a', 'avc1.64001f', 'avc1.42e01f'], { hardwareAcceleration: 'no-preference', avc: true }),
        probeDecoder(hevcCodecs, { hardware: ['prefer-hardware'] }),
        probeDecoder(hevcCodecs, { hardware: ['no-preference'] }),
        probeEncodingInfo(hevcTypes),
        probeDecodingInfo(hevcTypes, { colorGamut: 'rec2020', transferFunction: 'hlg' }),
        probeDecodingInfo(hevcTypes, { colorGamut: 'rec2020', transferFunction: 'pq' }),
        probeDecodingInfo(hevcTypes, { colorGamut: 'rec2020', transferFunction: 'pq', hdrMetadataType: 'smpteSt2094-40' }),
        probeDolbyVision(dvTypes),
        probeDecodingInfo(dvTypes, {}),
        platformDetails(),
      ]);
      const hevcCanPlay = probeCanPlay(hevcTypes);
      const displayHdrFeature = matchFeature('(dynamic-range: high)');
      const videoHdr = matchFeature('(video-dynamic-range: high)');
      const result = {
        ua,
        mobile,
        platform: devicePlatform(ua),
        platformDetail,
        screenText,
        memory,
        cores,
        gpu: gpuSummary(),
        mediaCapabilities: mediaCapabilitiesSummary(),
        hasEncoder: typeof VideoEncoder === 'function',
        hasDecoder: typeof VideoDecoder === 'function',
        hevcEncodeHw,
        hevcEncodeAny,
        hevcEncodeSw,
        hevcEncodeInfo,
        h264EncodeHw,
        h264EncodeAny,
        hevcDecodeHw,
        hevcDecodeAny,
        hevcCanPlay,
        hevcDecodeInfoHlg,
        hevcDecodeInfoPq,
        hevcDecodeInfoHdr10Plus,
        dv,
        dvDecodeInfo,
        frameHlg: probeFrameColorSpace(['hlg', 'arib-std-b67']),
        framePq: probeFrameColorSpace(['pq', 'smpte2084']),
        displayHdrFeature,
        videoHdr,
        displayHdr: combineTri(displayHdrFeature, videoHdr),
        rec2020: matchFeature('(color-gamut: rec2020)'),
        p3: matchFeature('(color-gamut: p3)'),
      };
      renderSpec(result);
      setStatus('Pemeriksaan perangkat selesai.', 'ok');
    } catch (err) {
      setStatus(`Gagal memeriksa perangkat: ${String(err && err.message || err)}`, 'error');
    } finally {
      specBusy = false;
      if (specButton) specButton.disabled = false;
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const file = fileInput.files && fileInput.files[0];
    if (!file) {
      setStatus('Pilih file video terlebih dahulu.', 'error');
      return;
    }

    let base;
    try {
      base = serverBase();
    } catch (err) {
      setStatus(err.message, 'error');
      return;
    }

    const health = await checkServer(true);
    if (!health) return;
    if (health.limits && health.limits.maxUploadMB && file.size > health.limits.maxUploadMB * 1024 * 1024) {
      setStatus(`File ${(file.size / 1024 / 1024).toFixed(1)} MB melebihi batas server ${health.limits.maxUploadMB} MB.`, 'error');
      return;
    }

    saveSettings();
    setBusy(true);
    resultEl.hidden = true;
    progressEl.hidden = false;
    progressEl.value = 0;
    setStatus(stageText('prepare'));

    const controller = new AbortController();
    abortController = controller;
    const onStage = (stage, pct, eta) => {
      if (!busy) return;
      if (stage === 'uploading' && Number.isFinite(pct)) progressEl.value = Math.round(pct);
      else progressEl.removeAttribute('value');
      setStatus(stageText(stage, pct, eta));
    };

    try {
      const out = await tusUpload({
        base,
        file,
        mode: normMode(modeInput.value),
        hdr: hdrInput.value || 'off',
        token: token(),
        signal: controller.signal,
        onStage,
      });
      if (!busy) return;
      setBusy(false);
      progressEl.hidden = true;
      if (!out.blob || out.blob.size === 0) {
        setStatus('Server mengembalikan hasil kosong.', 'error');
        return;
      }
      if (resultUrl) URL.revokeObjectURL(resultUrl);
      resultUrl = URL.createObjectURL(out.blob);
      videoEl.src = resultUrl;
      downloadEl.href = resultUrl;
      const baseName = (file.name || 'video').replace(/\.[^.]+$/, '');
      downloadEl.download = `${baseName}-maceng.mp4`;
      renderMeta(decodeMeta(out.meta), {
        get: (name) => {
          const k = name.toLowerCase();
          if (k === 'x-maceng-engine') return out.engine;
          if (k === 'x-maceng-mode') return out.mode;
          if (k === 'x-maceng-hdr') return out.hdr;
          return null;
        },
      });
      resultEl.hidden = false;
      setStatus('Selesai. Hasil siap diputar dan diunduh.', 'ok');
    } catch (err) {
      if (!busy) return;
      setBusy(false);
      progressEl.hidden = true;
      if (err && err.name === 'AbortError') {
        setStatus('Pemrosesan dibatalkan.', 'error');
      } else {
        const msg = String(err && err.message || err);
        setStatus(msg.startsWith('HTTP') || msg.includes('melebihi') || msg.includes('tidak cocok')
          ? `Gagal: ${msg}`
          : `Tidak bisa menghubungi server di ${base} (${msg}). Pastikan server berjalan, URL benar, token cocok, dan origin diizinkan.`, 'error');
      }
    } finally {
      abortController = null;
    }
  });

  if (cancelButton) {
    cancelButton.addEventListener('click', () => {
      if (abortController) abortController.abort();
    });
  }

  checkButton.addEventListener('click', () => {
    if (!busy) checkServer(false);
  });

  if (specButton) {
    specButton.addEventListener('click', () => {
      if (!busy) checkSpec();
    });
  }

  for (const el of [serverInput, tokenInput, modeInput, hdrInput]) {
    el.addEventListener('change', saveSettings);
  }

  serverInput.value = storageGet(STORAGE_KEYS.server, DEFAULTS.server) || DEFAULTS.server;
  tokenInput.value = storageGet(STORAGE_KEYS.token, '');
  modeInput.value = storageGet(STORAGE_KEYS.mode, DEFAULTS.mode);
  hdrInput.value = storageGet(STORAGE_KEYS.hdr, DEFAULTS.hdr);
  if (!modeInput.value) modeInput.value = DEFAULTS.mode;
  if (!hdrInput.value) hdrInput.value = DEFAULTS.hdr;
  checkServer(true);
})();
