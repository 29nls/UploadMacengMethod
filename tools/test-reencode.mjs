#!/usr/bin/env node
// Unit suite for src/reencode.js (the content-script wrapper around the hidden
// extension-iframe host + local FFmpeg worker), loaded through `vm` with a fake
// DOM/iframe. The real wasm encoder is exercised in Chromium, not here.
// Usage: node tools/test-reencode.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = readFileSync(path.join(ROOT, 'src/reencode.js'), 'utf8');
const EXT_ORIGIN = 'chrome-extension://maceng';

const results = [];
const record = (id, ok, detail) => results.push({ id, ok: !!ok, detail: detail || '' });

function setup({ host, noDocument = false, noRuntime = false, noLoad = false, hardware = null, timeScale = 0 } = {}) {
  const frames = [];
  const winListeners = {};
  class FakeIframe {
    constructor() {
      this.attrs = new Map();
      this.style = {};
      this.listeners = {};
      this.isConnected = false;
      this.contentWindow = {
        posts: [],
        postMessage: (msg, origin, transfer) => {
          this.contentWindow.posts.push({ msg, origin, transfer: transfer || [] });
          if (host) host(this, msg, transfer || []);
        },
      };
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
    fire(type) { for (const fn of this.listeners[type] || []) fn({ type }); }
  }
  const sandbox = {
    setTimeout: (fn, ms) => setTimeout(fn, timeScale ? ms / timeScale : ms),
    clearTimeout: (id) => clearTimeout(id),
    URL,
    console: { log() {}, warn() {}, error() {} },
    chrome: noRuntime ? {} : { runtime: { getURL: (p) => EXT_ORIGIN + '/' + p } },
  };
  if (!noDocument) {
    sandbox.document = {
      documentElement: {
        appendChild: (f) => {
          f.isConnected = true;
          frames.push(f);
          // a real iframe fires load after its scripts ran
          if (!noLoad) setTimeout(() => f.fire('load'), 0);
        },
      },
      createElement: (tag) => {
        if (tag !== 'iframe') throw new Error('unexpected element ' + tag);
        return new FakeIframe();
      },
    };
  }
  sandbox.window = {
    addEventListener: (type, fn) => { (winListeners[type] = winListeners[type] || []).push(fn); },
  };
  sandbox.globalThis = sandbox;
  if (hardware) sandbox.MacengWebCodecs = hardware;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'src/reencode.js' });
  const mkFtyp = (n = 32) => vm.runInContext(
    '(() => { const u = new Uint8Array(' + n + '); u[4]=0x66; u[5]=0x74; u[6]=0x79; u[7]=0x70; return u.buffer; })()',
    sandbox);
  const mkBuf = (n = 32, fill = 0) => vm.runInContext(
    '(() => { const u = new Uint8Array(' + n + '); u.fill(' + fill + '); return u; })()',
    sandbox);
  const fromHost = (frame, data, { origin = EXT_ORIGIN, source = frame.contentWindow } = {}) => {
    for (const fn of winListeners.message || []) fn({ data, origin, source });
  };
  return { sandbox, R: sandbox.MacengReencode, frames, mkFtyp, mkBuf, fromHost };
}

async function run() {
  {
    // happy path: host ready, run posted to iframe, progress + done relayed
    let frameRef = null;
    let sent = null;
    const t = setup({
      host: (frame, msg, transfer) => {
        if (msg.type !== 'run') return;
        frameRef = frame;
        sent = { msg, transfer };
        const { fromHost, mkFtyp } = t;
        fromHost(frame, { maceng: 'reencode', type: 'progress', id: msg.id, progress: 0.5 });
        fromHost(frame, { maceng: 'reencode', type: 'done', id: 'other', output: mkFtyp(8) }); // foreign id: ignored
        fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: mkFtyp(64) });
      },
    });
    let progress = [];
    const out = await t.R.run(t.mkBuf(32, 3), { onProgress: (p) => progress.push(p) });
    const f = t.frames[0];
    record('1-happy-path',
      t.frames.length === 1 && f.isConnected
      && f.src === EXT_ORIGIN + '/ffmpeg-host.html'
      && f.style.display === 'none' && f.getAttribute('aria-hidden') === 'true' && f.getAttribute('tabindex') === '-1'
      && sent && sent.msg.maceng === 'reencode' && sent.msg.type === 'run'
      && Object.prototype.toString.call(sent.msg.input) === '[object ArrayBuffer]'
      && sent.transfer.length === 1 && sent.transfer[0] === sent.msg.input
      && frameRef.contentWindow.posts.length === 1 && frameRef.contentWindow.posts[0].origin === EXT_ORIGIN
      && out && out.length === 64 && out[4] === 0x66
      && progress.length === 1 && progress[0] === 0.5,
      'frames=' + t.frames.length + ' src=' + f.src + ' display=' + f.style.display
      + ' progress=' + JSON.stringify(progress) + ' out=' + (out && out.length));
  }
  {
    // second run reuses the same iframe
    let runs = 0;
    const t = setup({
      host: (frame, msg) => {
        if (msg.type !== 'run') return;
        runs++;
        t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkFtyp(32) });
      },
    });
    await t.R.run(t.mkBuf(16));
    await t.R.run(t.mkBuf(16));
    record('2-iframe-reused', t.frames.length === 1 && runs === 2, 'frames=' + t.frames.length + ' runs=' + runs);
  }
  {
    // constants + size/dim caps
    const { R, frames, mkBuf } = setup();
    record('3-cap-constants',
      R.MAX_BYTES === 512 * 1024 * 1024 && R.TIMEOUT_MS === 15 * 60 * 1000
      && R.tooLarge({ byteLength: R.MAX_BYTES }) === false
      && R.tooLarge({ byteLength: R.MAX_BYTES + 1 }) === true
      && R.tooBigDims(4096, 2160) === false && R.tooBigDims(7680, 4320) === true
      && R.tooBigDims(1080, 1920) === false && R.tooBigDims(null, null) === false,
      'MAX_BYTES=' + R.MAX_BYTES + ' TIMEOUT_MS=' + R.TIMEOUT_MS);
    let rejected = false;
    try { await R.run({ byteLength: R.MAX_BYTES + 1, buffer: mkBuf(1).buffer }); } catch (e) { rejected = /512 MB/.test(e.message); }
    record('4-too-large-rejected', rejected && frames.length === 0, 'frames=' + frames.length);
  }
  {
    // wrong origin, wrong source, or unmarked messages are ignored
    let frameRef = null;
    const t = setup({
      host: (frame, msg) => {
        if (msg.type !== 'run') return;
        frameRef = frame;
        t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkFtyp(32) }, { origin: 'https://evil.example' });
        t.fromHost(frame, { type: 'done', id: msg.id, output: t.mkFtyp(32) });
        t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkFtyp(32) }, { source: {} });
        setTimeout(() => t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkFtyp(32) }), 5);
      },
    });
    const out = await t.R.run(t.mkBuf(32));
    record('5-validates-origin-source', !!frameRef && out.length === 32, 'out=' + (out && out.length));
  }
  {
    // invalid output (no ftyp) is refused
    const t = setup({
      host: (frame, msg) => {
        if (msg.type === 'run') t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkBuf(64, 1).buffer });
      },
    });
    let err = null;
    try { await t.R.run(t.mkBuf(32)); } catch (e) { err = e; }
    record('6-bad-output', !!err && /tidak valid|invalid/i.test(err.message), 'err=' + (err && err.message));
  }
  {
    // host error relayed
    const t = setup({
      host: (frame, msg) => {
        if (msg.type === 'run') t.fromHost(frame, { maceng: 'reencode', type: 'error', id: msg.id, message: 'FFmpeg gagal (exit 1).' });
      },
    });
    let err = null;
    try { await t.R.run(t.mkBuf(32)); } catch (e) { err = e; }
    record('7-host-error', !!err && err.message === 'FFmpeg gagal (exit 1).', 'err=' + (err && err.message));
  }
  {
    // timeout rejects, then sends an abort for that id to the host
    const t = setup({ host: () => {} });
    let err = null;
    try { await t.R.run(t.mkBuf(32), { timeout: 30 }); } catch (e) { err = e; }
    await new Promise((r) => setTimeout(r, 20));
    const posts = t.frames[0].contentWindow.posts;
    const aborted = posts.some((p) => p.msg.type === 'abort');
    record('8-timeout-aborts',
      !!err && /batas waktu|timed out/i.test(err.message) && aborted,
      'err=' + (err && err.message) + ' posts=' + JSON.stringify(posts.map((p) => p.msg.type)));
  }
  {
    // A silent encoder (the wasm core reports no progress) must fail with the
    // stall message well before the 15-minute budget, and abort the job.
    const t = setup({ host: () => {}, timeScale: 6000 });
    let err = null;
    try { await t.R.run(t.mkBuf(32)); } catch (e) { err = e; }
    const posts = t.frames[0].contentWindow.posts;
    record('8b-stall-watchdog',
      !!err && /terlalu besar|too large/i.test(err.message) && posts.some((p) => p.msg.type === 'abort'),
      'err=' + (err && err.message));
  }
  {
    // host load never completes -> unavailable after the ready timeout, with a reason
    const t = setup({ noLoad: true });
    let err = null;
    await Promise.race([
      t.R.run(t.mkBuf(32)).catch((e) => { err = e; }),
      new Promise((r) => setTimeout(r, 11000)),
    ]);
    record('9-host-not-ready',
      !!err && /tidak tersedia|unavailable/i.test(err.message) && /tidak merespons|not responding/i.test(err.message),
      'err=' + (err && err.message));
  }
  {
    // the host's explicit 'ready' ping completes the handshake even when the
    // iframe's load event never fires (page may drop or reuse the node).
    let sent = null;
    const t = setup({
      noLoad: true,
      host: (frame, msg) => {
        if (msg.type !== 'run') return;
        sent = msg;
        t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkFtyp(48) });
      },
    });
    const pending = t.R.run(t.mkBuf(32, 1));
    await new Promise((r) => setTimeout(r, 50));
    t.fromHost(t.frames[0], { maceng: 'reencode', type: 'ready' });
    const out = await pending;
    record('9b-ready-ping',
      !!sent && sent.type === 'run' && out && out.length === 48 && out[4] === 0x66,
      'sent=' + (sent && sent.type) + ' out=' + (out && out.length));
  }
  {
    // no runtime / no document -> unavailable immediately
    const a = setup({ noRuntime: true });
    const b = setup({ noDocument: true });
    const okA = a.R.available() === false;
    const okB = b.R.available() === false;
    let errA = null, errB = null;
    try { await a.R.run(a.mkBuf(32)); } catch (e) { errA = e; }
    try { await b.R.run(b.mkBuf(32)); } catch (e) { errB = e; }
    record('10-unavailable',
      okA && okB && !!errA && /tidak tersedia|unavailable/i.test(errA.message)
      && !!errB && /tidak tersedia|unavailable/i.test(errB.message) && a.frames.length === 0 && b.frames.length === 0,
      'avail=' + a.R.available() + ',' + b.R.available() + ' frames=' + a.frames.length + ',' + b.frames.length);
  }
  {
    // subarray input that does not own its whole buffer is copied, not detached
    let sent = null;
    const t = setup({
      host: (frame, msg, transfer) => {
        if (msg.type !== 'run') return;
        sent = { msg, transfer };
        t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkFtyp(32) });
      },
    });
    const backing = new Uint8Array(64);
    const view = new Uint8Array(backing.buffer, 16, 32);
    view[0] = 0xaa;
    await t.R.run(view);
    const sentBytes = new Uint8Array(sent.msg.input);
    record('11-subarray-copied',
      sentBytes.length === 32 && sentBytes[0] === 0xaa && backing.byteLength === 64,
      'sent=' + sentBytes.length + ' backing=' + backing.byteLength);
  }
  {
    // ready message from the host marks the iframe ready without waiting for load
    let sentEarly = false;
    let readyFrame = null;
    const t = setup({
      noLoad: true,
      host: (frame, msg) => {
        if (msg.type !== 'run') return;
        sentEarly = true;
        t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkFtyp(32) });
      },
    });
    const p = t.R.run(t.mkBuf(16));
    // run() created the iframe synchronously; announce ready without a load event
    await new Promise((r) => setTimeout(r, 0));
    readyFrame = t.frames[0];
    t.fromHost(readyFrame, { maceng: 'reencode', type: 'ready' });
    const out = await p;
    record('12-host-ready', sentEarly && !!readyFrame && out.length === 32, 'run posted=' + sentEarly + ' out=' + (out && out.length));
  }
  {
    // structural helper
    const t = setup();
    record('13-looks-like-mp4',
      t.R.looksLikeMp4(t.mkFtyp(16)) === true && t.R.looksLikeMp4(t.mkBuf(16).buffer) === false
      && t.R.looksLikeMp4(null) === false && t.R.looksLikeMp4(t.mkFtyp(8)) === false,
      'ftyp=' + t.R.looksLikeMp4(t.mkFtyp(16)) + ' zeros=' + t.R.looksLikeMp4(t.mkBuf(16).buffer));
  }
  {
    const t = setup();
    const has = (args, flag, val) => {
      const i = args.indexOf(flag);
      return i >= 0 && (val === undefined || args[i + 1] === val);
    };
    const base = { w: 1080, h: 1920, fps: 30, fpsNum: 30, fpsDen: 1, bitrate: 5000000, hdrMode: 'sdr' };
    const a = t.R.buildArgs(base, 'auto');
    record('14-args-auto',
      typeof t.R.buildArgs === 'function'
      && has(a, '-i', '__INPUT__') && has(a, '-c:v', 'libx264') && has(a, '-preset', 'faster')
      && has(a, '-profile:v', 'high') && has(a, '-b:v', '4385k') && has(a, '-r', '30/1')
      && has(a, '-color_trc', 'bt709') && has(a, '-movflags', '+faststart')
      && has(a, '-y', '__OUTPUT__') && a.some((x) => x.startsWith('scale=')),
      'args=' + JSON.stringify(a));
    const hq = t.R.buildArgs({ ...base, bitrate: 2000000 }, 'hq');
    record('15-args-hq-floor', has(hq, '-b:v', '6000k'), 'b:v=' + (hq[hq.indexOf('-b:v') + 1] || ''));
    const hdr = t.R.buildArgs({ ...base, hdrMode: 'hlg', fps: 120 }, 'auto');
    record('16-args-hdr-fps-cap',
      has(hdr, '-color_trc', 'arib-std-b67') && has(hdr, '-color_primaries', 'bt2020')
      && hdr.includes('60000/1001') && has(hdr, '-x264-params', 'colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc'),
      'r=' + (hdr[hdr.indexOf('-r') + 1] || '') + ' trc=' + (hdr[hdr.indexOf('-color_trc') + 1] || ''));
    const pq = t.R.buildArgs({ ...base, hdrMode: 'pq' }, 'auto');
    record('17-args-hdr-pq', has(pq, '-color_trc', 'smpte2084'), 'trc=' + (pq[pq.indexOf('-color_trc') + 1] || ''));
    const noMeta = t.R.buildArgs(null, 'auto');
    record('18-args-empty-meta', has(noMeta, '-crf', '20') && !noMeta.includes('-r'), 'args=' + JSON.stringify(noMeta));
    const noBitrateHq = t.R.buildArgs({}, 'hq');
    record('19-args-hq-default-bitrate', has(noBitrateHq, '-b:v', '10000k'), 'b:v=' + (noBitrateHq[noBitrateHq.indexOf('-b:v') + 1] || ''));
    const dv = t.R.buildArgs({ ...base, hdrMode: 'dv' }, 'auto');
    record('20-args-dv-no-color-tags', !dv.includes('-color_primaries'), 'args=' + JSON.stringify(dv.slice(dv.indexOf('-c:v'), dv.indexOf('-c:a'))));
    // TikTok-safe: 1080p max, 60 fps CFR, H.264 High@4.2, 2 s GOP, 12-15 Mbps, AAC 192k.
    const safe = t.R.buildArgs({ w: 2160, h: 3840, fps: 120, fpsNum: 120, fpsDen: 1, bitrate: 50000000, hdrMode: 'sdr' }, 'safe');
    record('20c-args-safe-120fps',
      has(safe, '-profile:v', 'high') && has(safe, '-level', '4.2') && has(safe, '-r', '60/1')
      && has(safe, '-b:v', '15000k') && has(safe, '-g', '120') && has(safe, '-b:a', '192k')
      && has(safe, '-c:a', 'aac') && has(safe, '-preset', 'faster') && has(safe, '-pix_fmt', 'yuv420p')
      && has(safe, '-color_trc', 'bt709') && has(safe, '-movflags', '+faststart')
      && has(safe, '-filter_threads', '1')
      && !has(safe, '-crf') && safe.some((x) => x.startsWith('scale=')),
      'safe=' + JSON.stringify(safe));
    const safeLow = t.R.buildArgs({ w: 1080, h: 1920, fps: 30, fpsNum: 30, fpsDen: 1, bitrate: 1000000, hdrMode: 'sdr' }, 'safe');
    record('20d-args-safe-floor-gop',
      has(safeLow, '-b:v', '12000k') && has(safeLow, '-r', '30/1') && has(safeLow, '-g', '60'),
      'b:v=' + (safeLow[safeLow.indexOf('-b:v') + 1] || '') + ' g=' + (safeLow[safeLow.indexOf('-g') + 1] || '')
      + ' r=' + (safeLow[safeLow.indexOf('-r') + 1] || ''));
    const safeUnknown = t.R.buildArgs(null, 'safe');
    record('20e-args-safe-unknown-meta',
      has(safeUnknown, '-r', '60/1') && has(safeUnknown, '-b:v', '12000k') && has(safeUnknown, '-g', '120'),
      'args=' + JSON.stringify(safeUnknown));
    const safeFilter = safe.find((x) => x.startsWith('scale=')) || '';
    record('20g-safe-scale-interpolated',
      safeFilter.includes('1080') && !safeFilter.includes('${'),
      'filter=' + safeFilter.slice(0, 60));
    const safe2k = t.R.buildArgs({ w: 2160, h: 3840, fps: 120, fpsNum: 120, fpsDen: 1, bitrate: 50000000, hdrMode: 'sdr' }, 'safe2k');
    const f2k = safe2k.find((x) => x.startsWith('scale=')) || '';
    record('20h-args-safe2k',
      has(safe2k, '-level', '5.1') && has(safe2k, '-r', '60/1') && has(safe2k, '-b:v', '26000k')
      && has(safe2k, '-g', '120') && has(safe2k, '-b:a', '192k')
      && f2k.includes('1440') && !f2k.includes('${'),
      'args=' + JSON.stringify(safe2k.slice(0, 14)));
    const safe4k = t.R.buildArgs({ w: 2160, h: 3840, fps: 60, fpsNum: 60, fpsDen: 1, bitrate: 100000000, hdrMode: 'sdr' }, 'safe4k');
    const safe4kMid = t.R.buildArgs({ w: 2160, h: 3840, fps: 60, fpsNum: 60, fpsDen: 1, bitrate: 10000000, hdrMode: 'sdr' }, 'safe4k');
    record('20i2-safe4k-bitrate-window',
      has(safe4kMid, '-b:v', '40000k') && has(safe4k, '-b:v', '52000k'),
      'floor=' + (safe4kMid[safe4kMid.indexOf('-b:v') + 1] || '') + ' cap=' + (safe4k[safe4k.indexOf('-b:v') + 1] || ''));
    const f4k = safe4k.find((x) => x.startsWith('scale=')) || '';
    record('20i-args-safe4k',
      has(safe4k, '-level', '5.2') && has(safe4k, '-r', '60/1') && has(safe4k, '-b:v', '52000k')
      && has(safe4k, '-g', '120') && has(safe4k, '-b:a', '192k')
      && f4k.includes('2160') && !f4k.includes('${'),
      'args=' + JSON.stringify(safe4k.slice(0, 14)));
    record('20j-safe-profiles',
      t.R.isSafeMode('safe') && t.R.isSafeMode('safe2k') && t.R.isSafeMode('safe4k') && !t.R.isSafeMode('hq')
      && t.R.SAFE_PROFILES.safe.shortEdge === 1080 && t.R.SAFE_PROFILES.safe2k.shortEdge === 1440
      && t.R.SAFE_PROFILES.safe4k.shortEdge === 2160
      && t.R.shouldUseHardware({ mode: 'safe2k', preferHardware: true }) === false
      && t.R.shouldUseHardware({ mode: 'safe4k', preferHardware: true }) === false,
      JSON.stringify(t.R.SAFE_PROFILES));
  }
  {
    const t = setup();
    const has = (args, flag, val) => {
      const i = args.indexOf(flag);
      return i >= 0 && (val === undefined || args[i + 1] === val);
    };
    const tc = t.R.buildTranscodeArgs(null, 'auto');
    // The scale filter stalls in the multithread wasm core; transcode must not use it.
    record('20a-transcode-no-scale',
      typeof t.R.buildTranscodeArgs === 'function' && !tc.some((a) => /(^|,)scale=/.test(a))
      && has(tc, '-c:v', 'libx264') && has(tc, '-c:a', 'aac') && has(tc, '-f', 'mp4')
      && has(tc, '-movflags', '+faststart'), 'args=' + JSON.stringify(tc));
    const tcDims = t.R.buildTranscodeArgs({ fps: 25, bitrate: 3000000, w: 1280, h: 720 }, 'hq');
    record('20b-transcode-uses-meta',
      has(tcDims, '-r', '25') && has(tcDims, '-b:v', '6000k'), 'args=' + JSON.stringify(tcDims));
    const tcSafe = t.R.buildTranscodeArgs({ fps: 120, fpsNum: 120, fpsDen: 1, bitrate: 3000000 }, 'safe');
    // >1080p non-MP4 sources are downscaled too: scale filter + single-thread graph.
    record('20f-transcode-safe',
      has(tcSafe, '-f', 'mp4') && has(tcSafe, '-r', '60/1') && has(tcSafe, '-b:v', '12000k')
      && has(tcSafe, '-g', '120') && has(tcSafe, '-b:a', '192k') && has(tcSafe, '-level', '4.2')
      && has(tcSafe, '-filter_threads', '1') && tcSafe.some((a) => a.startsWith('scale=')),
      'args=' + JSON.stringify(tcSafe));
  }
  {
    let sent = null;
    const t = setup({
      host: (frame, msg) => {
        if (msg.type !== 'run') return;
        sent = msg;
        t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkFtyp(32) });
      },
    });
    await t.R.run(t.mkBuf(16), { meta: { fps: 30, fpsNum: 30, fpsDen: 1, bitrate: 1000000 }, mode: 'hq' });
    record('21-run-sends-args',
      !!sent && Array.isArray(sent.args) && sent.args.includes('__INPUT__') && sent.args.includes('__OUTPUT__')
      && sent.args.includes('-b:v') && sent.args[sent.args.indexOf('-b:v') + 1] === '6000k',
      'args=' + JSON.stringify(sent && sent.args));
  }
  {
    // hardware path resolves without creating the FFmpeg iframe
    let hwOpts = null;
    const t = setup({
      hardware: {
        isSupported: () => true,
        prefersHardware: () => true,
        encode: async (bytes, opts) => {
          hwOpts = { len: bytes.byteLength, opts };
          return t.mkFtyp(48);
        },
      },
    });
    const out = await t.R.run(t.mkBuf(20, 2), { meta: { bitrate: 1000000 }, mode: 'hq', onProgress: () => {} });
    record('22-hardware-path-no-iframe',
      t.frames.length === 0 && out.length === 48 && out[4] === 0x66
      && !!hwOpts && hwOpts.len === 20 && hwOpts.opts.mode === 'hq' && hwOpts.opts.meta.bitrate === 1000000,
      'frames=' + t.frames.length + ' out=' + (out && out.length));
  }
  {
    // hardware failure falls back to FFmpeg iframe
    let sent = null;
    const t = setup({
      hardware: {
        isSupported: () => true,
        prefersHardware: () => true,
        encode: async () => { throw new Error('no hw'); },
      },
      host: (frame, msg) => {
        if (msg.type !== 'run') return;
        sent = msg;
        t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkFtyp(32) });
      },
    });
    const out = await t.R.run(t.mkBuf(16));
    record('23-hardware-failure-falls-back',
      !!sent && t.frames.length === 1 && out.length === 32 && out[4] === 0x66,
      'frames=' + t.frames.length + ' sent=' + !!sent + ' out=' + (out && out.length));
  }
  {
    // explicit preferHardware:false keeps FFmpeg even when hardware is available
    let frames = 0;
    const t = setup({
      hardware: { isSupported: () => true, prefersHardware: () => true, encode: async () => t.mkFtyp(48) },
      host: (frame, msg) => {
        frames++;
        if (msg.type === 'run') t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkFtyp(32) });
      },
    });
    const out = await t.R.run(t.mkBuf(16), { preferHardware: false });
    record('24-prefer-hardware-false', frames === 1 && out.length === 32, 'frames=' + frames + ' out=' + out.length);
  }
  {
    // HDR without a hardware HEVC encoder falls back to the bundled FFmpeg
    // libx265 10-bit path, not to SDR x264.
    let sent = null;
    let remuxed = null;
    const t = setup({
      hardware: {
        isSupported: () => true, prefersHardware: () => false, probeHdr: async () => false,
        remuxHdr: (bytes, hdr) => { remuxed = { len: bytes.length, hdr }; return bytes; },
      },
      host: (frame, msg) => {
        if (msg.type !== 'run') return;
        sent = msg;
        t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkFtyp(32) });
      },
    });
    const out = await t.R.run(t.mkBuf(32), { hdr: 'hlg', meta: { bitrate: 2000000, fps: 30, fpsNum: 30, fpsDen: 1 } });
    const a = (sent && sent.args) || [];
    const x265p = a[a.indexOf('-x265-params') + 1] || '';
    record('25-hdr-ffmpeg-fallback',
      !!sent && a.includes('libx265') && a.includes('yuv420p10le') && a.includes('hvc1')
      && a.some((x) => x.includes('zscale=') && x.includes('arib-std-b67'))
      && x265p.includes('bframes=0') && out.length === 32 && !!remuxed && remuxed.hdr === 'hlg',
      'args=' + JSON.stringify(a.slice(0, 14)) + ' x265=' + x265p + ' remux=' + JSON.stringify(remuxed));
  }
  {
    // Non-MP4 container with HDR on: transcode goes through the x265 + remux path,
    // never through the WebCodecs MP4 demuxer and never dropping HDR to SDR.
    let sent = null;
    let remuxed = null;
    let hwCalled = 0;
    const t = setup({
      hardware: {
        isSupported: () => true, prefersHardware: () => true, probeHdr: async () => true,
        encode: async () => { hwCalled++; return t.mkFtyp(48); },
        remuxHdr: (bytes, hdr) => { remuxed = { len: bytes.length, hdr }; return bytes; },
      },
      host: (frame, msg) => {
        if (msg.type !== 'run') return;
        sent = msg;
        t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkFtyp(32) });
      },
    });
    const out = await t.R.transcode(t.mkBuf(32), { hdr: 'hlg', mode: 'auto', sourceExt: '.mkv' });
    const a = (sent && sent.args) || [];
    record('25d-transcode-hdr',
      hwCalled === 0 && !!sent && sent.sourceExt === '.mkv' && out.length === 32 && !!remuxed && remuxed.hdr === 'hlg'
      && a.includes('libx265') && a.includes('yuv420p10le') && a.includes('hvc1')
      && a.some((x) => x.includes('zscale=') && x.includes('arib-std-b67'))
      && !a.some((x) => x.startsWith('scale=')),
      'hw=' + hwCalled + ' args=' + JSON.stringify(a.slice(0, 14)) + ' remux=' + JSON.stringify(remuxed));
  }
  {
    // buildHdrArgs covers every HDR mode with the right transfer and 10-bit tag
    const t = setup();
    const has = (args, flag, val) => {
      const i = args.indexOf(flag);
      return i >= 0 && (val === undefined || args[i + 1] === val);
    };
    const base = { w: 1080, h: 1920, fps: 30, fpsNum: 30, fpsDen: 1, bitrate: 5000000, hdrMode: 'sdr' };
    const hlg = t.R.buildHdrArgs(base, 'auto', 'hlg');
    const h10 = t.R.buildHdrArgs(base, 'hq', 'hdr10plus');
    const dv84 = t.R.buildHdrArgs(base, 'auto', 'dv84');
    const dv81 = t.R.buildHdrArgs(base, 'auto', 'dv81');
    record('25b-hdr-args',
      has(hlg, '-c:v', 'libx265') && has(hlg, '-pix_fmt', 'yuv420p10le') && has(hlg, '-tag:v', 'hvc1')
      && has(hlg, '-color_trc', 'arib-std-b67') && has(hlg, '-color_primaries', 'bt2020')
      && has(hlg, '-b:v', '4385k') && has(hlg, '-movflags', '+faststart')
      && has(h10, '-color_trc', 'smpte2084') && has(h10, '-b:v', '6000k')
      && has(dv84, '-color_trc', 'arib-std-b67') && has(dv81, '-color_trc', 'smpte2084')
      && hlg[hlg.indexOf('-x265-params') + 1].includes('bframes=0'),
      'hlg=' + JSON.stringify(hlg.slice(0, 12)));
    const safeHdr = t.R.buildHdrArgs({ w: 1080, h: 1920, fps: 120, fpsNum: 120, fpsDen: 1, bitrate: 20000000 }, 'safe', 'hlg');
    record('25c-hdr-args-safe',
      has(safeHdr, '-r', '60/1') && has(safeHdr, '-b:v', '15000k') && has(safeHdr, '-b:a', '192k'),
      'r=' + (safeHdr[safeHdr.indexOf('-r') + 1] || '') + ' b:v=' + (safeHdr[safeHdr.indexOf('-b:v') + 1] || ''));
  }
  {
    // HDR with a hardware HEVC encoder runs through WebCodecs with the hdr option.
    let hwOpts = null;
    const t = setup({
      hardware: {
        isSupported: () => true,
        prefersHardware: () => true,
        probeHdr: async () => true,
        encode: async (bytes, opts) => { hwOpts = opts; return t.mkFtyp(48); },
      },
    });
    const out = await t.R.run(t.mkBuf(32), { hdr: 'hlg', mode: 'hq' });
    record('26-hdr-hardware-path',
      t.frames.length === 0 && out.length === 48 && !!hwOpts && hwOpts.hdr === 'hlg' && hwOpts.mode === 'hq',
      'frames=' + t.frames.length + ' hdr=' + (hwOpts && hwOpts.hdr));
  }
  {
    // TikTok-safe skips WebCodecs even on a hardware-capable device and sends
    // the exact x264 args (level 4.2, 2 s GOP, 12-15 Mbps, AAC 192k) to FFmpeg.
    let sent = null;
    let hwCalled = 0;
    const t = setup({
      hardware: {
        isSupported: () => true, prefersHardware: () => true,
        encode: async () => { hwCalled++; return t.mkFtyp(48); },
      },
      host: (frame, msg) => {
        if (msg.type !== 'run') return;
        sent = msg;
        t.fromHost(frame, { maceng: 'reencode', type: 'done', id: msg.id, output: t.mkFtyp(32) });
      },
    });
    const out = await t.R.run(t.mkBuf(16), {
      mode: 'safe', preferHardware: true,
      meta: { w: 1080, h: 1920, fps: 120, fpsNum: 120, fpsDen: 1, bitrate: 2000000 },
    });
    const a = (sent && sent.args) || [];
    const has = (flag, val) => { const i = a.indexOf(flag); return i >= 0 && (val === undefined || a[i + 1] === val); };
    record('27-safe-uses-ffmpeg-args',
      hwCalled === 0 && t.frames.length === 1 && out.length === 32
      && has('-level', '4.2') && has('-r', '60/1') && has('-g', '120') && has('-b:v', '12000k') && has('-b:a', '192k')
      && has('-filter_threads', '1')
      && t.R.shouldUseHardware({ mode: 'safe', preferHardware: true }) === false,
      'hw=' + hwCalled + ' frames=' + t.frames.length + ' args=' + JSON.stringify(a.slice(0, 20)));
  }
}

await run();
const failed = results.filter((r) => !r.ok);
const w = Math.max(4, ...results.map((r) => r.id.length));
console.log('\nSTATUS  ' + 'CASE'.padEnd(w + 2) + 'DETAIL');
for (const r of results) console.log((r.ok ? 'PASS' : 'FAIL').padEnd(8) + r.id.padEnd(w + 2) + r.detail);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
process.exitCode = failed.length ? 1 : 0;
