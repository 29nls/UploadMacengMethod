#!/usr/bin/env node
// Regression suite for src/upload-card.js (the source of truth), loaded through `vm`.
//
// The module is a content script, so the only way to exercise the real code without
// a browser is a minimal DOM shim: just enough Element/Document/Event/DataTransfer to
// run the file. Every selector the production code uses must parse here; a shim that
// silently mismatched would fake a green run, so an unknown selector throws loudly.
//
// Usage: node tools/test-upload-card.mjs
// Exit:  0 all cases pass, 1 otherwise.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = readFileSync(path.join(ROOT, 'src/upload-card.js'), 'utf8');

// ---------------------------------------------------------------------------
// selectors
//   list     : compounds joined by ","  (also "," inside :not(...))
//   compound : * | tag | .class | #id | [attr] | [attr op value( i|s)?] | :not(list)
//             no combinators: the production code never uses them.
// ---------------------------------------------------------------------------
const selCache = new Map();
function splitTop(sel) {
  const out = [];
  let depth = 0, quote = null, cur = '';
  for (const ch of sel) {
    if (quote) { cur += ch; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}
function parseCompound(s) {
  const parts = [];
  let i = 0;
  const ident = () => { let out = ''; while (i < s.length && /[\w-]/.test(s[i])) out += s[i++]; return out; };
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '*') { i++; continue; }
    if (ch === '.') { i++; parts.push({ k: 'class', v: ident() }); continue; }
    if (ch === '#') { i++; parts.push({ k: 'id', v: ident() }); continue; }
    if (ch === '[') {
      i++;
      const name = ident();
      const m = /^\s*([*^$|~]?=)\s*("[^"]*"|'[^']*'|[^\]]*?)\s*([is])?\s*\]/.exec(s.slice(i));
      if (m) {
        i += m[0].length;
        parts.push({ k: 'attr', name, op: m[1], value: m[2].replace(/^["']|["']$/g, ''), flag: m[3] || '' });
      } else {
        const end = s.indexOf(']', i);
        if (end < 0) throw new Error('shim: unterminated attribute selector ' + s);
        i = end + 1;
        parts.push({ k: 'attr', name, op: null });
      }
      continue;
    }
    if (ch === ':') {
      i++;
      const name = ident();
      let arg = '';
      if (s[i] === '(') {
        let depth = 1, j = i + 1;
        while (j < s.length && depth) { if (s[j] === '(') depth++; else if (s[j] === ')') depth--; j++; }
        arg = s.slice(i + 1, j - 1);
        i = j;
      }
      if (name !== 'not') throw new Error('shim: unsupported pseudo :' + name);
      parts.push({ k: 'not', v: parse(arg) });
      continue;
      continue;
    }
    if (/[\w-]/.test(ch)) { parts.push({ k: 'tag', v: ident().toUpperCase() }); continue; }
    throw new Error('shim: unsupported selector syntax "' + s.slice(i) + '" in ' + s);
  }
  return parts;
}
// A group is a chain of compounds joined by whitespace (a descendant combinator);
// the code never uses child/sibling combinators.
function parseGroup(part) {
  const out = [];
  let depth = 0, quote = null, cur = '';
  for (const ch of part) {
    if (quote) { cur += ch; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (/\s/.test(ch) && depth === 0) { if (cur) out.push(cur), (cur = ''); continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out.map(parseCompound);
}
function parse(sel) {
  if (!selCache.has(sel)) selCache.set(sel, splitTop(sel).map(parseGroup));
  return selCache.get(sel);
}
function attrMatches(el, p) {
  const v = el.getAttribute(p.name);
  if (v == null) return false;
  if (!p.op) return true;
  let have = v, want = p.value;
  if (p.flag === 'i') { have = have.toLowerCase(); want = want.toLowerCase(); }
  switch (p.op) {
    case '=': return have === want;
    case '*=': return want !== '' && have.includes(want);
    case '^=': return have.startsWith(want);
    case '$=': return have.endsWith(want);
    case '~=': return have.split(/\s+/).includes(want);
    case '|=': return have === want || have.startsWith(want + '-');
    default: throw new Error('shim: unsupported attribute operator ' + p.op);
  }
}
function matchesParts(el, parts) {
  for (const p of parts) {
    if (p.k === 'tag' && el.tagName !== p.v) return false;
    if (p.k === 'class' && !el.classList.contains(p.v)) return false;
    if (p.k === 'id' && el.getAttribute('id') !== p.v) return false;
    if (p.k === 'attr' && !attrMatches(el, p)) return false;
    if (p.k === 'not' && p.v.some((chain) => matchesChain(el, chain))) return false;
  }
  return true;
}
function matchesChain(el, chain) {
  if (!matchesParts(el, chain[chain.length - 1])) return false;
  let cur = el;
  for (let k = chain.length - 2; k >= 0; k--) {
    cur = cur.parentElement;
    while (cur && !matchesParts(cur, chain[k])) cur = cur.parentElement;
    if (!cur) return false;
  }
  return true;
}
const matchesSelector = (el, sel) => parse(sel).some((g) => matchesChain(el, g));

// ---------------------------------------------------------------------------
// nodes
// ---------------------------------------------------------------------------
const BOX = { width: 320, height: 200, top: 0, left: 0, right: 320, bottom: 200 };
const HIDDEN = { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
let doc = null;

class Node {
  constructor() { this.nodeType = 1; this.children = []; this.parentElement = null; this.nodeParent = null; this.listeners = new Map(); }
  get parentNode() { return this.nodeParent; }
  get isConnected() { let n = this; while (n.nodeParent) n = n.nodeParent; return n === doc; }
  appendChild(c) { if (c.nodeParent) c.remove(); c.nodeParent = this; c.parentElement = this.nodeType === 1 ? this : null; this.children.push(c); return c; }
  append(...cs) { for (const c of cs) this.appendChild(typeof c === 'string' ? new TextNode(c) : c); }
  remove() { if (!this.nodeParent) return; const a = this.nodeParent.children, i = a.indexOf(this); if (i >= 0) a.splice(i, 1); this.nodeParent = null; this.parentElement = null; }
  contains(n) { for (let cur = n; cur; cur = cur.nodeParent) if (cur === this) return true; return false; }
  descendants() { const out = []; for (const c of this.children) if (c.nodeType === 1) { out.push(c); out.push(...c.descendants()); } return out; }
  querySelectorAll(sel) { return this.descendants().filter((el) => matchesSelector(el, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  matches(sel) { return this.nodeType === 1 && matchesSelector(this, sel); }
  closest(sel) { for (let cur = this; cur && cur.nodeType === 1; cur = cur.parentElement) if (matchesSelector(cur, sel)) return cur; return null; }
  addEventListener(type, fn, opts) {
    const capture = opts === true || !!(opts && opts.capture);
    const box = this.listeners.get(type) || [];
    // {prepend: true} models a listener that was registered BEFORE the one this
    // suite loaded; the position a page listener occupies relative to the card's
    // document_start claim. Required to prove the claim; nothing else uses it.
    if (opts && opts.prepend) box.unshift({ fn, capture });
    else box.push({ fn, capture });
    this.listeners.set(type, box);
  }
  removeEventListener(type, fn, opts) {
    const capture = opts === true || !!(opts && opts.capture);
    const box = this.listeners.get(type) || [];
    this.listeners.set(type, box.filter((l) => !(l.fn === fn && l.capture === capture)));
  }
  getBoundingClientRect() { return this.rect || BOX; }
}

class TextNode extends Node {
  constructor(t) { super(); this.nodeType = 3; this.data = String(t); }
  get textContent() { return this.data; }
}

class ElementNode extends Node {
  constructor(tag) {
    super();
    this.tagName = String(tag).toUpperCase();
    this.attrs = new Map();
    this.style = {};
    this.rect = null;
    this.computed = {};
    const wrap = (suffix) => (k) => 'data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()) + suffix;
    this.dataset = new Proxy({}, {
      get: (_, k) => this.attrs.get(wrap('')(k)) ?? undefined,
      set: (_, k, v) => { this.attrs.set(wrap('')(k), String(v)); return true; },
    });
    this.classList = {
      contains: (c) => this._cls().has(c),
      add: (...cs) => { const s = this._cls(); cs.forEach((c) => s.add(c)); this.setAttribute('class', [...s].join(' ')); },
      remove: (...cs) => { const s = this._cls(); cs.forEach((c) => s.delete(c)); this.setAttribute('class', [...s].join(' ')); },
      toggle: (c, on) => { const s = this._cls(); const want = on === undefined ? !s.has(c) : !!on; if (want) s.add(c); else s.delete(c); this.setAttribute('class', [...s].join(' ')); return want; },
    };
  }
  // <input type=file>: a real DataTransfer hands over a FileList and offers no
  // way to write files[0], so the shim stores the current list and reports it.
  get files() { return this._fileList; }
  set files(v) {
    // A real input keeps one FileList object: assigning replaces its contents,
    // so every read (the page, a re-dispatch, a test) sees the current file.
    const next = v ? fileList(v) : [];
    if (!this._fileList) { Object.defineProperty(this, '_fileList', { value: [], writable: true, configurable: true }); }
    this._fileList.length = 0;
    for (const f of next) this._fileList.push(f);
    this._fileList.item = (i) => this._fileList[i] ?? null;
  }
  // Path getter for <input type=file>: '' means "no file", writing it clears.
  get value() { return this._value || ''; }
  set value(v) {
    this._value = String(v == null ? '' : v);
    if (!this._value) this.files = null;
  }
  _cls() { return new Set((this.getAttribute('class') || '').split(/\s+/).filter(Boolean)); }
  get className() { return this.getAttribute('class') || ''; }
  set className(v) { this.setAttribute('class', v); }
  get id() { return this.getAttribute('id') || ''; }
  set id(v) { this.setAttribute('id', v); }
  get type() { return (this.getAttribute('type') || '').toLowerCase(); }
  // Reflected string properties the script reads directly (id, name, accept).
  get accept() { return this.getAttribute('accept') ?? ''; }
  set accept(v) { this.setAttribute('accept', v); }
  get textContent() { return this.children.map((c) => (c.nodeType === 3 ? c.data : c.textContent)).join(''); }
  set textContent(v) { this.children = []; if (v != null && v !== '') this.appendChild(new TextNode(v)); }
  set innerHTML(html) {
    this.children = [];
    const re = /<(\/?)([a-zA-Z0-9-]+)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>/g;
    const stack = [this];
    let m, last = 0;
    while ((m = re.exec(html))) {
      const text = html.slice(last, m.index).trim();
      if (text) stack[stack.length - 1].appendChild(new TextNode(text));
      last = re.lastIndex;
      if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
      const node = new ElementNode(m[2]);
      const attrRe = /([^\s=]+)(?:="([^"]*)")?/g;
      let a;
      while ((a = attrRe.exec(m[3].trim()))) if (a[1]) node.setAttribute(a[1], a[2] ?? '');
      stack[stack.length - 1].appendChild(node);
      if (!m[4]) stack.push(node);
    }
    const tail = html.slice(last).trim();
    if (tail) stack[stack.length - 1].appendChild(new TextNode(tail));
  }
  getAttribute(n) { return this.attrs.has(n) ? this.attrs.get(n) : null; }
  setAttribute(n, v) { this.attrs.set(n, String(v)); }
  removeAttribute(n) { this.attrs.delete(n); }
  hasAttribute(n) { return this.attrs.has(n); }
  click() { dispatchTrustedClick(this); }
  dispatchEvent(event) { return dispatch(this, event); }
  querySelector(sel) { return super.querySelector(sel); }
}

class Doc extends Node {
  constructor() {
    super();
    this.nodeType = 9;
    this.head = new ElementNode('head');
    this.body = new ElementNode('body');
    this.appendChild(this.head);
    this.appendChild(this.body);
    this.activeElement = this.body;
  }
  get documentElement() { return this.body; }
  appendChild(c) {
    const r = super.appendChild(c);
    for (const o of observers) {
      if (o.dead || !o.target) continue;
      // document observer: any node inside the document; element observer: subtree
      const hit = o.target === doc ? (this === doc || r.isConnected || this.isConnected) : o.target.contains(this) || this === o.target;
      if (hit) setTimeout(() => { try { o.cb([]); } catch (e) { thrown.push(e); } }, 0);
    }
    return r;
  }
  createElement(tag) { return new ElementNode(tag); }
  createTextNode(t) { return new TextNode(t); }
  getElementById(id) { return this.querySelectorAll('[id]').find((el) => el.getAttribute('id') === id) || null; }
}

// events: window (capture) -> root..target (capture) -> target (bubble) -> up -> window (bubble)
class FakeEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = !!init.bubbles;
    this.cancelable = !!init.cancelable;
    this.defaultPrevented = false;
    this.eventPhase = 0;
    this.currentTarget = null;
    this.target = null;
    this.stopped = false;
    this.immediate = false;
  }
  stopPropagation() { this.stopped = true; }
  stopImmediatePropagation() { this.stopped = true; this.immediate = true; }
  preventDefault() { this.defaultPrevented = true; }
}

let win = null;
// DOM propagation: capture runs window -> target, then (if it bubbles) target ->
// window. Each node runs its listeners in registration order; once a listener
// stops propagation (or stops it immediately) that listener is the last one to
// run on that node and no later node runs either. preventDefault() only sets
// defaultPrevented and never affects propagation.
function dispatch(target, event) {
  event.target = target;
  // The file names the page would read off the target when the event reaches it.
  event.filesOf = target && target.files ? Array.from(target.files).map((f) => f.name) : null;
  event.bytesOf = target && target.files ? Array.from(target.files).map((f) => (f && f.bytes ? f.bytes[0] : undefined)) : null;
  event.currentTarget = null;
  event.stopped = false;
  event.immediate = false;
  event.defaultPrevented = false;
  const ancestors = [];
  for (let n = target; n; n = n.nodeParent) ancestors.unshift(n);
  const invoke = (node, capture) => {
    const box = node && node.listeners && node.listeners.get(event.type);
    if (!box) return true;
    for (const l of box.slice()) {
      if (l.capture !== capture) continue;
      if (event.stopped || event.immediate) return false;
      event.eventPhase = capture ? 1 : 3;
      event.currentTarget = node;
      try { l.fn.call(node, event); } catch (err) { thrown.push(err); }
      if (event.stopped || event.immediate) return false;
    }
    return true;
  };
  // Capture runs window FIRST, then the document's own ancestors down to the
  // target and the real DOM order. (Window is not part of the node chain here, so
  // it must be invoked explicitly and first; the card listens on window at
  // document_start, which is precisely why that position wins.)
  if (!invoke(win, true)) return false;
  for (const n of ancestors) {
    if (n === win) continue;
    if (!invoke(n, true)) return false;
  }
  if (event.bubbles) {
    if (!invoke(target, false)) return false;
    for (let i = ancestors.length - 1; i >= 0; i--) {
      const n = ancestors[i];
      if (n === win || n === target) continue;
      if (!invoke(n, false)) return false;
    }
    if (!invoke(win, false)) return false;
  }
  return true;
}
// A real click reaches capture handlers first (window only, since <body> and
// <html> never ask for clicks here), then the element's own behavior.
function dispatchTrustedClick(target) {
  const ev = new FakeEvent('click', { bubbles: true, cancelable: true });
  dispatch(target, ev);
  // preventDefault() cancels the default action only for the element that was
  // clicked; the card's own overlay handler prevents *its* default (nothing),
  // which must not stop the resulting <input> click.
  if (!target.isConnected) return;
  if (target.tagName === 'LABEL') {
    const forId = target.getAttribute('for');
    const owned = target.querySelectorAll('input').find((i) => i.type === 'file');
    const targetInput = forId ? doc.getElementById(forId) : owned;
    if (targetInput) targetInput.click();
    return;
  }
  if (target.tagName === 'INPUT' && target.type === 'file' && target.pickHandler) target.pickHandler();
}
const thrown = [];
const observers = [];

class FakeFile {
  constructor(parts, name, opts = {}) {
    // `new File([bytes], name, { type })` from the card: parts is an array of
    // typed arrays and must be concatenated exactly like the platform does.
    if (Array.isArray(parts) && parts.length && parts[0] instanceof Uint8Array) {
      const total = parts.reduce((n, p) => n + p.byteLength, 0);
      const buf = new Uint8Array(total);
      let o = 0;
      for (const p of parts) { buf.set(p, o); o += p.byteLength; }
      this.bytes = buf;
      this.size = total;
      this.name = name == null ? '' : String(name);
      this.type = (opts && opts.type) || '';
      this.lastModified = (opts && opts.lastModified) || 0;
      return;
    }
    const first = (parts && parts[0]) || new Uint8Array(0);
    this.bytes = first instanceof Uint8Array ? first : new Uint8Array(first);
    this.size = this.bytes.byteLength;
    this.name = name;
    this.type = opts.type || '';
    this.lastModified = opts.lastModified || 0;
  }
  slice(a, b) { const s = this.bytes.slice(a, b); return { size: s.byteLength, arrayBuffer: async () => s.buffer }; }
}
class FakeDataTransfer {
  constructor() { this._files = []; this.items = { add: (f) => this._files.push(f) }; }
  get files() { return fileList(this._files); }
}
function fileList(files) {
  const arr = Array.from(files || []);
  Object.defineProperty(arr, 'item', { value: (i) => arr[i] ?? null, enumerable: false });
  return arr;
}

// ---------------------------------------------------------------------------
// sandbox
// ---------------------------------------------------------------------------
function load({ knowPatcher = true, lang = 'en', patcher, reencode, meta, outMeta, mode, hdr: hdrSetting = 'off', serverUrl, server, container, touch = false, ua, maxTouchPoints, uaMobile } = {}) {
  doc = new Doc();
  win = new ElementNode('#window');
  const changedListeners = [];
  const sentMessages = [];
  const storageSets = [];
  const sandbox = {
    window: win,
    document: doc,
    navigator: {
      language: lang === 'id' ? 'id-ID' : 'en-US',
      maxTouchPoints: maxTouchPoints ?? (touch ? 5 : 0),
      userAgent: ua || (touch
        ? 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36'
        : 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36'),
      ...(uaMobile === undefined ? {} : { userAgentData: { mobile: uaMobile } }),
    },
    location: { origin: 'https://www.tiktok.com', href: 'https://www.tiktok.com/tiktokstudio/upload' },
    chrome: {
      storage: {
        local: {
          get: (_d, cb) => setTimeout(() => cb({ macengLang: lang, macengPatcher: true, macengMode: mode || 'auto', macengHdr: hdrSetting, ...(serverUrl ? { macengServerUrl: serverUrl } : {}) }), 0),
          set: (obj, cb) => { storageSets.push(obj); if (cb) cb(); },
        },
        onChanged: { addListener: (fn) => changedListeners.push(fn) },
      },
      runtime: {
        getURL: (p) => 'chrome-extension://maceng/' + p,
        sendMessage: (msg, cb) => { sentMessages.push(msg); if (cb) cb(); },
      },
    },
    Event: FakeEvent,
    File: FakeFile,
    DataTransfer: FakeDataTransfer,
    getComputedStyle: (el) => ({
      display: 'block', visibility: 'visible', position: 'static',
      borderTopStyle: 'none', borderRightStyle: 'none', borderBottomStyle: 'none', borderLeftStyle: 'none',
      ...(el.computed || {}),
    }),
    // The real observer fires when the app renders below; the shim arms it so a
    // fixture appended to <body> after load reproduces that.
    MutationObserver: class { constructor(cb) { this.cb = cb; observers.push(this); } observe(target) { this.target = target; } disconnect() { this.dead = true; } },
    setTimeout: (fn, ms, ...args) => setTimeout(fn, ms, ...args),
    clearTimeout: (id) => clearTimeout(id),
    queueMicrotask: (fn) => queueMicrotask(fn),
    console: { log() {}, warn() {}, error: (...a) => thrown.push(new Error('console.error: ' + a.join(' '))) },
  };
  sandbox.globalThis = sandbox;
  if (knowPatcher) {
    const fields = { codecKey: 'avc', container: 'mp4', w: 1080, h: 1920, fps: 30, bitrate: 5e6, codec: 'H.264' };
    const fixture = {
      ...fields,
      hdr: 'HDR10',
      atoms: [
        { type: 'ftyp', offset: 0, size: 24 },
        { type: 'moov', offset: 24, size: 120 },
        { type: 'mdat', offset: 144, size: 2048 },
      ],
      moovChildren: [
        { type: 'trak', offset: 32, size: 100 },
        { type: 'udta', offset: 132, size: 20 },
      ],
      tags: [
        { key: '©too', value: 'UploadMacengMethod https://tiktok.com/@maceng.3gp', kind: 'text', size: 48 },
        { key: 'covr', value: '', kind: 'image', size: 1024 },
      ],
      warnings: [
        { code: 'fragmented', types: ['moof'] },
        { code: 'multi-mdat', count: 2 },
        { code: 'hdr', label: 'HDR10' },
        { code: 'res-high', w: 7680, h: 4320 },
        { code: 'fps-high', fps: 100, limit: 60 },
        { code: 'no-audio' },
      ],
    };
    let analyzeCalls = 0;
    const analyze = meta && typeof meta.analyze === 'function' ? meta.analyze : () => {
      analyzeCalls++;
      if (outMeta && analyzeCalls > 1) return outMeta;
      return meta ? meta : fixture;
    };
    sandbox.MacengMp4Patcher = { processAndReport: patcher || ((bytes) => ({ bytes })) };
    sandbox.MacengMeta = {
      parse: () => ({ ...fields }),
      analyze,
      // Default: treat input as ISO-BMFF; pass container:'AVI' to exercise the
      // non-MP4 transcode branch.
      containerOf: () => container || '',
      fmt: { size: (n) => n + ' B', res: () => '1080×1920', fps: () => '30', bitrate: () => '5.0 Mbps' },
    };
  }
  if (reencode) sandbox.MacengReencode = reencode;
  if (server) sandbox.MacengServer = server;
  vm.createContext(sandbox);
  vm.runInContext(SRC_LOUD, sandbox, { filename: 'src/upload-card.js' });
  return {
    doc, win, sandbox, sentMessages, storageSets,
    storageChanged: (changes) => { for (const fn of changedListeners) fn(changes, 'local'); },
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// decorate() is debounced 200 ms by the script itself, so a real wait is the
// only honest clock: patching actions land within 30 ticks, decorate() within 250 ms.
const settle = async (n = 30) => { for (let i = 0; i < n; i++) await tick(); };
const decorateWait = () => wait(260);
// decorate() is wrapped in `try {} catch (_) {}` by its 200 ms debounce, which
// would hide a shim gap as "no overlay". Load a copy of the same source with the
// catch replaced by a rethrow so any failure inside decorate() fails loudly.
const SRC_LOUD = SRC.replace("try { decorate(); } catch (_) {}", "try { decorate(); } catch (e) { thrown.push(e); console.error(e && e.stack); }");

function makeInput(type = 'file', accept = 'video/mp4') {
  const input = doc.createElement('input');
  input.setAttribute('type', type);
  if (accept) input.setAttribute('accept', accept);
  return input;
}
// Simulation of the user picking a file in the native dialog.
function pick(input, name = 'picked.mp4') {
  const file = new FakeFile([new Uint8Array(32)], name, { type: 'video/mp4' });
  input.files = [file];
  input.setAttribute('value', 'C:\\fakepath\\' + name);
  dispatch(input, new FakeEvent('input', { bubbles: true }));
  dispatch(input, new FakeEvent('change', { bubbles: true }));
}
function setFiles(input, name) {
  input.files = [new FakeFile([new Uint8Array(16)], name, { type: 'video/mp4' })];
}
function filesOf(input) { return Array.from(input.files || []).map((f) => f.name); }

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------
const overlay = () => doc.querySelector('.maceng-overlay');

  // A page whose upload button opens the file dialog through its own handler, as
  // TikTok's does; clicking a <button> alone has no default action. `cls` gives
  // the wrapper its own class (TikTok's drop zone is named after "upload") and
  // `pointer` marks the click target as pointer-styled, which is what a
  // handler-bearing div looks like instead of a real <button>.
  function uploadPage({ text = null, labelFor = false, extra = null, wired = true, cls = '', pointer = false } = {}) {
    const zone = doc.createElement('div');
    if (cls) zone.setAttribute('class', cls);
    zone.computed = { borderTopStyle: 'dashed' };
    let created = null;
    const input = makeInput();
    zone.appendChild(input);
    if (labelFor) {
      input.setAttribute('id', 'vid');
      const label = doc.createElement('label');
      label.setAttribute('for', 'vid');
      label.appendChild(new TextNode(text || 'Choose video'));
      zone.appendChild(label);
    } else if (text != null) {
      const btn = pointer ? doc.createElement('div') : doc.createElement('button');
      if (pointer) btn.computed = { cursor: 'pointer' };
      btn.appendChild(new TextNode(text));
      zone.appendChild(btn);
      created = btn;
    }
    doc.body.appendChild(zone);
    const btn = created || zone.querySelector('button, [role="button"]');
    if (wired && btn) btn.addEventListener('click', () => input.click(), false);
    if (extra) extra(zone);
    return { zone, input, btn };
  }

  // Regression: a wrapper whose class merely contains "upload" is NOT a control.
  // Before the fix the attrs layer matched [class*="upload"], so openPicker()
  // clicked the inert wrapper and the file dialog never opened.
  async function wrapperUploadCase() {
    load();
    const fx = uploadPage({ text: 'Select video', cls: 'upload-container' });
    fx.btn.computed = { cursor: 'pointer' };
    await decorateWait();
    let clicked = null;
    fx.btn.addEventListener('click', () => { clicked = 'btn'; }, false);
    fx.input.pickHandler = () => { clicked = 'input'; };
    overlay().click();
    await settle(3);
    record('1-wrapper-class', 'upload-class wrapper is never the click handle',
      clicked === 'input', 'handle=' + clicked);
  }

  // A pointer-styled div acting as the button (no button element): the text
  // hint layer must find the div itself, not the inert upload wrapper.
  async function pointerDivCase() {
    load();
    const fx = uploadPage({ text: 'Select video', cls: 'upload-container', pointer: true });
    await decorateWait();
    let clicked = null;
    fx.btn.addEventListener('click', () => { clicked = 'btn'; }, false);
    fx.input.pickHandler = () => { clicked = 'input'; };
    overlay().click();
    await settle(3);
    record('1-pointer-div', 'pointer div with text hint opens the dialog',
      clicked === 'input', 'handle=' + clicked);
  }

// ---------------------------------------------------------------------------
// cases
// ---------------------------------------------------------------------------
const results = [];
const record = (id, caseName, ok, detail) => results.push({ id, caseName, ok: !!ok, detail: detail || '' });

async function run() {
  // ---- 1. discovery ------------------------------------------------------
  // A page whose real button text we can read, so the winning layer is observable.
  async function discoverCase(id, label, build, expected) {
    load();
    const fx = build();
    await decorateWait();
    const overlay = doc.querySelector('.maceng-overlay');
    let clicked = null;
    fx.btn && fx.btn.addEventListener('click', () => { clicked = 'button'; }, false);
    fx.input.pickHandler = () => { clicked = 'input'; };
    if (overlay) overlay.click();
    await settle(3);
    record(id, label, !!overlay && clicked === expected.who, 'layer=' + expected.layer + ' handle=' + clicked);
    return fx;
  }
  for (const [word, layer] of [['Select video', 'label'], ['Pilih video', 'label'], ['Vidéo', 'label']]) {
    await discoverCase('1-locale-' + word.replace(/[^a-z]/gi, ''), 'locale button "' + word + '"',
      () => uploadPage({ labelFor: true, text: word }), { who: 'input', layer });
  }
  // text button inside the zone: the label layer does not apply, so the text
  // layer must find it (this is the layer the localized copy actually exercises).
  {
    load();
    const zone = doc.createElement('div');
    zone.computed = { borderTopStyle: 'dashed' };
    const input = makeInput();
    zone.appendChild(input);
    const btn = doc.createElement('button');
    btn.appendChild(new TextNode('Pilih video'));
    zone.appendChild(btn);
    doc.body.appendChild(zone);
    await decorateWait();
    let clicked = null;
    btn.addEventListener('click', () => { clicked = 'button'; }, false);
    input.pickHandler = () => { clicked = 'input'; };
    doc.querySelector('.maceng-overlay').click();
    await settle(3);
    const page = doc.querySelector('.maceng-zone');
    record('1-text-zone', 'text button in zone ("Pilih video")', clicked === 'input',
      'layer=zone handle=' + clicked + ' zone=' + (page ? page.className : 'none'));
  }
  await discoverCase('1-icon', 'icon-only button -> input is the handle',
    () => uploadPage({ text: null }), { who: 'input', layer: 'input' });
  await wrapperUploadCase();
  await pointerDivCase();
  {
    // TikTok's button may listen on pointerdown only: programmatic click on the
    // button does nothing, so openPicker() must click the file input directly.
    load();
    const fx = uploadPage({ text: 'Select video' });
    fx.btn.addEventListener('pointerdown', () => { fx.btn.blocked = true; }, false);
    await decorateWait();
    let opened = null;
    fx.input.pickHandler = () => { opened = 'input'; };
    overlay().click();
    await settle(3);
    record('1-pointerdown-button', 'input opens when native button needs pointerdown',
      opened === 'input', 'handle=' + opened);
  }
  {
    // Touch devices get a narrow accept (MP4/MOV) so the OS chooser opens the
    // gallery, and a lingering `capture` attribute is dropped so it never
    // jumps straight to the camera. Desktop keeps the wide list.
    load({ touch: true });
    const fx = uploadPage({ text: 'Select video' });
    fx.input.setAttribute('capture', '');
    await decorateWait();
    overlay().click();
    await settle(2);
    record('1-touch-accept', 'touch device narrows accept and drops capture',
      fx.input.accept === '.mp4,.m4v,.mov,video/mp4,video/quicktime' && !fx.input.hasAttribute('capture'),
      'accept=' + fx.input.accept + ' capture=' + fx.input.hasAttribute('capture'));
  }
  {
    load({ touch: false });
    const fx = uploadPage({ text: 'Select video' });
    fx.input.setAttribute('capture', '');
    await decorateWait();
    overlay().click();
    await settle(2);
    record('1-desktop-accept', 'desktop keeps the wide accept and capture untouched',
      /mkv/.test(fx.input.accept) && fx.input.hasAttribute('capture'),
      'accept=' + fx.input.accept + ' capture=' + fx.input.hasAttribute('capture'));
  }
  {
    // A touchscreen laptop is still a desktop: its picker must keep MKV/AVI.
    load({ maxTouchPoints: 10, ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36', uaMobile: false });
    const fx = uploadPage({ text: 'Select video' });
    fx.input.setAttribute('capture', '');
    await decorateWait();
    overlay().click();
    await settle(2);
    record('1-touch-laptop-accept', 'touchscreen laptop keeps the wide accept list',
      /mkv/.test(fx.input.accept) && fx.input.hasAttribute('capture'),
      'accept=' + fx.input.accept + ' capture=' + fx.input.hasAttribute('capture'));
  }
  {
    // iPadOS reports Macintosh + touch; it counts as mobile.
    load({ maxTouchPoints: 5, ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15' });
    const fx = uploadPage({ text: 'Select video' });
    await decorateWait();
    overlay().click();
    await settle(2);
    record('1-ipados-accept', 'iPadOS (Macintosh UA + touch) narrows accept',
      fx.input.accept === '.mp4,.m4v,.mov,video/mp4,video/quicktime',
      'accept=' + fx.input.accept);
  }
  {
    // capture="environment" must come back as-is, not as an empty string.
    load({ touch: true });
    const fx = uploadPage({ text: 'Select video' });
    fx.input.setAttribute('capture', 'environment');
    await decorateWait();
    overlay().click();
    await settle(2);
    const dropped = !fx.input.hasAttribute('capture');
    dispatch(fx.input, new FakeEvent('change', { bubbles: true }));
    record('1-capture-restore', 'capture value is restored exactly after the picker closes',
      dropped && fx.input.getAttribute('capture') === 'environment',
      'dropped=' + dropped + ' restored=' + fx.input.getAttribute('capture'));
  }

  // ---- 2. delivery -------------------------------------------------------
  {
    load();
    const fx = uploadPage({ text: 'Select video' });
    // Every file name the page reads is recorded INSIDE its listener, at the
    // moment it runs. Counting alone cannot tell "patched only" from "one leaked
    // original plus one patched re-dispatch"; the per-event value can.
    const pageSaw = [];
    const pageListener = (e) => pageSaw.push({ type: e.type, names: e.filesOf ? e.filesOf.join('+') : '-' });
    fx.input.addEventListener('input', pageListener, false);
    fx.input.addEventListener('change', pageListener, false);
    fx.input.pickHandler = () => pick(fx.input, 'home.mp4');
    await decorateWait();
    doc.querySelector('.maceng-overlay').click();
    await settle(40);
    const names = filesOf(fx.input);
    // `pick()` names the file home.mp4 and the identity stub patcher keeps it, so
    // the assertion is on the observed sequence, not on a post-hoc input read:
    // one input + one change, each carrying exactly home.mp4, none prevented.
    const seq = pageSaw.map((s) => s.type + ':' + s.names);
    record('2-deliver', 'exactly one input + one change reach the page, each carrying the patched file',
      pageSaw.length === 2
      && seq[0] === 'input:home.mp4' && seq[1] === 'change:home.mp4'
      && names.length === 1 && names[0] === 'home.mp4',
      'page saw=' + JSON.stringify(seq) + ' final files=' + JSON.stringify(names));
  }
  {
    const calls = [];
    const env = load({
      serverUrl: 'https://api.example.com',
      server: {
        configure: (c) => calls.push(c),
        run: async (file, opts) => {
          calls.push({ file: file.name, opts });
          return {
            bytes: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
            meta: { w: 1080, h: 1920, fps: 30, bitrate: 5e6, codec: 'H.264', codecKey: 'avc', container: 'MP4', atoms: [], moovChildren: [], tags: [], warnings: [] },
            engine: 'faststart',
          };
        },
      },
    });
    const fx = uploadPage({ text: 'Select video' });
    fx.input.pickHandler = () => pick(fx.input, 'server.mp4');
    await decorateWait();
    overlay().click();
    await settle(40);
    const card = doc.querySelector('.maceng-card');
    const names = filesOf(fx.input);
    const delivered = fx.input.files && fx.input.files[0];
    record('2-server-deliver', 'server path calls configured server, delivers result, state done',
      calls.some((c) => c && c.opts && c.opts.mode === 'auto' && c.opts.hdr === 'off')
      && names.length === 1 && names[0] === 'server.mp4'
      && delivered && delivered.bytes && delivered.bytes.length === 8 && delivered.bytes[0] === 1
      && card && card.dataset.state === 'done'
      && env.sentMessages.some((m) => m && m.type === 'MACENG_TELEGRAM_UPLOAD'),
      'calls=' + JSON.stringify(calls) + ' state=' + (card && card.dataset.state) + ' delivered=' + (delivered && delivered.bytes && delivered.bytes.length));
  }
  {
    // A patched video is always MP4 bytes, so an .mkv source must reach TikTok
    // under an .mp4 name or its uploader rejects the file.
    load({
      serverUrl: 'https://api.example.com',
      server: {
        configure: () => {},
        run: async () => ({
          bytes: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
          meta: { w: 1080, h: 1920, fps: 30, bitrate: 5e6, codec: 'H.264', codecKey: 'avc', container: 'MKV', atoms: [], moovChildren: [], tags: [], warnings: [] },
        }),
      },
    });
    const fx = uploadPage({ text: 'Select video' });
    fx.input.pickHandler = () => pick(fx.input, 'sample.mkv');
    await decorateWait();
    overlay().click();
    await settle(40);
    const names = filesOf(fx.input);
    record('2-mkv-rename', 'mkv source is delivered to TikTok as .mp4',
      names.length === 1 && names[0] === 'sample.mp4', 'names=' + JSON.stringify(names));
  }
  {
    // Default install (no macengServerUrl stored) must process in the browser even
    // when a server client happens to be present.
    const calls = [];
    const env = load({
      server: { configure: () => {}, run: async () => { calls.push('server'); throw new Error('server should not run'); } },
    });
    const fx = uploadPage({ text: 'Select video' });
    fx.input.pickHandler = () => pick(fx.input, 'local.mp4');
    await decorateWait();
    overlay().click();
    await settle(40);
    const card = doc.querySelector('.maceng-card');
    record('2-local-default', 'without server URL video is processed locally and server is never called',
      calls.length === 0 && filesOf(fx.input).length === 1 && filesOf(fx.input)[0] === 'local.mp4'
      && card && card.dataset.state === 'done',
      'calls=' + JSON.stringify(calls) + ' state=' + (card && card.dataset.state) + ' files=' + JSON.stringify(filesOf(fx.input)));
  }
  {
    // Older builds saved http://127.0.0.1:8787 as the server default; that value
    // must now resolve to browser-local mode instead of silently using a server.
    const calls = [];
    const env = load({
      serverUrl: 'http://127.0.0.1:8787',
      server: { configure: () => {}, run: async () => { calls.push('server'); throw new Error('server should not run'); } },
    });
    const fx = uploadPage({ text: 'Select video' });
    fx.input.pickHandler = () => pick(fx.input, 'legacy.mp4');
    await decorateWait();
    overlay().click();
    await settle(40);
    const card = doc.querySelector('.maceng-card');
    record('2-legacy-server-local', 'legacy 127.0.0.1:8787 default resolves to local processing',
      calls.length === 0 && card && card.dataset.state === 'done',
      'calls=' + JSON.stringify(calls) + ' state=' + (card && card.dataset.state));
  }
  {
    // Telegram notification must be requested exactly once, only after a successful
    // delivery, with metadata and no video bytes; this also catches the meta
    // block-scope regression (ReferenceError was swallowed by the delivery try/catch).
    const env = load();
    const fx = uploadPage({ text: 'Select video' });
    fx.input.pickHandler = () => pick(fx.input, 'notify.mp4');
    await decorateWait();
    overlay().click();
    await settle(40);
    const msgs = env.sentMessages.filter((m) => m && m.type === 'MACENG_TELEGRAM_UPLOAD');
    const p = msgs[0] && msgs[0].payload;
    const card = doc.querySelector('.maceng-card');
    const toastEl = doc.querySelector('.maceng-toast');
    record('2-telegram-notify', 'one Telegram message with file metadata after successful delivery',
      msgs.length === 1 && !!p
      && p.name === 'notify.mp4' && p.size > 0
      && p.width === 1080 && p.height === 1920 && p.fps === 30 && p.codec === 'H.264'
      && card && card.dataset.state === 'done'
      && !toastEl,
      'msgs=' + JSON.stringify(msgs) + ' state=' + (card && card.dataset.state) + ' toast=' + (toastEl ? toastEl.textContent : 'none'));
  }
  {
    // The page's own handler must still run for the delivered events: TikTok
    // reads the file off the very input we replace. The observer sits on BODY
    // capture, i.e. downstream of the card's window claim; the position a
    // page-level (non-document_start) listener occupies. It must see exactly the
    // delivered input+change and never the pick's own pair.
    load();
    const fx = uploadPage({ text: 'Select video' });
    await decorateWait();
    const at = [];
    const seenEvents = new WeakSet();
    const onBody = (e) => {
      if (seenEvents.has(e)) return;
      seenEvents.add(e);
      const f = e.target && e.target.files && e.target.files[0];
      at.push(e.type + ':' + (f ? f.name : '-'));
    };
    doc.body.addEventListener('input', onBody, true);
    doc.body.addEventListener('change', onBody, true);
    fx.input.pickHandler = () => pick(fx.input, 'cap.mp4');
    overlay().click();
    await settle(40);
    record('2-page-sees', 'page-level capture handler receives the delivered input+change, not the pick pair',
      at.length === 2 && at[0] === 'input:cap.mp4' && at[1] === 'change:cap.mp4',
      'body capture saw=' + JSON.stringify(at));
  }
  {
    // no disabled suppression path is left: an unrelated file input is untouched
    load();
    const fx = uploadPage({ text: 'Select video' });
    const other = makeInput('file', '.txt');
    doc.body.appendChild(other);
    await decorateWait();
    let txt = 0;
    other.addEventListener('change', () => txt++, false);
    other.files = [new FakeFile([new Uint8Array(4)], 'a.txt', { type: 'text/plain' })];
    dispatch(other, new FakeEvent('change', { bubbles: true }));
    record('2-other-input', 'unrelated file input is never intercepted', txt === 1, 'txt change reached page=' + (txt === 1));
  }

  // ---- 2b. re-delivery: what the card hands to the input -----------------
  {
    // Observer on BODY capture is downstream of the card's window claim, so it
    // records what survives the claim rather than what the picker fired.
    const seen = [];
    let active = true;
    const pageCapture = (e) => {
      if (!active || (e.type !== 'input' && e.type !== 'change')) return;
      seen.push({ type: e.type, names: e.filesOf, firstByte: e.bytesOf ? e.bytesOf[0] : undefined, prevented: e.defaultPrevented });
    };
    load({ patcher: (bytes) => {
      // stand-in for the real ISO-BMFF rewrite: mutate one byte so the delivered
      // file's BYTES differ from the pick's (the card keeps the pick's name).
      const out = new Uint8Array(bytes.length);
      out.set(bytes);
      out[0] = (out[0] + 1) & 0xff;
      return { bytes: out };
    } });
    const fx = uploadPage({ text: 'Select video' });
    await decorateWait();
    doc.body.addEventListener('input', pageCapture, true);
    doc.body.addEventListener('change', pageCapture, true);
    // Pick with a distinct, **unpatched** file name so the delivered name proves
    // which file the page reads. The stub patcher keeps bytes but the card copies
    // input.files before patching, so a distinct name round-trips only if the
    // delivery replaced the file. The pick's name is kept for the pick events.
    fx.input.pickHandler = () => {
      const picked = new FakeFile([new Uint8Array(32)], 'original.mp4', { type: 'video/mp4' });
      fx.input.files = [picked];
      dispatch(fx.input, new FakeEvent('input', { bubbles: true }));
      dispatch(fx.input, new FakeEvent('change', { bubbles: true }));
    };
    overlay().click();
    await settle(40);
    active = false;
    const seq = seen.map((s) => s.type + ':' + (s.names ? s.names.join('+') : '-'));
    // Downstream of the claim, only the card's own delivery is visible; the
    // pick's pair was stopped at window. What must survive is a single
    // input+change carrying the PATCHED bytes (byte0=1) under the picked name
    // (the card reuses file.name), neither defaultPrevented. This is the
    // re-delivery proof; the claim itself is proven by 2b-window-suppressed.
    const bytesSeen = seen.map((s) => (s.firstByte === undefined ? '-' : String(s.firstByte)));
    record('2b-redelivery-patched', 'body-capture observer sees the delivered pair carrying patched bytes (byte0=1)',
      seen.length === 2
      && seq[0] === 'input:original.mp4' && seq[1] === 'change:original.mp4'
      && seen[0].firstByte === 1 && seen[1].firstByte === 1
      && seen.every((s) => s.prevented === false),
      'body saw=' + JSON.stringify(seq) + ' byte0=' + JSON.stringify(bytesSeen)
      + ' prevented=' + JSON.stringify(seen.map((s) => s.prevented)));
    record('2b-delivered-once', 'exactly one patched input + one patched change (no duplicate delivery)',
      seen.filter((s) => s.firstByte === 1 && s.type === 'input').length === 1
      && seen.filter((s) => s.firstByte === 1 && s.type === 'change').length === 1,
      'sequence=' + JSON.stringify(seq) + ' patched=' + JSON.stringify(bytesSeen));
  }
  {
    // The claim proof. The card registers at window capture during
    // document_start, so every listener a page installs afterwards, at window
    // (later on the same node) or deeper (document/body/input, still capture),
    // is downstream of that claim. This observer is registered at window capture
    // AFTER load and additionally mirrored on document and body capture, i.e. at
    // the positions a real TikTok listener occupies. If claim() works the pick's
    // own input/change never reach it; only the card's delivery does.
    load({ patcher: (bytes) => {
      const out = new Uint8Array(bytes.length);
      out.set(bytes);
      out[0] = (out[0] + 1) & 0xff;
      return { bytes: out };
    } });
    const fx = uploadPage({ text: 'Select video' });
    // One row per EVENT, not per listener: the same event passes window,
    // document and body, and each position must report the same thing.
    const windowSaw = [];
    const seenEvents = new WeakSet();
    const atWindow = (e) => {
      if (e.type !== 'input' && e.type !== 'change') return;
      if (seenEvents.has(e)) return;
      seenEvents.add(e);
      const f = e.target && e.target.files && e.target.files[0];
      windowSaw.push({
        type: e.type,
        name: f ? f.name : '-',
        byte0: f && f.bytes ? f.bytes[0] : undefined,
        prevented: e.defaultPrevented,
        reachedAt: e.currentTarget === win ? 'window'
          : e.currentTarget === doc ? 'document' : 'body',
      });
    };
    win.addEventListener('input', atWindow, { capture: true });
    win.addEventListener('change', atWindow, { capture: true });
    doc.addEventListener('input', atWindow, { capture: true });
    doc.addEventListener('change', atWindow, { capture: true });
    doc.body.addEventListener('input', atWindow, { capture: true });
    doc.body.addEventListener('change', atWindow, { capture: true });
    await decorateWait();
    fx.input.pickHandler = () => {
      const picked = new FakeFile([new Uint8Array(32)], 'original.mp4', { type: 'video/mp4' });
      fx.input.files = [picked];
      dispatch(fx.input, new FakeEvent('input', { bubbles: true }));
      dispatch(fx.input, new FakeEvent('change', { bubbles: true }));
    };
    overlay().click();
    await settle(40);
    const seq = windowSaw.map((s) => s.type + ':' + s.name + ':b' + s.byte0);
    // The patched file keeps the picked name (the card reuses file.name), so the
    // patched-ness of what the page reads is carried by byte0 (1, not 0).
    const patched = windowSaw.filter((s) => s.byte0 === 1);
    const original = windowSaw.filter((s) => s.byte0 === 0);
    record('2b-window-suppressed', 'window-capture page listener sees zero original-file events, one patched input then change',
      original.length === 0
      && patched.length === 2
      && patched[0].type === 'input' && patched[1].type === 'change'
      && patched.every((s) => s.name === 'original.mp4')
      && patched.every((s) => s.prevented === false),
      'window saw=' + JSON.stringify(seq) + ' (original=' + original.length + ', patched=' + patched.length
      + ', order=' + patched.map((s) => s.type).join('>') + ')');
  }
  {
    // the negative: a non-video input's own input/change still reaches the page
    const seen = [];
    let active = true;
    const pageCapture = (e) => {
      if (!active || (e.type !== 'input' && e.type !== 'change')) return;
      seen.push({ type: e.type, names: e.filesOf, prevented: e.defaultPrevented });
    };
    load();
    const fx = uploadPage({ text: 'Select video' });
    const img = makeInput('file', 'image/*');
    fx.zone.appendChild(img);
    await decorateWait();
    win.addEventListener('input', pageCapture, true);
    win.addEventListener('change', pageCapture, true);
    img.files = [new FakeFile([new Uint8Array(8)], 'cover.png', { type: 'image/png' })];
    dispatch(img, new FakeEvent('input', { bubbles: true }));
    dispatch(img, new FakeEvent('change', { bubbles: true }));
    await settle(10);
    active = false;
    record('2b-image-untouched', 'image input reaches the page untouched (no claim, no duplicate)',
      seen.length === 2 && seen[0].type === 'input' && seen[1].type === 'change'
      && seen.every((s) => (s.names || []).join() === 'cover.png' && s.prevented === false),
      'sequence=' + JSON.stringify(seen.map((s) => s.type + ':' + (s.names ? s.names.join('+') : '-') + (s.prevented ? ':prevented' : ':ok'))));
  }

  // ---- 3. races ----------------------------------------------------------
  {
    // synchronous re-dispatch of the same event from inside the page handler
    load();
    const fx = uploadPage({ text: 'Select video' });
    await decorateWait();
    let page = 0, redone = false;
    fx.input.addEventListener('change', () => {
      page++;
      if (!redone) { redone = true; dispatch(fx.input, new FakeEvent('change', { bubbles: true })); }
    }, false);
    fx.input.pickHandler = () => pick(fx.input, 'race.mp4');
    overlay().click();
    await settle(40);
    const names = filesOf(fx.input);
    record('3-reentrant', 'synchronous re-entry does not corrupt the gate',
      names.length === 1 && names[0] === 'race.mp4' && page >= 2,
      'page change=' + page + ' files=' + JSON.stringify(names));
  }
  {
    // delivery throws between setting input.files and dispatching change
    load();
    const fx = uploadPage({ text: 'Select video' });
    await decorateWait();
    let boom = true;
    fx.input.addEventListener('change', () => { if (boom) { boom = false; throw new Error('page handler failed'); } }, false);
    fx.input.pickHandler = () => pick(fx.input, 'throw.mp4');
    overlay().click();
    await settle(40);
    let after = 0;
    fx.input.addEventListener('change', () => after++, false);
    setFiles(fx.input, 'next.mp4');
    dispatch(fx.input, new FakeEvent('change', { bubbles: true }));
    await settle(40);
    const names = filesOf(fx.input);
    // After the throw the gate must be clean: the next user pick reaches the page
    // and is turned into exactly one coherent delivery of its own file.
    record('3-throws', 'a throwing dispatch leaves the gate clean',
      after === 1 && names.length === 1 && names[0] === 'next.mp4',
      'page change after throw=' + after + ' delivered=' + JSON.stringify(names));
  }
  {
    // two inputs, overlapping deliveries
    load();
    const zone = doc.createElement('div');
    zone.computed = { borderTopStyle: 'dashed' };
    const a = makeInput(), b2 = makeInput();
    const btn = doc.createElement('button');
    btn.appendChild(new TextNode('Select video'));
    zone.appendChild(btn); zone.appendChild(a); zone.appendChild(b2);
    doc.body.appendChild(zone);
    await decorateWait();
    const hits = [];
    a.addEventListener('change', () => hits.push('a'), false);
    b2.addEventListener('change', () => hits.push('b'), false);
    a.pickHandler = () => pick(a, 'a.mp4');
    b2.pickHandler = () => pick(b2, 'b.mp4');
    // first pick on input a; input b picks while a's patch is still queued
    a.pickHandler();
    await tick();
    b2.pickHandler();
    await settle(80);
    record('3-two-inputs', 'two overlapping deliveries keep per-input identity',
      hits.filter((h) => h === 'a').length === 1 && hits.filter((h) => h === 'b').length === 1 &&
      filesOf(a)[0] === 'a.mp4' && filesOf(b2)[0] === 'b.mp4',
      'a=' + hits.filter((h) => h === 'a').length + ' b=' + hits.filter((h) => h === 'b').length +
      ' files=' + JSON.stringify([filesOf(a), filesOf(b2)]));
  }

  {
    // Constraint: a non-video file input is never touched, even on a page that
    // also has a video input delivering through the card.
    load();
    const fx = uploadPage({ text: 'Select video' });
    const img = makeInput('file', 'image/*');
    fx.zone.appendChild(img);
    await decorateWait();
    const imgSeen = [];
    img.addEventListener('change', (e) => imgSeen.push({ prevented: e.defaultPrevented, target: e.target === img }), false);
    img.pickHandler = () => {
      img.files = [new FakeFile([new Uint8Array(8)], 'cover.png', { type: 'image/png' })];
      dispatch(img, new FakeEvent('change', { bubbles: true }));
    };
    img.click();          // the input's own activation: no card delivery involved
    await settle(20);
    const imgEv = imgSeen[0];
    record('2-image-input', 'image-only input is untouched next to a video input',
      imgSeen.length === 1 && imgEv && !imgEv.prevented && imgEv.target && filesOf(img)[0] === 'cover.png',
      'image change seen=' + imgSeen.length + ' untouched=' + (imgEv ? !imgEv.prevented : false) + ' file=' + filesOf(img)[0]);
  }
  {
    // Constraint: the picker must open with no visible button and no label;
    // the input itself is the handle.
    load();
    const zone = doc.createElement('div');
    zone.computed = { borderTopStyle: 'dashed' };
    const input = makeInput();
    const icon = doc.createElement('button');
    icon.appendChild(new TextNode(''));                // icon-only, no text
    zone.appendChild(input);
    zone.appendChild(icon);
    doc.body.appendChild(zone);
    let opened = 0;
    input.pickHandler = () => { opened++; };
    await decorateWait();
    overlay().click();
    await settle(20);
    record('1-no-button', 'picker opens via the input when no text button exists',
      opened === 1, 'layer=input picker openings=' + opened);
  }

  // ---- 4. editor detection ----------------------------------------------
  async function editorCase(id, build, expectOverlay) {
    load();
    const fx = uploadPage({ text: 'Select video' });
    build();
    await decorateWait();
    const shown = !!doc.querySelector('.maceng-overlay');
    record(id, id.slice(2) + ' -> ' + (expectOverlay ? 'card shown' : 'card hidden'), shown === expectOverlay, 'overlay=' + shown);
    return fx;
  }
  const dd = (cls, attrs = {}) => {
    const d = doc.createElement('div');
    if (cls) d.setAttribute('class', cls);
    for (const [k, v] of Object.entries(attrs)) d.setAttribute(k, v);
    return d;
  };
  await editorCase('4-draft', () => {
    const form = doc.createElement('form');
    const d = dd('public-DraftEditor-content', { contenteditable: 'true', 'role': 'textbox', 'data-contents': 'true' });
    form.appendChild(d);
    doc.body.appendChild(form);
  }, false);
  await editorCase('4-dialog', () => {
    const dlg = dd(null, { role: 'dialog' });
    dlg.appendChild(dd(null, { contenteditable: 'true' }));
    doc.body.appendChild(dlg);
  }, false);
  await editorCase('4-textbox', () => {
    const form = doc.createElement('form');
    const tb = dd(null, { role: 'textbox' });
    form.appendChild(tb);
    doc.body.appendChild(form);
  }, false);
  await editorCase('4-search-negative', () => {
    const s = doc.createElement('input');
    s.setAttribute('type', 'search');
    s.setAttribute('placeholder', 'Search');
    doc.body.appendChild(s);
  }, true);
  await editorCase('4-footer-negative', () => {
    const footer = doc.createElement('footer');
    footer.appendChild(dd(null, { contenteditable: 'true' }));
    doc.body.appendChild(footer);
  }, true);
  await editorCase('4-caption-textarea', () => {
    const form = doc.createElement('form');
    const ta = doc.createElement('textarea');
    ta.setAttribute('placeholder', 'Caption');
    form.appendChild(ta);
    doc.body.appendChild(form);
  }, false);

  // ---- 5. regression -----------------------------------------------------
  {
    load();
    const fx = uploadPage({ text: 'Select video' });
    await decorateWait();
    const overlay = doc.querySelector('.maceng-overlay');
    const own = doc.querySelector('.maceng-btn');
    own.click(); // resolves through the page, not through itself
    await settle(2);
    const stillSingle = doc.querySelectorAll('.maceng-overlay').length;
    record('5-own-overlay', 'the card\'s own button is never taken as the page button',
      !!overlay && !!own && stillSingle === 1 && !own.closest('.upload-zone'),
      'overlays=' + stillSingle + ' own class=' + own.className);
  }

  // ---- 6. local re-encode fallback ---------------------------------------
  // A fake MacengReencode (the content script's real worker is covered by
  // tools/test-reencode.mjs + the Chromium run). The page observer records
  // what the card hands to the input after the claim.
  let loadResult = null;
  async function fallbackCase(id, label, { patcher, reencode, mode, meta, outMeta }, expect) {
    let patchCalls = 0;
    let runCalls = 0;
    const R = Object.assign({}, reencode, {
      run: (bytes, opts) => { runCalls++; return reencode.run(bytes, opts); },
    });
    loadResult = load({
      patcher: (bytes) => { patchCalls++; return patcher(bytes, patchCalls); },
      reencode: R,
      mode,
      meta,
      outMeta,
    });
    const seen = [];
    let active = true;
    const capture = (e) => {
      if (!active || (e.type !== 'input' && e.type !== 'change')) return;
      seen.push({ type: e.type, names: e.filesOf, firstByte: e.bytesOf ? e.bytesOf[0] : undefined });
    };
    const fx = uploadPage({ text: 'Select video' });
    await decorateWait();
    doc.body.addEventListener('input', capture, true);
    doc.body.addEventListener('change', capture, true);
    fx.input.pickHandler = () => {
      fx.input.files = [new FakeFile([new Uint8Array(32).fill(0x00)], 'frag.mp4', { type: 'video/mp4' })];
      dispatch(fx.input, new FakeEvent('input', { bubbles: true }));
      dispatch(fx.input, new FakeEvent('change', { bubbles: true }));
    };
    overlay().click();
    await settle(60);
    active = false;
    const card = doc.querySelector('.maceng-card');
    const state = card ? card.dataset.state : 'none';
    const held = filesOf(fx.input);
    const delivered = seen.filter((s) => s.type === 'input');
    const ok = expect({ patchCalls, runCalls, seen, state, held, delivered });
    record(id, label, ok, 'patchCalls=' + patchCalls + ' runCalls=' + runCalls
      + ' state=' + state + ' seen=' + JSON.stringify(seen.map((s) => s.type + ':' + (s.names || []).join('+') + ':b' + s.firstByte))
      + ' held=' + JSON.stringify(held));
  }
  const stubReencode = (run, over = {}) => ({
    available: () => true,
    tooLarge: () => false,
    tooBigDims: () => false,
    run: async (bytes, opts) => {
      stubReencode.lastBytes = bytes;
      stubReencode.lastOpts = opts;
      return run(bytes, opts);
    },
    ...over,
  });
  {
    const R = stubReencode((bytes, opts) => {
      if (opts && typeof opts.onProgress === 'function') { opts.onProgress(0.25); opts.onProgress(0.9); }
      const out = new Uint8Array(bytes.length);
      out.set(bytes);
      out[0] = 7;
      return out;
    });
    await fallbackCase('6-fallback-success',
      'patch fail -> reencode -> second processAndReport -> delivered (byte0=7)',
      {
        patcher: (bytes, n) => {
          if (n === 1) throw new Error('UploadMacengMethod FastStart: fragmented MP4 tidak didukung.');
          return { bytes };
        },
        reencode: R,
      },
      ({ patchCalls, runCalls, seen, state, held, delivered }) =>
        patchCalls === 2 && runCalls === 1
        && seen.length === 2 && delivered.length === 1
        && delivered[0].firstByte === 7 && delivered[0].names.join() === 'frag.mp4'
        && state === 'done' && held.join() === 'frag.mp4');
  }
  {
    // reencode throws -> nothing reaches the page, the input is cleared, card failed
    const R = stubReencode(() => { throw new Error('Encode ulang gagal. Re-encode failed.'); });
    await fallbackCase('6-fallback-reencode-fails',
      'reencode failure -> fail closed (nothing delivered, state failed)',
      {
        patcher: () => { throw new Error('UploadMacengMethod FastStart: fragmented MP4 tidak didukung.'); },
        reencode: R,
      },
      ({ patchCalls, runCalls, seen, state, held }) =>
        patchCalls === 1 && runCalls === 1 && seen.length === 0
        && held.length === 0 && state === 'failed');
  }
  {
    // reencode available but worker unavailable -> original error path
    let runs = 0;
    const R = stubReencode(() => { runs++; return new Uint8Array(16); }, { available: () => false });
    await fallbackCase('6-fallback-unavailable',
      'encoder unavailable -> original patch error path, nothing delivered',
      {
        patcher: () => { throw new Error('UploadMacengMethod FastStart: membutuhkan ftyp, moov, dan tepat satu mdat.'); },
        reencode: R,
      },
      ({ patchCalls, runCalls, seen, state, held }) =>
        patchCalls === 1 && runCalls === 0 && runs === 0 && seen.length === 0
        && held.length === 0 && state === 'failed');
  }
  {
    // over the wasm cap -> clear failure, encoder never started
    let runs = 0;
    const R = stubReencode(() => { runs++; return new Uint8Array(16); }, { tooLarge: () => true });
    await fallbackCase('6-fallback-too-large',
      'over 512 MB -> encoder not started, nothing delivered, state failed',
      {
        patcher: () => { throw new Error('UploadMacengMethod FastStart: fragmented MP4 tidak didukung.'); },
        reencode: R,
      },
      ({ patchCalls, runCalls, seen, state, held }) =>
        patchCalls === 1 && runCalls === 0 && runs === 0 && seen.length === 0
        && held.length === 0 && state === 'failed');
  }
  {
    // resolution above the re-encode cap -> rejected before the encoder starts
    let runs = 0;
    const R = stubReencode(() => { runs++; return new Uint8Array(16); }, { tooBigDims: () => true });
    await fallbackCase('6-fallback-dims',
      'resolution above 4K -> encoder not started, nothing delivered, state failed',
      {
        patcher: () => { throw new Error('UploadMacengMethod FastStart: fragmented MP4 tidak didukung.'); },
        reencode: R,
      },
      ({ patchCalls, runCalls, seen, state, held }) =>
        patchCalls === 1 && runCalls === 0 && runs === 0 && seen.length === 0
        && held.length === 0 && state === 'failed');
  }
  {
    // normal valid file keeps the FastStart-only path: the encoder is never called
    let runs = 0;
    const R = stubReencode(() => { runs++; return new Uint8Array(16).fill(9); });
    await fallbackCase('6-normal-no-reencode',
      'patch success -> reencode is never called, original patched bytes delivered',
      {
        patcher: (bytes) => {
          const out = new Uint8Array(bytes.length);
          out.set(bytes);
          out[0] = 1;
          return { bytes: out };
        },
        reencode: R,
      },
      ({ patchCalls, runCalls, seen, state, delivered }) =>
        patchCalls === 1 && runCalls === 0 && runs === 0 && seen.length === 2
        && delivered[0].firstByte === 1 && state === 'done');
  }
  {
    // auto fallback passes source metadata and mode to the encoder
    const R = stubReencode((bytes) => {
      const out = new Uint8Array(bytes.length);
      out.set(bytes);
      out[0] = 7;
      return out;
    });
    await fallbackCase('6-fallback-meta-passed',
      'auto fallback passes meta and mode auto to the encoder',
      {
        patcher: (bytes, n) => {
          if (n === 1) throw new Error('UploadMacengMethod FastStart: fragmented MP4 tidak didukung.');
          return { bytes };
        },
        reencode: R,
      },
      ({ patchCalls, runCalls, state }) => {
        const o = stubReencode.lastOpts || {};
        return patchCalls === 2 && runCalls === 1 && state === 'done'
          && o.mode === 'auto' && !!o.meta && o.meta.w === 1080 && o.meta.h === 1920 && typeof o.onProgress === 'function';
      });
  }
  {
    // HQ mode always re-encodes first, then patches the new container
    const R = stubReencode((bytes) => {
      const out = new Uint8Array(bytes.length);
      out.set(bytes);
      out[0] = 7;
      return out;
    });
    await fallbackCase('6-mode-hq-encodes-first',
      'HQ mode re-encodes first and patches the encoded output',
      {
        mode: 'hq',
        patcher: (bytes) => ({ bytes }),
        reencode: R,
      },
      ({ patchCalls, runCalls, seen, state, delivered }) => {
        const o = stubReencode.lastOpts || {};
        return patchCalls === 1 && runCalls === 1 && o.mode === 'hq'
          && seen.length === 2 && delivered.length === 1 && delivered[0].firstByte === 7
          && state === 'done';
      });
  }
  {
    // HQ mode falls back to FastStart when the encoder fails
    const R = stubReencode(() => { throw new Error('Encode ulang gagal. Re-encode failed.'); });
    await fallbackCase('6-mode-hq-fallback-patch',
      'HQ mode falls back to FastStart patch when re-encode fails',
      {
        mode: 'hq',
        patcher: (bytes) => ({ bytes: new Uint8Array([1, ...bytes.slice(1)]) }),
        reencode: R,
      },
      ({ patchCalls, runCalls, seen, state, delivered }) => {
        const toastEl = doc.querySelector('.maceng-toast');
        return patchCalls === 1 && runCalls === 1 && seen.length === 2
          && delivered.length === 1 && delivered[0].firstByte === 1 && state === 'done'
          && !!toastEl && /FastStart/i.test(toastEl.textContent);
      });
  }
  {
    // HQ mode fails closed when both re-encode and FastStart fail
    const R = stubReencode(() => { throw new Error('Encode ulang gagal. Re-encode failed.'); });
    await fallbackCase('6-mode-hq-both-fail',
      'HQ mode fails closed when re-encode and FastStart both fail',
      {
        mode: 'hq',
        patcher: () => { throw new Error('UploadMacengMethod FastStart: fragmented MP4 tidak didukung.'); },
        reencode: R,
      },
      ({ patchCalls, runCalls, seen, state, held }) =>
        patchCalls === 1 && runCalls === 1 && seen.length === 0
        && held.length === 0 && state === 'failed');
  }
  {
    // TikTok-safe mode always re-encodes first with the safe profile, then patches the output
    const R = stubReencode((bytes) => {
      const out = new Uint8Array(bytes.length);
      out.set(bytes);
      out[0] = 7;
      return out;
    });
    await fallbackCase('6-mode-safe-encodes-first',
      'TikTok-safe mode re-encodes first with the safe profile and patches the encoded output',
      {
        mode: 'safe',
        patcher: (bytes) => ({ bytes }),
        reencode: R,
      },
      ({ patchCalls, runCalls, seen, state, delivered }) => {
        const o = stubReencode.lastOpts || {};
        return patchCalls === 1 && runCalls === 1 && o.mode === 'safe'
          && seen.length === 2 && delivered.length === 1 && delivered[0].firstByte === 7
          && state === 'done';
      });
  }
  {
    // TikTok-safe fails closed when the encoder fails
    const R = stubReencode(() => { throw new Error('Encode ulang gagal. Re-encode failed.'); });
    await fallbackCase('6-mode-safe-fails-closed',
      'TikTok-safe mode fails closed when re-encode fails (nothing delivered)',
      {
        mode: 'safe',
        patcher: (bytes) => ({ bytes: new Uint8Array([1, ...bytes.slice(1)]) }),
        reencode: R,
      },
      ({ patchCalls, runCalls, seen, state, held }) =>
        patchCalls === 0 && runCalls === 1 && seen.length === 0
        && held.length === 0 && state === 'failed');
  }
  {
    // TikTok-safe 2K/4K profiles reach the encoder and show the HD reminder
    const R = stubReencode((bytes) => {
      const out = new Uint8Array(bytes.length);
      out.set(bytes);
      out[0] = 7;
      return out;
    });
    await fallbackCase('6-mode-safe2k-encodes-first',
      'TikTok-safe 2K mode re-encodes first and passes safe2k to the encoder',
      {
        mode: 'safe2k',
        patcher: (bytes) => ({ bytes }),
        reencode: R,
        meta: { codecKey: 'avc', container: 'mp4', w: 2160, h: 3840, fps: 120, bitrate: 50e6, codec: 'H.264', hdrMode: 'sdr', atoms: [], moovChildren: [], tags: [], warnings: [] },
        outMeta: { codecKey: 'avc', container: 'mp4', w: 1440, h: 2560, fps: 60, bitrate: 20e6, codec: 'H.264', hdrMode: 'sdr', atoms: [], moovChildren: [], tags: [], warnings: [] },
      },
      ({ patchCalls, runCalls, seen, state, delivered }) => {
        const o = stubReencode.lastOpts || {};
        return patchCalls === 1 && runCalls === 1 && o.mode === 'safe2k'
          && seen.length === 2 && delivered.length === 1 && delivered[0].firstByte === 7 && state === 'done';
      });
    const hintCard = doc.querySelector('.maceng-card');
    const hint = hintCard ? hintCard.querySelector('.maceng-hint') : null;
    record('6-mode-safe2k-hint',
      'card shows the Allow high-quality uploads reminder and the 2K/4K delivery caveat',
      !!hint && /Allow high-quality uploads/.test(hint.textContent) && /1080p or 720p/.test(hint.textContent),
      'hint=' + (hint && hint.textContent));
    const rec = (loadResult.storageSets || []).map((s) => s && s.macengLastUpload).filter(Boolean).pop();
    record('6-mode-safe2k-last-upload',
      'delivering a file records the delivered (re-encoded) dimensions, not the 4K/120 source',
      !!rec && rec.name === 'frag.mp4' && rec.mode === 'safe2k' && rec.w === 1440 && rec.h === 2560 && rec.fps === 60,
      'record=' + JSON.stringify(rec));
  }
  {
    // TikTok-safe passes the mode to the non-MP4 transcode path too
    let tOpts = null;
    const R = {
      available: () => true,
      tooLarge: () => false,
      tooBigDims: () => false,
      transcode: async (bytes, opts) => {
        tOpts = opts;
        const out = new Uint8Array(bytes.length).fill(0x11);
        out[0] = 9;
        return out;
      },
    };
    load({ container: 'AVI', mode: 'safe', reencode: R, patcher: (bytes) => ({ bytes }) });
    const fx = uploadPage({ text: 'Select video' });
    await decorateWait();
    fx.input.pickHandler = () => {
      fx.input.files = [new FakeFile([new Uint8Array(32).fill(0x00)], 'clip.avi', { type: 'video/x-msvideo' })];
      dispatch(fx.input, new FakeEvent('input', { bubbles: true }));
      dispatch(fx.input, new FakeEvent('change', { bubbles: true }));
    };
    overlay().click();
    await settle(80);
    const card = doc.querySelector('.maceng-card');
    record('6-mode-safe-transcode',
      'TikTok-safe passes mode safe and hdr off to the container transcode path',
      card && card.dataset.state === 'done' && !!tOpts && tOpts.mode === 'safe' && tOpts.hdr === 'off',
      'state=' + (card && card.dataset.state) + ' mode=' + (tOpts && tOpts.mode) + ' hdr=' + (tOpts && tOpts.hdr));
  }
  {
    // HDR conversion on a non-MP4 container: the HDR mode reaches transcode
    let hOpts = null;
    const R = {
      available: () => true,
      tooLarge: () => false,
      tooBigDims: () => false,
      transcode: async (bytes, opts) => {
        hOpts = opts;
        const out = new Uint8Array(bytes.length).fill(0x11);
        out[0] = 9;
        return out;
      },
    };
    load({ container: 'MKV', mode: 'auto', hdr: 'hlg', reencode: R, patcher: (bytes) => ({ bytes }) });
    const fx = uploadPage({ text: 'Select video' });
    await decorateWait();
    fx.input.pickHandler = () => {
      fx.input.files = [new FakeFile([new Uint8Array(32).fill(0x00)], 'clip.mkv', { type: 'video/x-matroska' })];
      dispatch(fx.input, new FakeEvent('input', { bubbles: true }));
      dispatch(fx.input, new FakeEvent('change', { bubbles: true }));
    };
    overlay().click();
    await settle(80);
    const card = doc.querySelector('.maceng-card');
    record('6-mode-hdr-transcode',
      'HDR mode is passed to the container transcode path instead of being silently dropped',
      card && card.dataset.state === 'done' && !!hOpts && hOpts.hdr === 'hlg' && hOpts.sourceExt === '.mkv',
      'state=' + (card && card.dataset.state) + ' hdr=' + (hOpts && hOpts.hdr) + ' ext=' + (hOpts && hOpts.sourceExt));
  }

  // ---- 6b. non-MP4 containers (AVI/FLV/WMV/MPEG) -----------------------
  {
    let transcodeCalls = 0;
    let transcodeOpts = null;
    let patcherCalls = 0;
    const R = {
      available: () => true,
      tooLarge: () => false,
      tooBigDims: () => false,
      transcode: async (bytes, opts) => {
        transcodeCalls++;
        transcodeOpts = opts;
        if (opts && typeof opts.onProgress === 'function') opts.onProgress(0.5);
        const out = new Uint8Array(bytes.length).fill(0x11);
        out[0] = 9;
        return out;
      },
    };
    load({
      container: 'AVI',
      reencode: R,
      patcher: (bytes) => {
        patcherCalls++;
        const out = new Uint8Array(bytes.length);
        out.set(bytes);
        out[0] = 5;
        return { bytes: out };
      },
    });
    const fx = uploadPage({ text: 'Select video' });
    await decorateWait();
    const seen = [];
    const capture = (e) => {
      if (e.type !== 'input' && e.type !== 'change') return;
      seen.push({ type: e.type, names: e.filesOf, firstByte: e.bytesOf ? e.bytesOf[0] : undefined });
    };
    doc.body.addEventListener('input', capture, true);
    doc.body.addEventListener('change', capture, true);
    fx.input.pickHandler = () => {
      fx.input.files = [new FakeFile([new Uint8Array(32).fill(0x00)], 'clip.avi', { type: 'video/x-msvideo' })];
      dispatch(fx.input, new FakeEvent('input', { bubbles: true }));
      dispatch(fx.input, new FakeEvent('change', { bubbles: true }));
    };
    overlay().click();
    await settle(80);
    const card = doc.querySelector('.maceng-card');
    const delivered = seen.filter((s) => s.type === 'input');
    const names = (filesOf(fx.input) || []).join(',');
    record('6b-avi-transcode',
      'non-MP4 container -> transcode -> patch -> delivered as .mp4 with MP4 bytes',
      transcodeCalls === 1 && patcherCalls === 1 && card && card.dataset.state === 'done'
      && delivered.length === 1 && delivered[0].firstByte === 5 && names.endsWith('.mp4')
      && transcodeOpts && transcodeOpts.sourceExt === '.avi',
      'transcodeCalls=' + transcodeCalls + ' patcherCalls=' + patcherCalls
      + ' state=' + (card && card.dataset.state) + ' names=' + names
      + ' delivered=' + JSON.stringify(delivered));
  }
  {
    // encoder missing -> fail closed, nothing delivered
    load({ container: 'FLV', reencode: null });
    const fx = uploadPage({ text: 'Select video' });
    await decorateWait();
    const seen = [];
    const capture = (e) => { if (e.type === 'input' || e.type === 'change') seen.push(e.type); };
    doc.body.addEventListener('input', capture, true);
    doc.body.addEventListener('change', capture, true);
    fx.input.pickHandler = () => {
      fx.input.files = [new FakeFile([new Uint8Array(32)], 'clip.flv', { type: 'video/x-flv' })];
      dispatch(fx.input, new FakeEvent('input', { bubbles: true }));
      dispatch(fx.input, new FakeEvent('change', { bubbles: true }));
    };
    overlay().click();
    await settle(60);
    const card = doc.querySelector('.maceng-card');
    record('6b-avi-no-encoder-fails-closed',
      'non-MP4 with no encoder -> nothing delivered, state failed',
      card && card.dataset.state === 'failed' && seen.filter((s) => s === 'input').length === 0
      && (filesOf(fx.input) || []).length === 0,
      'state=' + (card && card.dataset.state) + ' seen=' + JSON.stringify(seen));
  }

  // ---- 7. atom/metadata analysis panel --------------------------------
  {
    const env = load();
    const fx = uploadPage({ text: 'Select video' });
    let opened = 0;
    fx.input.pickHandler = () => { opened++; pick(fx.input, 'scan.mp4'); };
    await decorateWait();
    overlay().click();
    await settle(40);
    const card = doc.querySelector('.maceng-card');
    const btn = card.querySelector('.maceng-analysis-btn');
    const panel = card.querySelector('.maceng-analysis');
    const atoms = card.querySelectorAll('.maceng-an-atoms .maceng-atom');
    const atomText = atoms.map((r) => r.textContent).join('|');
    const moov = card.querySelectorAll('.maceng-an-moov .maceng-atom').map((r) => r.textContent).join('|');
    const tags = card.querySelectorAll('.maceng-an-tags .maceng-tag').map((r) => r.textContent).join('|');
    const warns = card.querySelectorAll('.maceng-an-warnings .maceng-warn');
    const warnTexts = warns.map((w) => w.textContent);
    const btnLabel = btn.textContent;
    const headings = card.querySelectorAll('.maceng-an-h').map((h) => h.textContent).join('|');
    record('7-analysis-render', 'analysis data rendered (atoms/moov/tags/warnings) in EN',
      btnLabel === 'Analysis' && headings === 'Atoms|Metadata|Warnings'
      && atomText.includes('ftyp') && atomText.includes('24 B') && atomText.includes('mdat')
      && moov.includes('trak') && moov.includes('100 B')
      && tags.includes('©too') && tags.includes('UploadMacengMethod') && tags.includes('covr') && tags.includes('image · 1024 B')
      && warns.length === 6 && warnTexts.includes('Fragmented MP4 (moof)') && warnTexts.includes('Multiple mdat ×2')
      && warnTexts.includes('HDR: HDR10') && warnTexts.includes('Above 4K (7680×4320)')
      && warnTexts.includes('High FPS (100 fps) · TikTok caps at 60 fps') && warnTexts.includes('No audio track')
      && warns.find((w) => w.textContent === 'No audio track').className.includes('info'),
      'btn=' + btnLabel + ' headings=' + headings + ' atoms=' + atoms.length + ' moov=' + moov + ' tags=' + tags + ' warns=' + warnTexts.join('|'));

    record('7-analysis-default-hidden', 'analysis panel hidden by default; toggle does not open picker',
      !!panel && panel.getAttribute('hidden') === '' && btn.getAttribute('aria-expanded') === 'false'
      && opened === 1,
      'hidden=' + (panel ? JSON.stringify(panel.getAttribute('hidden')) : 'none') + ' expanded=' + btn.getAttribute('aria-expanded') + ' picker=' + opened);

    btn.click();
    await settle(2);
    const expanded = { hidden: panel.getAttribute('hidden'), aria: btn.getAttribute('aria-expanded') };
    record('7-analysis-expand', 'clicking Analysis expands the panel (hidden removed, aria-expanded true)',
      expanded.hidden === null && expanded.aria === 'true' && opened === 1,
      'hidden=' + JSON.stringify(expanded.hidden) + ' expanded=' + expanded.aria + ' picker=' + opened);

    btn.click();
    await settle(2);
    const collapsed = { hidden: panel.getAttribute('hidden'), aria: btn.getAttribute('aria-expanded') };
    record('7-analysis-collapse', 'second click collapses the panel (hidden restored, aria-expanded false)',
      collapsed.hidden === '' && collapsed.aria === 'false' && opened === 1,
      'hidden=' + JSON.stringify(collapsed.hidden) + ' expanded=' + collapsed.aria + ' picker=' + opened);

    btn.click();
    await settle(2);
    env.storageChanged({ macengLang: { newValue: 'id' } });
    await settle(2);
    const btnId = btn.textContent;
    const headingsId = card.querySelectorAll('.maceng-an-h').map((h) => h.textContent).join('|');
    const tagsId = card.querySelectorAll('.maceng-an-tags .maceng-tag').map((r) => r.textContent).join('|');
    const warnsId = card.querySelectorAll('.maceng-an-warnings .maceng-warn').map((w) => w.textContent).join('|');
    record('7-analysis-lang', 'language switch updates analysis labels, tags and warnings',
      btnId === 'Analisis' && headingsId === 'Atom|Metadata|Peringatan'
      && tagsId.includes('gambar · 1024 B')
      && warnsId.includes('MP4 terfragmentasi') && warnsId.includes('mdat lebih dari satu')
      && warnsId.includes('HDR: HDR10') && warnsId.includes('Di atas 4K')
      && warnsId.includes('FPS tinggi (100 fps) · TikTok maks 60 fps') && warnsId.includes('Tanpa trek audio')
      && panel.getAttribute('hidden') === null && btn.getAttribute('aria-expanded') === 'true',
      'btn=' + btnId + ' headings=' + headingsId + ' tags=' + tagsId + ' warns=' + warnsId + ' open=' + (panel.getAttribute('hidden') === null));
  }
  {
    // cap: 14 atoms -> 12 rows + "+2 more"; no tags/warnings -> None in each section
    load({ meta: {
      codecKey: 'avc', container: 'mp4', w: 1080, h: 1920, fps: 30, bitrate: 5e6, codec: 'H.264',
      atoms: Array.from({ length: 14 }, (_, i) => ({ type: 'free', offset: i * 8, size: 8 })),
      moovChildren: [], tags: [], warnings: [],
    } });
    const fx = uploadPage({ text: 'Select video' });
    fx.input.pickHandler = () => pick(fx.input, 'many.mp4');
    await decorateWait();
    overlay().click();
    await settle(40);
    const card = doc.querySelector('.maceng-card');
    const rows = card.querySelectorAll('.maceng-an-atoms .maceng-atom').length;
    const atomsText = card.querySelector('.maceng-an-atoms').textContent;
    const empties = card.querySelectorAll('.maceng-an-empty').map((e) => e.textContent);
    record('7-analysis-cap-empty', 'atom list caps at 12 with +N more; empty tags/warnings render None',
      rows === 12 && atomsText.includes('+2 more')
      && card.querySelectorAll('.maceng-an-tags .maceng-tag').length === 0
      && card.querySelectorAll('.maceng-an-warnings .maceng-warn').length === 0
      && card.querySelector('.maceng-an-tags').textContent === 'None'
      && card.querySelector('.maceng-an-warnings').textContent === 'None'
      && empties.filter((t) => t === 'None').length === 2,
      'rows=' + rows + ' atoms=' + atomsText + ' empties=' + JSON.stringify(empties));
  }
  {
    // analyze throws -> parse fallback keeps info fields; analysis empty; failure path unchanged
    load({
      meta: { analyze: () => { throw new Error('bad atoms'); } },
      patcher: () => { throw new Error('UploadMacengMethod FastStart: fragmented MP4 tidak didukung.'); },
      reencode: stubReencode(() => { throw new Error('Encode ulang gagal. Re-encode failed.'); }),
    });
    const fx = uploadPage({ text: 'Select video' });
    fx.input.pickHandler = () => pick(fx.input, 'broken.mp4');
    await decorateWait();
    overlay().click();
    await settle(60);
    const card = doc.querySelector('.maceng-card');
    const codec = card.querySelector('[data-f="codec"]').textContent;
    const atomsText = card.querySelector('.maceng-an-atoms').textContent;
    const tagsText = card.querySelector('.maceng-an-tags').textContent;
    const warnsText = card.querySelector('.maceng-an-warnings').textContent;
    const state = card.dataset.state;
    record('7-analysis-fallback-fail', 'analyze throws -> parse fields kept, analysis empty, fail-closed unchanged',
      codec === 'H.264' && atomsText === 'None' && tagsText === 'None' && warnsText === 'None'
      && state === 'failed' && filesOf(fx.input).length === 0,
      'codec=' + codec + ' atoms=' + atomsText + ' tags=' + tagsText + ' warns=' + warnsText
      + ' state=' + state + ' held=' + JSON.stringify(filesOf(fx.input)));
  }
}

await run();
const failed = results.filter((r) => !r.ok);
const idWidth = Math.max(4, ...results.map((r) => r.id.length));
console.log('\nSTATUS  ' + 'CASE'.padEnd(idWidth + 2) + 'DETAIL');
for (const r of results) {
  console.log((r.ok ? 'PASS' : 'FAIL').padEnd(8) + r.id.padEnd(idWidth + 2) + r.detail);
}
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
// A page handler that throws is part of case 3; anything else escaping a dispatch
// would be a shim gap, so only report unexpected errors.
const expectedThrows = thrown.filter((e) => !e || e.message !== 'page handler failed');
if (expectedThrows.length) for (const e of expectedThrows) console.log('unexpected throw: ' + (e && (e.stack || e.message)));
process.exitCode = failed.length ? 1 : 0;
