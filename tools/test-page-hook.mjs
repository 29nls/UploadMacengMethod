#!/usr/bin/env node
/**
 * Equivalence oracle for the UploadMacengMethod page hook.
 *
 * Default pairing: the preserved obfuscated original fixture
 * (tools/fixtures/page-hook.obfuscated.js, hard-pinned by sha256 prefix and size)
 * versus the currently shipped src/page-hook.js (the readable source). Each side runs
 * in its own `vm` sandbox (fake window / location / navigator / fetch / XMLHttpRequest /
 * setTimeout / postMessage); both are driven through the same corpus of publish
 * fixtures and compared, per case:
 *
 *   - the full fetch call sequence (URL, method, credentials, headers, body, receiver)
 *   - the full XHR call sequence (method, URL, body)
 *   - every postMessage (payload + target)
 *   - every returned promise's settlement and resolved response
 *   - the mutation footprint on every object the case asked us to watch
 *
 * A case fails if the two transcripts differ, if a sanity expectation about the reference
 * behaviour does not hold, or if a rewritten caption carries a mention whose offsets do
 * not point at the mention text. A pin mismatch aborts before any case runs.
 *
 * Usage: node tools/test-page-hook.mjs [--verbose]
 * Exit: 0 all cases pass, 1 otherwise.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGINAL_PATH = path.join(ROOT, 'tools/fixtures/page-hook.obfuscated.js');
const SHIPPED_PATH = path.join(ROOT, 'src/page-hook.js');
const VERBOSE = process.argv.includes('--verbose');

// The preserved original is hard-pinned: a substituted or truncated file must abort the
// run instead of silently weakening the equivalence proof.
const ORIGINAL_SHA256_PREFIX = '509f3514';
const ORIGINAL_SIZE = 15127;

const ORIGIN = 'https://www.tiktok.com';
const PUBLISH_URL = ORIGIN + '/tiktok/web/project/post/v1/?aid=1988&app_name=tiktok_web';
const SEARCH_PRIMARY = '/api/upload/search/user/?aid=1988&keyword=';
const SEARCH_FALLBACK = '/api/search/user/full/?aid=1988&keyword=';
// v1.9.0 removed the account lookup from the shipped source. The frozen fixture
// still performs these requests, so lookup calls are stripped from both
// transcripts before comparing (and the fixture plans below return no match so
// both sides keep user_id '0'); shipped-only checks assert zero lookup requests.
const LOOKUP_URL = /(?:\/api\/upload\/search\/user\/|\/api\/search\/user\/full\/)/;
const stripLookupCalls = (transcript) => {
  const seqMap = new Map();
  const fetch = [];
  for (const entry of transcript.fetch) {
    if (LOOKUP_URL.test(entry.url)) continue;
    seqMap.set(entry.seq, fetch.length);
    fetch.push({ ...entry, seq: fetch.length });
  }
  const results = (transcript.results || []).map((result) => {
    if (!result || result.state !== 'fulfilled') return result;
    const match = /^response#(\d+)$/.exec(String(result.value || ''));
    if (!match) return result;
    const mapped = seqMap.get(Number(match[1]));
    return mapped === undefined ? result : { ...result, value: 'response#' + mapped };
  });
  return {
    ...transcript,
    fetch,
    receivers: fetch.map((entry) => entry.receiver),
    results,
  };
};

const HANDLE = 'hidzz.kyy'; // account literal in the frozen original fixture
const SHIPPED_HANDLE = 'maceng.3gp'; // account literal in the current shipped source
const UID = '7351554831486735366';
const SEC_UID = 'MS4wLjABAAAAmacengsec';
const SIGNATURE = '✦ Upload Method ';
const SHIPPED_SIGNATURE = ' UploadMacengMethod ';
const ORIGINAL_SIGNATURE_ESCAPED = '✦\\x20Upload\\x20Method\\x20'; // fixture literal encoding
const SIGNATURE_TEXT = SIGNATURE + '@' + HANDLE;

// ---------------------------------------------------------------------------
// transcript helpers
// ---------------------------------------------------------------------------

const clone = (value) => (value === undefined ? undefined : structuredClone(value));

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = stable(value[key]);
    return out;
  }
  return value;
}

function diffPaths(before, after, prefix = '', out = []) {
  if (Object.is(before, after)) return out;
  const bothObjects =
    before && after && typeof before === 'object' && typeof after === 'object';
  if (!bothObjects) {
    out.push(prefix || '<root>');
    return out;
  }
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of [...keys].sort()) {
    diffPaths(before[key], after[key], prefix ? `${prefix}.${key}` : key, out);
  }
  return out;
}

function firstDifference(a, b, prefix = '') {
  if (Object.is(a, b)) return null;
  const bothObjects = a && b && typeof a === 'object' && typeof b === 'object';
  if (!bothObjects) return { path: prefix || '<root>', left: a, right: b };
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of [...keys].sort()) {
    const nested = firstDifference(a[key], b[key], prefix ? `${prefix}.${key}` : key);
    if (nested) return nested;
  }
  return null;
}

function normalizeHeaders(headers) {
  if (!headers) return null;
  if (typeof headers.entries === 'function') return [...headers.entries()];
  if (Array.isArray(headers)) return headers.map(([k, v]) => [String(k), String(v)]);
  return Object.keys(headers)
    .sort()
    .map((key) => [key, String(headers[key])]);
}

async function settle(value) {
  try {
    const resolved = await value;
    return {
      state: 'fulfilled',
      value:
        resolved && typeof resolved === 'object' && resolved.tag
          ? String(resolved.tag)
          : cloneSafe(resolved),
    };
  } catch (error) {
    return { state: 'rejected', reason: String((error && error.message) || error) };
  }
}

function cloneSafe(value) {
  try {
    return JSON.parse(JSON.stringify(value ?? null));
  } catch {
    return String(value);
  }
}

// ---------------------------------------------------------------------------
// sandbox
// ---------------------------------------------------------------------------

function makePlan(plan) {
  return (entry) => (typeof plan === 'function' ? plan(entry) || {} : {});
}

function createEnv(caseDef, source, options = {}) {
  const records = {
    fetch: [],
    xhr: [],
    messages: [],
    watched: [],
    receiver: [],
  };

  let fetchSeq = 0;

  class FakeRequest {
    constructor(input, init) {
      if (typeof input === 'string' || input == null) {
        this.url = String(input || '');
        this.method = String((init && init.method) || 'GET');
        this.bodyText = init && 'body' in init ? init.body : null;
      } else {
        this.url = String(input.url || '');
        this.method = String((init && init.method) || input.method || 'GET');
        this.bodyText = init && 'body' in init ? init.body : input.bodyText ?? null;
      }
    }
    clone() {
      return new FakeRequest(this, {});
    }
    async text() {
      return this.bodyText == null ? '' : String(this.bodyText);
    }
  }

  class FakeXMLHttpRequest {
    constructor() {
      this.__openArgs = null;
    }
    open(method, url) {
      this.__openArgs = [method, url];
    }
    send(body) {
      records.xhr.push({
        method: this.__openArgs ? this.__openArgs[0] : null,
        url: this.__openArgs ? this.__openArgs[1] : null,
        body: body === undefined ? null : cloneSafe(body),
      });
    }
  }

  const windowObj = {
    postMessage(data, target) {
      // v1.5.0 rebrand: the frozen original posts source 'HIDZZ_PAGE_HOOK', the
      // shipped source posts 'MACENG_PAGE_HOOK'. Canonicalise the source label so
      // the transcripts stay comparable; every other field must match exactly.
      const copy = clone(data);
      if (copy && typeof copy === 'object' &&
          (copy.source === 'HIDZZ_PAGE_HOOK' || copy.source === 'MACENG_PAGE_HOOK')) {
        copy.source = 'PAGE_HOOK_SOURCE';
      }
      records.messages.push({ data: copy, target: String(target) });
    },
    fetch: null,
    XMLHttpRequest: FakeXMLHttpRequest,
  };

  const listeners = new Map();
  windowObj.addEventListener = (type, fn) => {
    if (typeof fn !== 'function') return;
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
  };
  windowObj.removeEventListener = (type, fn) => {
    const list = listeners.get(type);
    if (!list) return;
    const index = list.indexOf(fn);
    if (index !== -1) list.splice(index, 1);
  };

  const plan = makePlan(caseDef.plan);

  const fakeFetch = async function (input, init) {
    const url = typeof input === 'string' ? input : String((input && input.url) || '');
    const method = String(
      typeof input === 'string'
        ? (init && init.method) || 'GET'
        : (input && input.method) || (init && init.method) || 'GET'
    ).toUpperCase();
    const body =
      typeof input === 'string'
        ? init && 'body' in init
          ? init.body
          : null
        : input.bodyText ?? null;

    const entry = {
      seq: fetchSeq++,
      url,
      method,
      credentials: init && 'credentials' in init ? init.credentials : null,
      headers: normalizeHeaders(init && init.headers),
      body: typeof body === 'string' ? body : cloneSafe(body),
      bodyType: typeof body,
      inputType: typeof input === 'string' ? 'string' : 'Request',
      receiver:
        this === undefined ? 'undefined' : this === windowObj ? 'window' : typeof this,
    };
    records.fetch.push(entry);
    records.receiver.push(entry.receiver);

    const outcome = plan(entry);
    if (outcome.reject) throw outcome.reject;

    return {
      ok: outcome.ok !== false,
      status: outcome.status != null ? outcome.status : outcome.ok === false ? 500 : 200,
      tag: `response#${entry.seq}`,
      json() {
        return Promise.resolve(outcome.json === undefined ? null : clone(outcome.json));
      },
      text() {
        return Promise.resolve(outcome.text === undefined ? '' : outcome.text);
      },
    };
  };
  windowObj.fetch = fakeFetch;

  const documentObj = {
    addEventListener() {},
    readyState: 'loading',
    documentElement: { dataset: { ...(options.dataset || {}) } },
  };

  const sandbox = {
    window: windowObj,
    location: {
      origin: ORIGIN,
      href: ORIGIN + '/upload?lang=en',
      protocol: 'https:',
      host: 'www.tiktok.com',
    },
    navigator: {
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
    document: documentObj,
    fetch: (...args) => windowObj.fetch(...args),
    Request: FakeRequest,
    XMLHttpRequest: FakeXMLHttpRequest,
    postMessage: (data, target) => windowObj.postMessage(data, target),
    setTimeout,
    clearTimeout,
    queueMicrotask,
    console,
  };
  sandbox.globalThis = sandbox;

  const initialFetch = windowObj.fetch;
  const initialOpen = FakeXMLHttpRequest.prototype.open;
  const initialSend = FakeXMLHttpRequest.prototype.send;

  const context = vm.createContext(sandbox);
  vm.runInContext(source.source, context, { filename: source.filename });

  const dispatchMessage = (data, sourceOverride) => {
    const event = { data, source: sourceOverride === undefined ? windowObj : sourceOverride };
    for (const fn of [...(listeners.get('message') || [])]) fn.call(windowObj, event);
  };

  const api = {
    window: windowObj,
    document: documentObj,
    fetch: (...args) => windowObj.fetch(...args),
    Request: FakeRequest,
    XMLHttpRequest: FakeXMLHttpRequest,
    initialFetch,
    initialOpen,
    initialSend,
    dispatchMessage,
    sendConfig(enabled) {
      dispatchMessage({ source: 'MACENG_SIGN_SETTING', enabled });
    },
    sendNormalize(enabled) {
      dispatchMessage({ source: 'MACENG_NORMALIZE_SETTING', enabled });
    },
    watch(label, object) {
      records.watched.push({ label, before: clone(object), object });
    },
    records,
  };

  if (options.enableSign) api.sendConfig(true);

  return { api, records };
}

function snapshotMutations(records) {
  return records.watched.map(({ label, before, object }) => ({
    label,
    paths: diffPaths(before, clone(object)),
  }));
}

// ---------------------------------------------------------------------------
// corpus
// ---------------------------------------------------------------------------

const foreignMention = () => ({
  start: 0,
  end: 6,
  type: 0,
  hashtag_name: '',
  user_id: '7012345678901234567',
  sec_uid: 'MS4wLjABAAAAotheruser',
  tag_id: '0',
});

function itemWith(featureInfo, extra = {}) {
  return Object.assign({ single_post_feature_info: featureInfo }, extra);
}

const CASES = [
  {
    name: 'publish/POST JSON body',
    plan: () => ({ json: { user_list: [] } }),
    async run(api) {
      const payload = {
        single_post_req_list: [
          itemWith({
            text: 'sunset at the pier 🌅',
            markup_text: 'sunset at the pier 🌅',
            text_extra: [foreignMention()],
          }),
        ],
        post_common_info: { post_type: 0, enter_post_page_from: 2 },
        creation_id: '7395000000000000001',
      };
      const init = {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      };
      api.watch('payload', payload);
      api.watch('init', init);
      const result = await settle(api.fetch(PUBLISH_URL, init));
      return { results: [result] };
    },
    expect(t) {
      const processed = t.messages.filter((m) => m.data.type === 'PUBLISH_PROCESSED');
      if (processed.length !== 1) return 'expected exactly one PUBLISH_PROCESSED';
      if (processed[0].data.transport !== 'fetch' || processed[0].data.changed !== true)
        return 'expected a changed fetch transport';
      const forwarded = t.fetch.filter((e) => e.url === PUBLISH_URL).pop();
      if (!forwarded || typeof forwarded.body !== 'string') return 'no publish body forwarded';
      if (!forwarded.body.includes(SIGNATURE_TEXT)) return 'signature missing from body';
      const info = JSON.parse(forwarded.body).single_post_req_list[0].single_post_feature_info;
      const own = (info.text_extra || []).find(
        (e) => e && e.type === 0 && e.hashtag_name === HANDLE
      );
      if (!own) return 'self mention missing';
      if (String(own.user_id) !== '0') return 'static user_id "0" missing';
      if ('sec_uid' in own) return 'sec_uid should not be injected into the self mention';
      if (t.results[0].state !== 'fulfilled') return 'publish fetch should fulfil';
      return null;
    },
  },

  {
    name: 'draft save (flat payload)',
    plan: () => ({ json: { user_list: [] } }),
    async run(api) {
      const payload = {
        draft: { id: '7394000000000000002', text: 'draft body' },
        canvas_config: { ratio: '9:16' },
        caption: 'draft caption',
        desc: '',
        description: 'longer description',
        publish_info: { from: 'draft' },
      };
      const init = { method: 'POST', body: JSON.stringify(payload) };
      api.watch('payload', payload);
      api.watch('init', init);
      const result = await settle(api.fetch(PUBLISH_URL, init));
      return { results: [result] };
    },
    expect(t) {
      const processed = t.messages.filter((m) => m.data.type === 'PUBLISH_PROCESSED');
      if (processed.length !== 1 || processed[0].data.changed !== true)
        return 'expected one changed publish event';
      const forwarded = t.fetch.filter((e) => e.url === PUBLISH_URL).pop();
      const body = JSON.parse(forwarded.body);
      if (!body.caption.endsWith(SIGNATURE_TEXT)) return 'caption not signed';
      if (!body.description.endsWith(SIGNATURE_TEXT)) return 'description not signed';
      if (body.desc !== '') return 'empty caption should be left alone';
      if (!body.draft || body.draft.text !== 'draft body') return 'draft was mutated';
      if (body.canvas_config.ratio !== '9:16') return 'canvas_config was mutated';
      if (body.publish_info.from !== 'draft') return 'publish_info was mutated';
      return null;
    },
  },

  {
    name: 'GET requests left alone',
    plan: () => ({ json: { user_list: [] } }),
    async run(api) {
      const nonPublishInit = { method: 'GET', credentials: 'include' };
      api.watch('nonPublishInit', nonPublishInit);
      const resultA = await settle(
        api.fetch(ORIGIN + '/api/post/item/list/?aid=1988&count=10', nonPublishInit)
      );

      const publishGetInit = { method: 'GET', credentials: 'include' };
      api.watch('publishGetInit', publishGetInit);
      const resultB = await settle(
        api.fetch(PUBLISH_URL.replace('/post/v1/', '/post/v1/list/'), publishGetInit)
      );

      // Detached call: reproduces the unbound `fetch(...)` shape and records `this`.
      const detached = api.window.fetch;
      const resultC = await settle(detached(ORIGIN + '/api/post/item/list/?aid=1988'));
      return { results: [resultA, resultB, resultC] };
    },
    expect(t) {
      const processed = t.messages.filter((m) => m.data.type === 'PUBLISH_PROCESSED');
      if (processed.length !== 1)
        return `expected 1 publish event (publish-URL GET only), got ${processed.length}`;
      if (processed[0].data.changed !== false) return 'GET should report changed:false';
      const emittedUrl = processed[0].data.url;
      if (!emittedUrl.includes('/post/v1/list/')) return 'unexpected emitted URL';
      const bodies = t.fetch.filter((e) => e.method === 'GET').map((e) => e.body);
      if (bodies.some((b) => b !== null)) return 'a GET body was synthesised';
      if (!(t.receivers || []).includes('undefined')) return 'detached call should see this === undefined';
      return null;
    },
  },

  {
    name: 'payload already carrying signature',
    plan: () => ({ json: { user_list: [] } }),
    async run(api) {
      const text = 'hello there\n\n' + SIGNATURE_TEXT;
      const aliasStart = text.lastIndexOf('@' + HANDLE);
      const payload = {
        single_post_req_list: [
          itemWith({
            text,
            markup_text: `hello there\n\n${SIGNATURE}<m id="7">@${HANDLE}</m>`,
            text_extra: [
              {
                start: aliasStart,
                end: aliasStart + 1 + HANDLE.length,
                type: 0,
                hashtag_name: HANDLE,
                user_id: UID,
                sec_uid: SEC_UID,
                tag_id: '7',
              },
              foreignMention(),
            ],
          }),
        ],
      };
      const init = { method: 'POST', body: JSON.stringify(payload) };
      api.watch('payload', payload);
      api.watch('init', init);
      const result = await settle(api.fetch(PUBLISH_URL, init));
      return { results: [result] };
    },
    expect(t) {
      const processed = t.messages.filter((m) => m.data.type === 'PUBLISH_PROCESSED');
      if (processed.length !== 1 || processed[0].data.changed !== true)
        return 'expected one changed publish event';
      const forwarded = t.fetch.filter((e) => e.url === PUBLISH_URL).pop();
      const info = JSON.parse(forwarded.body).single_post_req_list[0].single_post_feature_info;
      const occurrences = info.text.split('✦ Upload Method').length - 1;
      if (occurrences !== 1) return `signature duplicated (${occurrences} occurrences)`;
      const own = info.text_extra.filter((e) => e.hashtag_name === HANDLE);
      if (own.length !== 1) return 'expected exactly one self mention';
      if (own[0].tag_id === '7') return 'stale tag_id should be replaced, not reused';
      if (!info.markup_text.includes(`<m id="${own[0].tag_id}">@${HANDLE}</m>`))
        return 'markup does not reference the rebuilt tag id';
      return null;
    },
  },

  {
    name: 'unexpected shapes / non-JSON',
    plan: () => ({ json: { user_list: [] } }),
    async run(api) {
      const bodies = [
        '{"foo":"bar"}',
        'not json at all',
        '[1,2,3]',
        JSON.stringify({
          single_post_req_list: [
            null,
            42,
            {},
            { single_post_feature_info: { text: 12345 } },
            { single_post_feature_info: { markup_text: '<m id="9">@x</m>hi' } },
          ],
        }),
        JSON.stringify({ single_post_req_list: [{ single_post_feature_info: {} }] }),
      ];
      const results = [];
      for (const body of bodies) {
        results.push(await settle(api.fetch(PUBLISH_URL, { method: 'POST', body })));
      }
      const objectBody = { nested: true };
      api.watch('objectBody', objectBody);
      results.push(await settle(api.fetch(PUBLISH_URL, { method: 'POST', body: objectBody })));
      return { results };
    },
    expect(t) {
      const processed = t.messages.filter((m) => m.data.type === 'PUBLISH_PROCESSED');
      if (processed.length !== 6) return `expected 6 publish events, got ${processed.length}`;
      const expectChanged = [false, false, false, true, true, false];
      for (let i = 0; i < processed.length; i++) {
        if (processed[i].data.changed !== expectChanged[i])
          return `case ${i}: changed should be ${expectChanged[i]}`;
      }
      if (t.results.some((r) => r.state !== 'fulfilled')) return 'all calls should fulfil';
      return null;
    },
  },

  {
    name: 'XHR publish + passthrough',
    plan: () => ({ json: { user_list: [] } }),
    async run(api) {
      const payload = {
        single_post_req_list: [
          itemWith({ text: 'xhr caption', markup_text: 'xhr caption', text_extra: [] }),
        ],
      };
      api.watch('payload', payload);

      const publish = new api.XMLHttpRequest();
      publish.open('POST', PUBLISH_URL, true);
      publish.send(JSON.stringify(payload));

      const plain = new api.XMLHttpRequest();
      plain.open('GET', ORIGIN + '/api/post/item/list/?aid=1988');
      plain.send();

      const garbage = new api.XMLHttpRequest();
      garbage.open('POST', PUBLISH_URL + '&draft=1');
      garbage.send('~not json~');

      return { results: [] };
    },
    expect(t) {
      if (t.xhr.length !== 3) return `expected 3 XHR calls, got ${t.xhr.length}`;
      if (!t.xhr[0].body.includes(SIGNATURE_TEXT)) return 'XHR publish body not signed';
      if (t.xhr[1].body !== null) return 'XHR GET body should stay absent';
      if (t.xhr[2].body !== '~not json~') return 'XHR non-JSON body was rewritten';
      const processed = t.messages.filter((m) => m.data.type === 'PUBLISH_PROCESSED');
      if (processed.length !== 2) return `expected 2 publish events, got ${processed.length}`;
      if (processed[0].data.transport !== 'xhr' || processed[0].data.changed !== true)
        return 'first XHR event should be a changed xhr transport';
      if (processed[1].data.changed !== false) return 'garbage XHR body should report unchanged';
      return null;
    },
  },

  {
    name: 'fetch(Request) object input',
    plan: () => ({ json: { user_list: [] } }),
    async run(api) {
      const payload = {
        single_post_req_list: [
          itemWith({ text: 'request object', markup_text: 'request object' }),
        ],
      };
      api.watch('payload', payload);
      const request = new api.Request(PUBLISH_URL, {
        method: 'post',
        body: JSON.stringify(payload),
      });
      api.watch('request', request);
      const resultA = await settle(api.fetch(request));

      const getRequest = new api.Request(PUBLISH_URL, { method: 'GET' });
      const resultB = await settle(api.fetch(getRequest));
      return { results: [resultA, resultB] };
    },
    expect(t) {
      const publishCalls = t.fetch.filter((e) => e.url === PUBLISH_URL);
      if (publishCalls.length !== 2) return 'expected two publish-URL fetches';
      if (publishCalls[0].inputType !== 'Request') return 'first call should be a Request';
      if (!publishCalls[0].body.includes(SIGNATURE_TEXT)) return 'Request body not signed';
      if (publishCalls[1].body !== null) return 'GET Request should have no body';
      const processed = t.messages.filter((m) => m.data.type === 'PUBLISH_PROCESSED');
      if (processed.length !== 2) return `expected 2 publish events, got ${processed.length}`;
      if (processed[0].data.changed !== true || processed[1].data.changed !== false)
        return 'unexpected changed flags';
      if (t.results.some((r) => r.state !== 'fulfilled')) return 'fails to fulfil';
      return null;
    },
  },

  {
    name: 'failed request / searches down',
    plan: (entry) => {
      if (entry.url.includes(SEARCH_PRIMARY)) return { ok: false, status: 500 };
      if (entry.url.includes(SEARCH_FALLBACK)) return { reject: new Error('search down') };
      if (entry.url === PUBLISH_URL) return { reject: new Error('network down') };
      return {};
    },
    async run(api) {
      const payload = {
        single_post_req_list: [
          itemWith({ text: 'offline publish', markup_text: 'offline publish' }),
        ],
      };
      api.watch('payload', payload);
      const result = await settle(
        api.fetch(PUBLISH_URL, { method: 'POST', body: JSON.stringify(payload) })
      );
      return { results: [result] };
    },
    expect(t) {
      if (t.results[0].state !== 'rejected' || t.results[0].reason !== 'network down')
        return 'the caller should see the transport rejection';
      const processed = t.messages.filter((m) => m.data.type === 'PUBLISH_PROCESSED');
      if (processed.length !== 1) return 'the publish event should still fire';
      if (processed[0].data.changed !== true) return 'body should still be rewritten';
      const forwarded = t.fetch.filter((e) => e.url === PUBLISH_URL).pop();
      if (!forwarded.body.includes('"user_id":"0"')) return 'unresolved uid should be "0"';
      if (forwarded.body.includes('"sec_uid"')) return 'no sec_uid should be injected';
      return null;
    },
  },

  {
    name: 'no lookup: static mention identity',
    plan: () => ({ json: { user_list: [] } }),
    async run(api) {
      const payload = {
        single_post_req_list: [
          itemWith({ text: 'fallback lookup', markup_text: 'fallback lookup' }),
        ],
      };
      api.watch('payload', payload);
      const result = await settle(
        api.fetch(PUBLISH_URL, { method: 'POST', body: JSON.stringify(payload) })
      );
      return { results: [result] };
    },
    expect(t) {
      const processed = t.messages.filter((m) => m.data.type === 'PUBLISH_PROCESSED');
      if (processed.length !== 1 || processed[0].data.changed !== true)
        return 'expected one changed publish event';
      const forwarded = t.fetch.filter((e) => e.url === PUBLISH_URL).pop();
      const info = JSON.parse(forwarded.body).single_post_req_list[0].single_post_feature_info;
      const own = (info.text_extra || []).find(
        (e) => e && e.type === 0 && e.hashtag_name === HANDLE
      );
      if (!own) return 'self mention missing';
      if (String(own.user_id) !== '0') return 'static user_id "0" missing';
      if ('sec_uid' in own) return 'sec_uid should not be injected into the self mention';
      if (t.fetch.some((e) => LOOKUP_URL.test(e.url)))
        return 'shipped source issued an account lookup request';
      return null;
    },
  },

  {
    name: 'long publish URLs / emit truncation',
    plan: () => ({ json: { user_list: [] } }),
    async run(api) {
      const payload = {
        single_post_req_list: [itemWith({ text: 'long url', markup_text: 'long url' })],
      };
      const body = JSON.stringify(payload);
      const midUrl = PUBLISH_URL + '&trace=' + 'b'.repeat(80);
      const longUrl = PUBLISH_URL + '&trace=' + 'a'.repeat(300);
      const resultA = await settle(api.fetch(midUrl, { method: 'POST', body }));
      const resultB = await settle(api.fetch(longUrl, { method: 'POST', body }));
      return { results: [resultA, resultB] };
    },
    expect(t) {
      const processed = t.messages.filter((m) => m.data.type === 'PUBLISH_PROCESSED');
      if (processed.length !== 2) return `expected 2 publish events, got ${processed.length}`;
      const [mid, long] = processed.map((m) => m.data.url);
      if (mid.length !== PUBLISH_URL.length + '&trace='.length + 80)
        return `mid-length URL was altered (${mid.length} chars)`;
      if (long.length !== 240) return `long URL should be capped at 240 chars, got ${long.length}`;
      if (!long.startsWith(PUBLISH_URL)) return 'truncation dropped the URL prefix';
      if (t.results.some((r) => r.state !== 'fulfilled')) return 'calls should fulfil';
      return null;
    },
  },

  {
    name: 'item-level text_extra + alias offsets',
    plan: () => ({ json: { user_list: [] } }),
    async run(api) {
      const payload = {
        single_post_req_list: [
          {
            single_post_feature_info: { text: `@${HANDLE} check this out` },
            text_extra: [
              {
                start: 0,
                end: 1 + HANDLE.length,
                type: 0,
                hashtag_name: HANDLE,
                user_id: UID,
                tag_id: '0',
              },
            ],
          },
        ],
      };
      const init = { method: 'POST', body: JSON.stringify(payload) };
      api.watch('payload', payload);
      const result = await settle(api.fetch(PUBLISH_URL, init));
      return { results: [result] };
    },
    expect(t) {
      const processed = t.messages.filter((m) => m.data.type === 'PUBLISH_PROCESSED');
      if (processed.length !== 1 || processed[0].data.changed !== true)
        return 'expected one changed publish event';
      const forwarded = t.fetch.filter((e) => e.url === PUBLISH_URL).pop();
      const info = JSON.parse(forwarded.body).single_post_req_list[0].single_post_feature_info;
      const own = info.text_extra.filter((e) => e.hashtag_name === HANDLE);
      if (own.length !== 1) return `expected one self mention, got ${own.length}`;
      const at = info.text.lastIndexOf('@' + HANDLE);
      if (own[0].start !== at) return 'mention offsets do not address the signature alias';
      if (own[0].end !== at + 1 + HANDLE.length) return 'mention end offset is wrong';
      return null;
    },
  },
];

// ---------------------------------------------------------------------------
// invariants
// ---------------------------------------------------------------------------

function mentionOffsetProblems(transcript) {
  const problems = [];
  for (const entry of transcript.fetch) {
    if (typeof entry.body !== 'string' || !entry.body.includes(SIGNATURE_TEXT)) continue;
    let payload;
    try {
      payload = JSON.parse(entry.body);
    } catch {
      continue;
    }
    const items = Array.isArray(payload && payload.single_post_req_list)
      ? payload.single_post_req_list
      : [];
    for (const item of items) {
      const info = item && item.single_post_feature_info;
      if (!info || typeof info.text !== 'string') continue;
      for (const mention of info.text_extra || []) {
        if (!mention || mention.hashtag_name !== HANDLE || mention.type !== 0) continue;
        const slice = info.text.slice(mention.start, mention.end);
        if (slice !== '@' + HANDLE) {
          problems.push(
            `${entry.url}: mention [${mention.start},${mention.end}] slices ${JSON.stringify(
              slice
            )}`
          );
        }
      }
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// runner
// ---------------------------------------------------------------------------

function load(file, label) {
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch (error) {
    console.error(
      `cannot read ${label} at ${path.relative(ROOT, file)} (${error.code || error.message})`
    );
    process.exit(1);
  }
  return {
    source: bytes.toString('utf8'),
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    filename: path.relative(ROOT, file),
  };
}

const original = load(ORIGINAL_PATH, 'the preserved original');
const shipped = load(SHIPPED_PATH, 'the shipped source');

// The intentional deltas from the v1.5.x rebrand are the postMessage source
// label, the caption signature prefix, and the account handle. Assert both sides
// carry the expected values so a partial rename (or an accidental revert) fails loudly.
if (!original.source.includes('HIDZZ_PAGE_HOOK') || !shipped.source.includes('MACENG_PAGE_HOOK')) {
  console.error('  ! expected original source to use HIDZZ_PAGE_HOOK and shipped source to use MACENG_PAGE_HOOK');
  console.error(`      original has HIDZZ_PAGE_HOOK: ${original.source.includes('HIDZZ_PAGE_HOOK')}`);
  console.error(`      shipped has MACENG_PAGE_HOOK: ${shipped.source.includes('MACENG_PAGE_HOOK')}`);
  process.exit(1);
}
if (!original.source.includes(HANDLE) || !shipped.source.includes(SHIPPED_HANDLE) || shipped.source.includes(HANDLE)) {
  console.error(`  ! expected original handle ${HANDLE} and shipped handle ${SHIPPED_HANDLE}`);
  console.error(`      original has ${HANDLE}: ${original.source.includes(HANDLE)}`);
  console.error(`      shipped has ${SHIPPED_HANDLE}: ${shipped.source.includes(SHIPPED_HANDLE)}`);
  console.error(`      shipped still has ${HANDLE}: ${shipped.source.includes(HANDLE)}`);
  process.exit(1);
}
const originalHasSignature =
  original.source.includes(SIGNATURE) || original.source.includes(ORIGINAL_SIGNATURE_ESCAPED);
if (shipped.source.includes('/api/upload/search/') || shipped.source.includes('/api/search/user/full/') || shipped.source.includes('resolveAccounts')) {
  console.error('  ! shipped source must not contain account lookup code/search URLs (v1.9.0 removed it)');
  process.exit(1);
}
if (!shipped.source.includes(SHIPPED_SIGNATURE) || shipped.source.includes(SIGNATURE) || !originalHasSignature) {
  console.error(`  ! expected shipped signature ${SHIPPED_SIGNATURE} (without old ${SIGNATURE}) and original signature ${SIGNATURE}`);
  console.error(`      original has ${SIGNATURE} or ${ORIGINAL_SIGNATURE_ESCAPED}: ${originalHasSignature}`);
  console.error(`      shipped has ${SHIPPED_SIGNATURE}: ${shipped.source.includes(SHIPPED_SIGNATURE)}`);
  console.error(`      shipped still has ${SIGNATURE}: ${shipped.source.includes(SIGNATURE)}`);
  process.exit(1);
}
// For the equivalence comparison the shipped signature prefix and regex, and the
// shipped handle, are mapped back to the frozen original's values so the rebrand
// cannot make the transcripts differ. The real shipped pieces are verified
// separately below.
const shippedForCompare = {
  ...shipped,
  source: shipped.source
    .split(SHIPPED_SIGNATURE).join(SIGNATURE)
    .split('Upload\\s*(?:Maceng\\s*)?Method').join('Upload\\s*Method')
    .split(SHIPPED_HANDLE).join(HANDLE),
  filename: `${shipped.filename} (signature ${SHIPPED_SIGNATURE} -> ${SIGNATURE}, handle ${SHIPPED_HANDLE} -> ${HANDLE} for comparison)`,
};

console.log('MACENG page-hook equivalence oracle');
if (!original.sha256.startsWith(ORIGINAL_SHA256_PREFIX) || original.size !== ORIGINAL_SIZE) {
  console.error(`  ! ${original.filename} does not match the pinned original`);
  console.error(`      expected sha256:${ORIGINAL_SHA256_PREFIX}… (${ORIGINAL_SIZE} bytes)`);
  console.error(`      actual   sha256:${original.sha256} (${original.size} bytes)`);
  console.error('  Refusing to run: a substituted or truncated original cannot prove equivalence.');
  process.exit(1);
}
console.log(
  `  original: ${original.filename}  ${original.size} bytes  sha256:${original.sha256}  (pinned ${ORIGINAL_SHA256_PREFIX}…)`
);
console.log(`  shipped:  ${shipped.filename}  ${shipped.size} bytes  sha256:${shipped.sha256}`);
console.log(
  '  mode: preserved original fixture vs current shipped source\n'
);

const rows = [];
let failures = 0;

for (const caseDef of CASES) {
  const outcomes = [];
  for (const source of [original, shippedForCompare]) {
    try {
      const { api, records } = createEnv(caseDef, source, { enableSign: true });
      // Let the load-time account lookup settle before the case drives the hook.
      for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
      const { results = [] } = (await caseDef.run(api)) || {};
      outcomes.push({
        transcript: stripLookupCalls({
          fetch: records.fetch,
          xhr: records.xhr,
          messages: records.messages,
          receivers: records.receiver,
          results,
          mutations: snapshotMutations(records),
        }),
      });
    } catch (error) {
      outcomes.push({ error: String((error && error.stack) || error) });
    }
  }

  const [originalOutcome, shippedOutcome] = outcomes;
  const problems = [];

  if (originalOutcome.error) problems.push(`original crashed: ${originalOutcome.error}`);
  if (shippedOutcome.error) problems.push(`shipped crashed: ${shippedOutcome.error}`);

  let difference = null;
  if (!originalOutcome.error && !shippedOutcome.error) {
    if (!isDeepStrictEqual(stable(originalOutcome.transcript), stable(shippedOutcome.transcript))) {
      difference = firstDifference(
        stable(originalOutcome.transcript),
        stable(shippedOutcome.transcript)
      );
      problems.push(
        `transcript mismatch at ${difference.path}: original=${JSON.stringify(
          difference.left
        )} shipped=${JSON.stringify(difference.right)}`
      );
    }
    const rejection = caseDef.expect ? caseDef.expect(originalOutcome.transcript) : null;
    if (rejection) problems.push(`original behaviour: ${rejection}`);
    if (caseDef.expect) {
      const shippedRejection = caseDef.expect(shippedOutcome.transcript);
      if (shippedRejection) problems.push(`shipped behaviour: ${shippedRejection}`);
    }
    const offsetProblems = [
      ...mentionOffsetProblems(originalOutcome.transcript).map((p) => `original: ${p}`),
      ...mentionOffsetProblems(shippedOutcome.transcript).map((p) => `shipped: ${p}`),
    ];
    problems.push(...offsetProblems);
  }

  const ok = problems.length === 0;
  if (!ok) failures++;

  const t = shippedOutcome.transcript || {};
  rows.push({
    name: caseDef.name,
    fetch: t.fetch ? t.fetch.length : 0,
    xhr: t.xhr ? t.xhr.length : 0,
    messages: t.messages ? t.messages.length : 0,
    mutations: t.mutations
      ? t.mutations.filter((m) => m.paths.length).map((m) => `${m.label}:${m.paths.join('|')}`)
      : [],
    ok,
    problems,
  });

  if (!ok || VERBOSE) {
    console.log(`\n--- ${caseDef.name} ---`);
    for (const problem of problems) console.log(`  ! ${problem}`);
    if (VERBOSE && t.fetch) {
      console.log('  fetch:', JSON.stringify(stable(t.fetch), null, 1).slice(0, 4000));
      console.log('  xhr:', JSON.stringify(stable(t.xhr), null, 1));
      console.log('  messages:', JSON.stringify(stable(t.messages), null, 1));
      console.log('  results:', JSON.stringify(stable(t.results), null, 1));
      console.log('  mutations:', JSON.stringify(stable(t.mutations), null, 1));
    }
  }
}

// real shipped signature/handle check: the unmodified shipped source must sign
// with " UploadMacengMethod @maceng.3gp", mention hashtag_name maceng.3gp with
// offsets that slice to it, keep the old prefix out of the body, use user_id '0'
// and issue no account lookup. Seeded captions additionally prove
// that legacy ✦ Upload Method @hidzz.kyy and new-signature captions are both
// cleaned before the single new signature is appended.
{
  const caseDef = CASES[0];
  const problems = [];
  let transcript = {};
  try {
    const { api, records } = createEnv(caseDef, shipped, { enableSign: true });
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
    await caseDef.run(api);
    transcript = {
      fetch: records.fetch,
      xhr: records.xhr,
      messages: records.messages,
      receivers: records.receiver,
      results: [],
      mutations: snapshotMutations(records),
    };
    const lookupHits = transcript.fetch.filter((e) => LOOKUP_URL.test(e.url));
    if (lookupHits.length) problems.push(`unexpected account lookup request(s): ${lookupHits.length}`);
    const forwarded = transcript.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!forwarded || typeof forwarded.body !== 'string') problems.push('no publish body forwarded');
    else {
      const sig = SHIPPED_SIGNATURE + '@' + SHIPPED_HANDLE;
      if (!forwarded.body.includes(sig)) problems.push('signature with new prefix and handle missing');
      if (forwarded.body.includes(SIGNATURE) || forwarded.body.includes(SIGNATURE + '@' + SHIPPED_HANDLE))
        problems.push('old signature prefix still present in body');
      const info = JSON.parse(forwarded.body).single_post_req_list[0].single_post_feature_info;
      const own = (info.text_extra || []).filter((e) => e.hashtag_name === SHIPPED_HANDLE);
      if (own.length !== 1) problems.push(`expected one ${SHIPPED_HANDLE} mention, got ${own.length}`);
      else {
        const slice = info.text.slice(own[0].start, own[0].end);
        if (slice !== '@' + SHIPPED_HANDLE) problems.push(`mention slice is ${JSON.stringify(slice)}`);
        if (String(own[0].user_id) !== '0') problems.push('mention user_id should be "0" (no lookup)');
        if ('sec_uid' in own[0]) problems.push('mention should not carry sec_uid');
      }
      if (info.text_extra.some((e) => e.hashtag_name === HANDLE)) problems.push('stale old handle mention present');
    }
  } catch (error) {
    problems.push(`crashed: ${String((error && error.stack) || error)}`);
  }

  const runSeededShipped = async (text) => {
    const caseDef = {
      name: 'seeded-caption',
      plan: () => ({ json: { user_list: [] } }),
      async run(api) {
        const payload = {
          single_post_req_list: [itemWith({ text, markup_text: text, text_extra: [] })],
        };
        const init = { method: 'POST', body: JSON.stringify(payload) };
        return { results: [await settle(api.fetch(PUBLISH_URL, init))] };
      },
    };
    const { api, records } = createEnv(caseDef, shipped, { enableSign: true });
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
    await caseDef.run(api);
    const forwarded = records.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!forwarded || typeof forwarded.body !== 'string') return null;
    return {
      body: forwarded.body,
      info: JSON.parse(forwarded.body).single_post_req_list[0].single_post_feature_info,
    };
  };

  try {
    const legacy = await runSeededShipped('legacy caption\n\n✦ Upload Method @hidzz.kyy');
    if (!legacy) problems.push('legacy-seeded publish body not forwarded');
    else {
      const { body, info } = legacy;
      const newSig = SHIPPED_SIGNATURE + '@' + SHIPPED_HANDLE;
      const newOccurrences = info.text.split(SHIPPED_SIGNATURE).length - 1;
      if (newOccurrences !== 1)
        problems.push(`legacy seed: expected exactly one new signature in text, got ${newOccurrences}`);
      if (!info.text.endsWith(newSig)) problems.push('legacy seed: text does not end with new signature');
      if (info.text.includes('✦ Upload Method') || body.includes('✦ Upload Method'))
        problems.push('legacy seed: old prefix still present');
      if (info.text.includes('@hidzz.kyy') || body.includes('hidzz.kyy'))
        problems.push('legacy seed: old handle mention still present');
      if (info.markup_text.includes('✦ Upload Method'))
        problems.push('legacy seed: old prefix still present in markup');
    }

    const seededNew = await runSeededShipped('new caption\n\n' + SHIPPED_SIGNATURE + '@' + SHIPPED_HANDLE);
    if (!seededNew) problems.push('new-seeded publish body not forwarded');
    else {
      const { info } = seededNew;
      const newOccurrences = info.text.split(SHIPPED_SIGNATURE).length - 1;
      if (newOccurrences !== 1)
        problems.push(`new seed: expected exactly one signature in text, got ${newOccurrences}`);
      const markupOccurrences = info.markup_text.split(SHIPPED_SIGNATURE).length - 1;
      if (markupOccurrences !== 1)
        problems.push(`new seed: expected exactly one signature in markup, got ${markupOccurrences}`);
      if (info.text.includes('✦ Upload Method'))
        problems.push('new seed: old prefix unexpectedly present');
    }
  } catch (error) {
    problems.push(`seeded checks crashed: ${String((error && error.stack) || error)}`);
  }
  const ok = problems.length === 0;
  if (!ok) failures++;
  rows.push({
    name: 'shipped-handle @' + SHIPPED_HANDLE,
    fetch: transcript.fetch ? transcript.fetch.length : 0,
    xhr: transcript.xhr ? transcript.xhr.length : 0,
    messages: transcript.messages ? transcript.messages.length : 0,
    mutations: [],
    ok,
    problems,
  });
  if (!ok) {
    console.log('\n--- shipped-handle ---');
    for (const p of problems) console.log(`  ! ${p}`);
  }
}

// ---------------------------------------------------------------------------
// shipped-only mitigation tests (opt-in caption signing, default OFF)
// ---------------------------------------------------------------------------

const SHIPPED_SIGNATURE_TEXT = SHIPPED_SIGNATURE + '@' + SHIPPED_HANDLE;
const shippedResolvePlan = () => ({ json: { user_list: [] } });
function shippedOwnMentionProblem(body) {
  let info;
  try {
    info = JSON.parse(body).single_post_req_list[0].single_post_feature_info;
  } catch (_) {
    return 'publish body is not parseable JSON';
  }
  const own = (info.text_extra || []).find(
    (e) => e && e.type === 0 && e.hashtag_name === SHIPPED_HANDLE
  );
  if (!own) return 'self mention missing';
  if (String(own.user_id) !== '0') return 'mention user_id should be static "0" (no lookup)';
  if ('sec_uid' in own) return 'mention should not carry sec_uid';
  return null;
}

const flushEnv = async () => {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
};

function makePublish(prefix) {
  const payload = {
    single_post_req_list: [
      itemWith({
        text: prefix + ' caption',
        markup_text: prefix + ' caption',
        text_extra: [foreignMention()],
      }),
    ],
  };
  return { payload, body: JSON.stringify(payload) };
}

function addShippedOnlyRow(name, problems, summary = {}) {
  const ok = problems.length === 0;
  if (!ok) failures++;
  rows.push({
    name,
    fetch: summary.fetch || 0,
    xhr: summary.xhr || 0,
    messages: summary.messages || 0,
    mutations: summary.mutations || [],
    ok,
    problems,
  });
  if (!ok) {
    console.log(`\n--- ${name} ---`);
    for (const problem of problems) console.log(`  ! ${problem}`);
  }
}

// 1. default OFF: no hooks, no requests, byte-identical publish payloads.
{
  const problems = [];
  let summary = {};
  try {
    const { api, records } = createEnv({ plan: shippedResolvePlan }, shipped);
    await flushEnv();

    if (records.fetch.length !== 0)
      problems.push(`default off issued ${records.fetch.length} fetch call(s) at load`);
    if (records.xhr.length !== 0)
      problems.push(`default off issued ${records.xhr.length} XHR call(s) at load`);
    if (records.messages.length !== 0)
      problems.push(`default off emitted ${records.messages.length} message(s) at load`);
    if (api.window.fetch !== api.initialFetch) problems.push('default off replaced window.fetch');
    if (api.XMLHttpRequest.prototype.open !== api.initialOpen)
      problems.push('default off replaced XMLHttpRequest.prototype.open');
    if (api.XMLHttpRequest.prototype.send !== api.initialSend)
      problems.push('default off replaced XMLHttpRequest.prototype.send');

    const publish = makePublish('off-fetch');
    const init = { method: 'POST', body: publish.body };
    api.watch('offPayload', publish.payload);
    api.watch('offInit', init);
    await settle(api.fetch(PUBLISH_URL, init));
    const forwarded = records.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!forwarded) problems.push('default off did not forward the publish fetch');
    else {
      if (forwarded.body !== publish.body)
        problems.push('default off rewrote the publish fetch body');
      if (forwarded.body.includes(SHIPPED_SIGNATURE))
        problems.push('default off injected the signature');
      if (forwarded.body.includes(SHIPPED_HANDLE))
        problems.push('default off injected the account mention');
    }

    const xhrBody = JSON.stringify(makePublish('off-xhr').payload);
    const xhr = new api.XMLHttpRequest();
    xhr.open('POST', PUBLISH_URL, true);
    xhr.send(xhrBody);
    const xhrEntry = records.xhr.pop();
    if (!xhrEntry || xhrEntry.body !== xhrBody)
      problems.push('default off rewrote the publish XHR body');
    if (records.xhr.length !== 0)
      problems.push(`default off recorded ${records.xhr.length} extra XHR call(s)`);

    const searches = records.fetch.filter(
      (e) =>
        e.url.includes('/api/upload/search/user/') || e.url.includes('/api/search/user/full/')
    );
    if (searches.length !== 0)
      problems.push(`default off issued ${searches.length} account search request(s)`);
    const processed = records.messages.filter(
      (m) => m.data && m.data.type === 'PUBLISH_PROCESSED'
    );
    if (processed.length !== 0)
      problems.push(`default off emitted ${processed.length} PUBLISH_PROCESSED message(s)`);
    if (records.messages.length !== 0)
      problems.push(`default off emitted messages: ${JSON.stringify(records.messages)}`);

    const mutations = snapshotMutations(records)
      .filter((m) => m.paths.length)
      .map((m) => `${m.label}:${m.paths.join('|')}`);
    if (mutations.length !== 0) problems.push(`default off mutated inputs: ${mutations.join(', ')}`);
    summary = {
      fetch: records.fetch.length,
      xhr: 1,
      messages: records.messages.length,
      mutations,
    };
  } catch (error) {
    problems.push(`crashed: ${String((error && error.stack) || error)}`);
  }
  addShippedOnlyRow('shipped default OFF', problems, summary);
}

// 2. enable -> signed/mention + one lookup; disable -> originals restored and
//    publish untouched; re-enable -> clean single wrap.
{
  const problems = [];
  let summary = {};
  try {
    const { api, records } = createEnv({ plan: shippedResolvePlan }, shipped);
    await flushEnv();

    api.sendConfig(true);
    await flushEnv();

    if (api.window.fetch === api.initialFetch)
      problems.push('enable did not install the fetch wrapper');
    if (api.XMLHttpRequest.prototype.open === api.initialOpen)
      problems.push('enable did not install XHR.open');
    if (api.XMLHttpRequest.prototype.send === api.initialSend)
      problems.push('enable did not install XHR.send');

    const searches = () =>
      records.fetch.filter(
        (e) =>
          e.url.includes('/api/upload/search/user/') || e.url.includes('/api/search/user/full/')
      );
    const afterEnableSearches = searches();
    if (afterEnableSearches.length !== 0)
      problems.push(`enable should not trigger an account search, got ${afterEnableSearches.length}`);

    const first = makePublish('enabled');
    api.watch('firstPayload', first.payload);
    await settle(api.fetch(PUBLISH_URL, { method: 'POST', body: first.body }));
    const forwardedFirst = records.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!forwardedFirst || typeof forwardedFirst.body !== 'string')
      problems.push('enabled publish was not forwarded');
    else {
      if (!forwardedFirst.body.includes(SHIPPED_SIGNATURE_TEXT))
        problems.push('enabled publish body lacks the signature/mention');
      const mentionProblem = shippedOwnMentionProblem(forwardedFirst.body);
      if (mentionProblem) problems.push('enabled publish mention: ' + mentionProblem);
      if (searches().length !== 0)
        problems.push(`enabled publish issued ${searches().length} account search request(s)`);
      const info = JSON.parse(forwardedFirst.body).single_post_req_list[0]
        .single_post_feature_info;
      const own = (info.text_extra || []).filter((e) => e.hashtag_name === SHIPPED_HANDLE);
      if (own.length !== 1)
        problems.push(`enabled publish expected one mention, got ${own.length}`);
    }
    const processedFirst = records.messages.filter(
      (m) => m.data && m.data.type === 'PUBLISH_PROCESSED'
    );
    if (processedFirst.length !== 1 || processedFirst[0].data.changed !== true)
      problems.push(
        `enabled publish expected one changed PUBLISH_PROCESSED, got ${processedFirst.length}`
      );

    // disable: hooks restored to the original functions, processing stops
    api.sendConfig(false);
    if (api.window.fetch !== api.initialFetch)
      problems.push('disable did not restore window.fetch');
    if (api.XMLHttpRequest.prototype.open !== api.initialOpen)
      problems.push('disable did not restore XHR.open');
    if (api.XMLHttpRequest.prototype.send !== api.initialSend)
      problems.push('disable did not restore XHR.send');

    const searchCountDisabled = searches().length;
    const messageCountDisabled = records.messages.length;

    const second = makePublish('disabled');
    const secondInit = { method: 'POST', body: second.body };
    api.watch('secondPayload', second.payload);
    api.watch('secondInit', secondInit);
    await settle(api.fetch(PUBLISH_URL, secondInit));
    const forwardedSecond = records.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!forwardedSecond || forwardedSecond.body !== second.body)
      problems.push('disabled publish body was rewritten');
    if (records.messages.length !== messageCountDisabled)
      problems.push(
        `disabled publish emitted ${records.messages.length - messageCountDisabled} message(s)`
      );
    if (searches().length !== searchCountDisabled)
      problems.push('disabled state issued a new account search');

    const xhrBody = JSON.stringify(makePublish('disabled-xhr').payload);
    const xhr = new api.XMLHttpRequest();
    xhr.open('POST', PUBLISH_URL, true);
    xhr.send(xhrBody);
    const xhrEntry = records.xhr.pop();
    if (!xhrEntry || xhrEntry.body !== xhrBody)
      problems.push('disabled publish rewrote the XHR body');

    // re-enable: clean reinstall, no double wrap
    api.sendConfig(true);
    await flushEnv();
    if (api.window.fetch === api.initialFetch)
      problems.push('re-enable did not reinstall the fetch wrapper');
    if (api.XMLHttpRequest.prototype.open === api.initialOpen)
      problems.push('re-enable did not reinstall XHR.open');
    if (api.XMLHttpRequest.prototype.send === api.initialSend)
      problems.push('re-enable did not reinstall XHR.send');

    const messagesBeforeThird = records.messages.length;
    const third = makePublish('re-enabled');
    await settle(api.fetch(PUBLISH_URL, { method: 'POST', body: third.body }));
    const forwardedThird = records.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!forwardedThird || typeof forwardedThird.body !== 'string')
      problems.push('re-enabled publish was not forwarded');
    else {
      const info = JSON.parse(forwardedThird.body).single_post_req_list[0]
        .single_post_feature_info;
      const occurrences = info.text.split(SHIPPED_SIGNATURE).length - 1;
      if (occurrences !== 1)
        problems.push(`re-enabled publish produced ${occurrences} signatures (double wrap?)`);
      const own = (info.text_extra || []).filter((e) => e.hashtag_name === SHIPPED_HANDLE);
      if (own.length !== 1)
        problems.push(`re-enabled publish expected one mention, got ${own.length}`);
    }
    const newMessages = records.messages.slice(messagesBeforeThird);
    const processedThird = newMessages.filter(
      (m) => m.data && m.data.type === 'PUBLISH_PROCESSED'
    );
    if (processedThird.length !== 1)
      problems.push(
        `re-enabled publish emitted ${processedThird.length} PUBLISH_PROCESSED messages (double wrap?)`
      );
    else if (processedThird[0].data.changed !== true)
      problems.push('re-enabled publish should report changed:true');

    const mutations = snapshotMutations(records)
      .filter((m) => m.paths.length)
      .map((m) => `${m.label}:${m.paths.join('|')}`);
    if (mutations.some((m) => m.startsWith('second')))
      problems.push('disabled publish mutated its input');
    summary = {
      fetch: records.fetch.length,
      xhr: 1,
      messages: records.messages.length,
      mutations,
    };
  } catch (error) {
    problems.push(`crashed: ${String((error && error.stack) || error)}`);
  }
  addShippedOnlyRow('shipped enable -> disable -> enable', problems, summary);
}

// 3. malformed config messages are ignored and leave the state unchanged.
{
  const problems = [];
  let summary = {};
  try {
    const { api, records } = createEnv({ plan: shippedResolvePlan }, shipped);
    await flushEnv();

    const malformed = [
      { data: { source: 'MACENG_SIGN_SETTING', enabled: 'true' } },
      { data: { source: 'MACENG_SIGN_SETTING' } },
      { data: { source: 'OTHER', enabled: true } },
      { data: null },
      { data: 'MACENG_SIGN_SETTING' },
      { data: { source: 'MACENG_SIGN_SETTING', enabled: true }, sourceOverride: {} },
      { data: { source: 'MACENG_SIGN_SETTING', enabled: 1 } },
    ];
    for (const message of malformed) api.dispatchMessage(message.data, message.sourceOverride);

    if (api.window.fetch !== api.initialFetch)
      problems.push('malformed message enabled the hook (window.fetch replaced)');
    if (api.XMLHttpRequest.prototype.open !== api.initialOpen)
      problems.push('malformed message replaced XHR.open');
    const offPublish = makePublish('malformed-off');
    await settle(api.fetch(PUBLISH_URL, { method: 'POST', body: offPublish.body }));
    const offForwarded = records.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!offForwarded || offForwarded.body !== offPublish.body)
      problems.push('malformed message caused publish rewriting');
    if (records.messages.length !== 0)
      problems.push(`malformed message emitted ${records.messages.length} message(s)`);

    api.sendConfig(true);
    await flushEnv();
    if (api.window.fetch === api.initialFetch)
      problems.push('valid enable after malformed messages did not install the hook');
    const searchCount = () =>
      records.fetch.filter((e) => LOOKUP_URL.test(e.url)).length;
    const searchesEnabled = searchCount();
    if (searchesEnabled !== 0)
      problems.push(`enabled state issued ${searchesEnabled} account search request(s)`);
    for (const message of malformed) api.dispatchMessage(message.data, message.sourceOverride);
    if (api.window.fetch === api.initialFetch)
      problems.push('malformed message disabled the hook');
    if (api.XMLHttpRequest.prototype.open === api.initialOpen)
      problems.push('malformed message restored XHR.open while enabled');
    if (searchCount() !== 0)
      problems.push('malformed message triggered an account lookup');

    const onPublish = makePublish('malformed-on');
    await settle(api.fetch(PUBLISH_URL, { method: 'POST', body: onPublish.body }));
    const onForwarded = records.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!onForwarded || !onForwarded.body.includes(SHIPPED_SIGNATURE_TEXT))
      problems.push('enabled state stopped signing after malformed messages');
    else {
      const mentionProblem = shippedOwnMentionProblem(onForwarded.body);
      if (mentionProblem) problems.push('enabled publish mention: ' + mentionProblem);
    }
    const processed = records.messages.filter(
      (m) => m.data && m.data.type === 'PUBLISH_PROCESSED'
    );
    if (processed.length !== 1) problems.push(`expected one PUBLISH_PROCESSED, got ${processed.length}`);

    summary = { fetch: records.fetch.length, xhr: records.xhr.length, messages: records.messages.length };
  } catch (error) {
    problems.push(`crashed: ${String((error && error.stack) || error)}`);
  }
  addShippedOnlyRow('shipped malformed config ignored', problems, summary);
}

// 4. dataset macengSign=1 at startup enables the hook (fallback channel).
{
  const problems = [];
  let summary = {};
  try {
    const { api, records } = createEnv({ plan: shippedResolvePlan }, shipped, {
      dataset: { macengSign: '1' },
    });
    await flushEnv();
    if (api.window.fetch === api.initialFetch)
      problems.push('dataset macengSign=1 did not install the fetch wrapper at startup');
    if (api.XMLHttpRequest.prototype.open === api.initialOpen)
      problems.push('dataset macengSign=1 did not install XHR.open at startup');
    const searchHits = records.fetch.filter((e) => LOOKUP_URL.test(e.url));
    if (searchHits.length !== 0)
      problems.push(`dataset enable should not search accounts, got ${searchHits.length}`);
    const publish = makePublish('dataset');
    await settle(api.fetch(PUBLISH_URL, { method: 'POST', body: publish.body }));
    const forwarded = records.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!forwarded || !forwarded.body.includes(SHIPPED_SIGNATURE_TEXT))
      problems.push('dataset enable did not sign the publish payload');
    else {
      const mentionProblem = shippedOwnMentionProblem(forwarded.body);
      if (mentionProblem) problems.push('dataset publish mention: ' + mentionProblem);
    }
    summary = { fetch: records.fetch.length, xhr: records.xhr.length, messages: records.messages.length };
  } catch (error) {
    problems.push(`crashed: ${String((error && error.stack) || error)}`);
  }
  addShippedOnlyRow('shipped dataset macengSign=1', problems, summary);
}

function rawNormalizePayload(label) {
  return {
    draft: 1,
    canvas_config: { a: 1 },
    vedit_segment_info: { x: 1 },
    cloud_edit_is_use_video_canvas: true,
    enter_post_page_from: 2,
    post_common_info: { post_type: 2, enter_post_page_from: 2 },
    single_post_req_list: [
      itemWith({
        text: label + ' caption',
        markup_text: label + ' caption',
        text_extra: [],
        vedit_segment_info: { y: 1 },
        cloud_edit_is_use_video_canvas: true,
        has_original_audio: 0,
      }),
    ],
  };
}

function normalizedPayloadProblems(body, expectLabel) {
  const problems = [];
  const payload = JSON.parse(body);
  const info = payload.single_post_req_list && payload.single_post_req_list[0]
    && payload.single_post_req_list[0].single_post_feature_info;
  if (payload.draft !== undefined) problems.push('draft was not removed');
  if (payload.canvas_config !== undefined) problems.push('canvas_config was not removed');
  if (payload.vedit_segment_info !== undefined) problems.push('vedit_segment_info was not removed');
  if (payload.cloud_edit_is_use_video_canvas !== false) problems.push('cloud_edit_is_use_video_canvas not false');
  if (payload.enter_post_page_from !== 1) problems.push('enter_post_page_from not 1');
  if (!payload.post_common_info || payload.post_common_info.post_type !== 3)
    problems.push('post_common_info.post_type not 3');
  if (!payload.post_common_info || payload.post_common_info.enter_post_page_from !== 1)
    problems.push('post_common_info.enter_post_page_from not 1');
  if (!info) {
    problems.push('single_post_feature_info missing');
    return problems;
  }
  if (info.vedit_segment_info !== undefined) problems.push('info.vedit_segment_info was not removed');
  if (info.cloud_edit_is_use_video_canvas !== false) problems.push('info.cloud_edit_is_use_video_canvas not false');
  if (info.has_original_audio !== 1) problems.push('info.has_original_audio not 1');
  if (expectLabel && info.text !== expectLabel + ' caption') problems.push('caption text changed by normalize');
  return problems;
}

// 5. normalize payload: default OFF leaves the payload untouched.
{
  const problems = [];
  let summary = {};
  try {
    const { api, records } = createEnv({ plan: shippedResolvePlan }, shipped);
    await flushEnv();
    const body = JSON.stringify(rawNormalizePayload('off'));
    await settle(api.fetch(PUBLISH_URL, { method: 'POST', body }));
    const forwarded = records.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!forwarded || forwarded.body !== body) problems.push('normalize OFF rewrote the publish body');
    if (records.messages.length !== 0) problems.push(`normalize OFF emitted ${records.messages.length} message(s)`);
    if (api.window.fetch !== api.initialFetch) problems.push('normalize OFF replaced window.fetch');
    summary = { fetch: records.fetch.length, xhr: records.xhr.length, messages: records.messages.length };
  } catch (error) {
    problems.push(`crashed: ${String((error && error.stack) || error)}`);
  }
  addShippedOnlyRow('shipped normalize OFF', problems, summary);
}

// 6. normalize ON only (sign OFF): fetch + XHR rewrite, saved sound guard, then OFF restores.
{
  const problems = [];
  let summary = {};
  try {
    const { api, records } = createEnv({ plan: shippedResolvePlan }, shipped);
    await flushEnv();
    api.sendNormalize(true);
    await flushEnv();
    if (api.window.fetch === api.initialFetch) problems.push('normalize ON did not install fetch wrapper');
    if (api.XMLHttpRequest.prototype.open === api.initialOpen) problems.push('normalize ON did not install XHR.open');
    if (records.messages.filter((m) => m.data && m.data.type === 'HOOK_READY').length !== 1)
      problems.push('normalize ON did not emit one HOOK_READY');

    const payload = rawNormalizePayload('norm');
    await settle(api.fetch(PUBLISH_URL, { method: 'POST', body: JSON.stringify(payload) }));
    const forwarded = records.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!forwarded || typeof forwarded.body !== 'string') problems.push('normalize ON did not forward fetch');
    else {
      problems.push(...normalizedPayloadProblems(forwarded.body, 'norm'));
      if (forwarded.body.includes(SHIPPED_SIGNATURE) || forwarded.body.includes(SHIPPED_HANDLE))
        problems.push('normalize-only mode signed the caption');
    }
    const processed = records.messages.filter((m) => m.data && m.data.type === 'PUBLISH_PROCESSED');
    if (processed.length !== 1) problems.push(`normalize fetch expected one PUBLISH_PROCESSED, got ${processed.length}`);
    else if (processed[0].data.changed !== true) problems.push('normalize fetch did not report changed');

    const musicPayload = {
      single_post_req_list: [itemWith({
        text: 'sound', markup_text: 'sound', text_extra: [],
        music_info: { id: 12345 }, has_original_audio: 0,
      })],
      feature_common_info_list: [{
        vedit_common_info: { tiktok_snap_shot_lite_params: { a: 1 }, application: 2 },
      }],
    };
    const xhr = new api.XMLHttpRequest();
    xhr.open('POST', PUBLISH_URL, true);
    xhr.send(JSON.stringify(musicPayload));
    const xhrEntry = records.xhr.pop();
    if (!xhrEntry || typeof xhrEntry.body !== 'string') problems.push('normalize ON did not forward XHR');
    else {
      const got = JSON.parse(xhrEntry.body);
      const mi = got.single_post_req_list[0].single_post_feature_info.music_info;
      if (mi.music_id_string !== '12345') problems.push('music_id_string not derived from music id');
      if (got.single_post_req_list[0].single_post_feature_info.has_original_audio !== 0)
        problems.push('external music payload had has_original_audio overwritten');
      const vedit = got.feature_common_info_list && got.feature_common_info_list[0]
        && got.feature_common_info_list[0].vedit_common_info;
      if (!vedit || vedit.tiktok_snap_shot_lite_params !== undefined)
        problems.push('tiktok_snap_shot_lite_params not removed with external music');
      if (!vedit || vedit.application !== 1) problems.push('vedit application not forced to 1 with external music');
    }

    api.sendNormalize(false);
    await flushEnv();
    if (api.window.fetch !== api.initialFetch) problems.push('normalize OFF did not restore window.fetch');
    if (api.XMLHttpRequest.prototype.open !== api.initialOpen)
      problems.push('normalize OFF did not restore XHR.open');
    if (api.XMLHttpRequest.prototype.send !== api.initialSend)
      problems.push('normalize OFF did not restore XHR.send');
    const afterOff = rawNormalizePayload('off2');
    await settle(api.fetch(PUBLISH_URL, { method: 'POST', body: JSON.stringify(afterOff) }));
    const offForwarded = records.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!offForwarded || offForwarded.body !== JSON.stringify(afterOff))
      problems.push('normalize OFF rewrote the publish body after toggle off');
    summary = { fetch: records.fetch.length, xhr: 1, messages: records.messages.length };
  } catch (error) {
    problems.push(`crashed: ${String((error && error.stack) || error)}`);
  }
  addShippedOnlyRow('shipped normalize ON -> OFF', problems, summary);
}

// 7. normalize at startup through the dataset fallback.
{
  const problems = [];
  let summary = {};
  try {
    const { api, records } = createEnv({ plan: shippedResolvePlan }, shipped, {
      dataset: { macengNormalize: '1' },
    });
    await flushEnv();
    if (api.window.fetch === api.initialFetch) problems.push('dataset macengNormalize=1 did not install fetch wrapper');
    const body = JSON.stringify(rawNormalizePayload('data'));
    await settle(api.fetch(PUBLISH_URL, { method: 'POST', body }));
    const forwarded = records.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!forwarded) problems.push('dataset normalize did not forward fetch');
    else problems.push(...normalizedPayloadProblems(forwarded.body, 'data'));
    summary = { fetch: records.fetch.length, xhr: records.xhr.length, messages: records.messages.length };
  } catch (error) {
    problems.push(`crashed: ${String((error && error.stack) || error)}`);
  }
  addShippedOnlyRow('shipped dataset macengNormalize=1', problems, summary);
}

// 8. sign and normalize enabled together apply both transforms once.
{
  const problems = [];
  let summary = {};
  try {
    const { api, records } = createEnv({ plan: shippedResolvePlan }, shipped);
    await flushEnv();
    api.sendConfig(true);
    api.sendNormalize(true);
    await flushEnv();
    const body = JSON.stringify(rawNormalizePayload('both'));
    await settle(api.fetch(PUBLISH_URL, { method: 'POST', body }));
    const forwarded = records.fetch.filter((e) => e.url === PUBLISH_URL).pop();
    if (!forwarded || typeof forwarded.body !== 'string') problems.push('both enabled did not forward fetch');
    else {
      // Structural normalization checks; caption is signed, so skip the text check.
      problems.push(...normalizedPayloadProblems(forwarded.body, null));
      if (!forwarded.body.includes(SHIPPED_SIGNATURE_TEXT))
        problems.push('both enabled did not sign the caption');
      const info = JSON.parse(forwarded.body).single_post_req_list[0].single_post_feature_info;
      if (!info.text.startsWith('both caption')) problems.push('signing lost the original caption text');
    }
    const processed = records.messages.filter((m) => m.data && m.data.type === 'PUBLISH_PROCESSED');
    if (processed.length !== 1) problems.push(`both enabled expected one PUBLISH_PROCESSED, got ${processed.length}`);
    if (records.messages.filter((m) => m.data && m.data.type === 'HOOK_READY').length !== 1)
      problems.push('both enabled expected one HOOK_READY');
    summary = { fetch: records.fetch.length, xhr: records.xhr.length, messages: records.messages.length };
  } catch (error) {
    problems.push(`crashed: ${String((error && error.stack) || error)}`);
  }
  addShippedOnlyRow('shipped sign + normalize', problems, summary);
}

// table
const header = ['#', 'case', 'fetch', 'xhr', 'msg', 'mutated inputs', 'verdict'];
const table = rows.map((row, index) => [
  String(index + 1),
  row.name,
  String(row.fetch),
  String(row.xhr),
  String(row.messages),
  row.mutations.length ? row.mutations.join(', ') : '-',
  row.ok ? 'PASS' : 'FAIL',
]);

const widths = header.map((cell, column) =>
  Math.max(cell.length, ...table.map((line) => line[column].length))
);

const format = (line) =>
  line
    .map((cell, column) =>
      column === 1 ? cell.padEnd(widths[column]) : column === 6 ? cell : cell.padStart(widths[column])
    )
    .join('  ');

console.log('\n' + format(header));
console.log(widths.map((width) => '-'.repeat(width)).join('  '));
for (const line of table) console.log(format(line));

console.log(
  `\n${rows.length - failures}/${rows.length} cases passed: ${
    failures === 0 ? 'all cases passed' : `${failures} failed`
  }`
);

process.exit(failures === 0 ? 0 : 1);
