// UploadMacengMethod — tests for src/telegram-worker.js (zero dependencies).
// Loads the real service-worker source in a vm sandbox with a fake chrome runtime,
// fake storage, and fake fetch; asserts the opt-in contract and Telegram API shape.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC = readFileSync(path.join(ROOT, 'src/telegram-worker.js'), 'utf8');
const TOKEN = '123456789:AAEEkqS0p8s0Xz8Xq2t7YbF3zq1r2s3d4f5';
const OTHER_TOKEN = '987654321:BBEEkqS0p8s0Xz8Xq2t7YbF3zq1r2s3d4f5';

let pass = 0;
let fail = 0;
function assert(cond, label) {
  if (cond) { pass++; } else { fail++; console.error('FAIL:', label); }
}
function section(name) { console.log('  ' + name); }

function load({ store = {}, fetchImpl, runtimeId = 'extid' } = {}) {
  const listeners = [];
  const storage = { ...store };
  const fetchCalls = [];
  const warnings = [];
  const fetchFn = fetchImpl || (async (url, init) => {
    fetchCalls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) };
  });
  const chrome = {
    runtime: {
      id: runtimeId,
      onMessage: { addListener: (fn) => listeners.push(fn) },
    },
    storage: {
      local: {
        get: (defaults, cb) => {
          const out = {};
          for (const [k, d] of Object.entries(defaults)) out[k] = Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : d;
          cb(out);
        },
      },
    },
  };
  const sandbox = {
    chrome,
    fetch: async (url, init) => { const res = await fetchFn(url, init); return res; },
    URL,
    Promise,
    AbortController,
    setTimeout,
    clearTimeout,
    console: { log: () => {}, warn: (...a) => warnings.push(a.join(' ')), error: () => {} },
    JSON,
    Math,
    Number,
    String,
  };
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'src/telegram-worker.js' });
  const dispatch = (message, sender) => new Promise((resolve) => {
    let called = false;
    for (const fn of listeners) {
      const ret = fn(message, sender, (response) => { called = true; resolve(response); });
      if (called) return;
      if (ret === true) return; // async sendResponse will resolve later
      resolve({ __unhandled: true });
      return;
    }
    resolve({ __no_listener: true });
  });
  return { dispatch, fetchCalls, storage, warnings, listeners };
}

const tiktokSender = { id: 'extid', url: 'https://www.tiktok.com/tiktokstudio/upload' };
const optionsSender = { id: 'extid', url: 'chrome-extension://extid/options.html' };
const uploadPayload = {
  name: 'clip.mp4', size: 5 * 1024 * 1024, width: 1080, height: 1920, fps: 29.97, codec: 'H.264',
};

// 1. Default OFF skips silently and never calls fetch.
section('default OFF skips without network');
{
  const worker = load({ store: { macengTgToken: TOKEN, macengTgChat: '-1001234567890' } });
  const res = await worker.dispatch({ type: 'MACENG_TELEGRAM_UPLOAD', payload: uploadPayload }, tiktokSender);
  assert(res && res.ok === true && res.skipped === true, 'off returns skipped');
  assert(worker.fetchCalls.length === 0, 'off makes zero fetch calls');
}

// 2. Enabled + valid config sends one sendMessage request with metadata only.
section('enabled upload sends Telegram message with metadata');
{
  const worker = load({
    store: { macengTgEnabled: true, macengTgToken: TOKEN, macengTgChat: '-1001234567890' },
  });
  const res = await worker.dispatch({ type: 'MACENG_TELEGRAM_UPLOAD', payload: uploadPayload }, tiktokSender);
  assert(res && res.ok === true, 'upload response ok');
  assert(worker.fetchCalls.length === 1, 'exactly one fetch');
  const call = worker.fetchCalls[0];
  assert(call.url === 'https://api.telegram.org/bot' + TOKEN + '/sendMessage', 'URL uses bot token');
  assert(call.init.method === 'POST', 'POST method');
  assert(call.init.headers['Content-Type'] === 'application/json', 'JSON content type');
  const body = JSON.parse(call.init.body);
  assert(body.chat_id === '-1001234567890', 'chat_id forwarded');
  assert(body.disable_web_page_preview === true, 'preview disabled');
  assert(body.text.includes('clip.mp4'), 'text includes filename');
  assert(body.text.includes('5.0 MB'), 'text includes formatted size');
  assert(body.text.includes('1080×1920'), 'text includes resolution');
  assert(body.text.includes('29.97'), 'text includes fps');
  assert(body.text.includes('H.264'), 'text includes codec');
  assert(!body.text.includes(TOKEN), 'text never contains token');
  assert(!('photo' in body) && !('document' in body) && !('video' in body), 'no media uploaded');
}

// 3. Enabled but missing token/chat -> skipped/not configured, no fetch.
section('missing token or chat never calls fetch');
{
  const worker = load({ store: { macengTgEnabled: true, macengTgToken: TOKEN, macengTgChat: '' } });
  const res = await worker.dispatch({ type: 'MACENG_TELEGRAM_UPLOAD', payload: uploadPayload }, tiktokSender);
  assert(res && res.ok === false && res.skipped === true && res.error === 'not configured', 'missing chat rejected');
  assert(worker.fetchCalls.length === 0, 'no fetch when unconfigured');
}

// 4. Invalid token/chat formats are rejected (prevents URL injection).
section('invalid token/chat rejected');
{
  const bad = load({ store: { macengTgEnabled: true, macengTgToken: '123:short', macengTgChat: '-1001234567890' } });
  const res = await bad.dispatch({ type: 'MACENG_TELEGRAM_UPLOAD', payload: uploadPayload }, tiktokSender);
  assert(res && res.ok === false && res.skipped === true, 'short token rejected');
  assert(bad.fetchCalls.length === 0, 'no fetch for short token');

  const badChat = load({ store: { macengTgEnabled: true, macengTgToken: TOKEN, macengTgChat: 'not a chat id!' } });
  const res2 = await badChat.dispatch({ type: 'MACENG_TELEGRAM_UPLOAD', payload: uploadPayload }, tiktokSender);
  assert(res2 && res2.ok === false && res2.skipped === true, 'bad chat rejected');
  assert(badChat.fetchCalls.length === 0, 'no fetch for bad chat');
}

// 5. Test message works when disabled (configuration check) and fails when not configured.
section('test message channel');
{
  const worker = load({ store: { macengTgEnabled: false, macengTgToken: TOKEN, macengTgChat: '@mychannel' } });
  const res = await worker.dispatch({ type: 'MACENG_TELEGRAM_TEST' }, optionsSender);
  assert(res && res.ok === true, 'test works while notification disabled');
  assert(worker.fetchCalls.length === 1, 'test performs one fetch');
  const body = JSON.parse(worker.fetchCalls[0].init.body);
  assert(body.chat_id === '@mychannel', 'test uses stored chat');
  assert(body.text.includes('test'), 'test text mentions test');
  assert(!body.text.includes(TOKEN), 'test text excludes token');

  const empty = load({ store: { macengTgEnabled: true, macengTgToken: '', macengTgChat: '' } });
  const res2 = await empty.dispatch({ type: 'MACENG_TELEGRAM_TEST' }, optionsSender);
  assert(res2 && res2.ok === false && res2.error === 'not configured', 'test without config rejected');
  assert(empty.fetchCalls.length === 0, 'no fetch for unconfigured test');
}

// 6. Sender validation: foreign web origins forbidden; tiktok + extension page allowed.
section('sender validation');
{
  const worker = load({ store: { macengTgEnabled: true, macengTgToken: TOKEN, macengTgChat: '12345' } });
  for (const sender of [
    { id: 'extid', url: 'https://evil.example/upload' },
    { id: 'extid', url: 'https://evil-tiktok.com/' },
    { id: 'extid', url: 'http://www.tiktok.com/' },
    { id: 'otherid', url: 'https://www.tiktok.com/' },
    { id: 'extid', url: 'chrome-extension://someoneelse/options.html' },
    { id: 'extid', url: 'not a url' },
  ]) {
    const res = await worker.dispatch({ type: 'MACENG_TELEGRAM_UPLOAD', payload: uploadPayload }, sender);
    assert(res && res.ok === false && res.error === 'forbidden sender', 'forbids ' + sender.url + ' id=' + sender.id);
  }
  assert(worker.fetchCalls.length === 0, 'forbidden senders cause no fetch');
  const okRes = await worker.dispatch({ type: 'MACENG_TELEGRAM_UPLOAD', payload: uploadPayload }, tiktokSender);
  assert(okRes && okRes.ok === true, 'tiktok sender allowed');
  const okExt = await worker.dispatch({ type: 'MACENG_TELEGRAM_TEST' }, optionsSender);
  assert(okExt && okExt.ok === true, 'own extension page allowed');
}

// 7. API errors are reported without leaking the token.
section('API error handling');
{
  const worker = load({
    store: { macengTgEnabled: true, macengTgToken: OTHER_TOKEN, macengTgChat: '-1001234567890' },
    fetchImpl: async () => ({
      ok: false, status: 401,
      json: async () => ({ ok: false, description: 'Unauthorized' }),
    }),
  });
  const res = await worker.dispatch({ type: 'MACENG_TELEGRAM_UPLOAD', payload: uploadPayload }, tiktokSender);
  assert(res && res.ok === false && res.status === 401, 'HTTP error surfaced');
  assert(res.error === 'Unauthorized', 'Telegram description surfaced');
  assert(!String(res.error).includes(OTHER_TOKEN), 'error never leaks token');
}

// 8. Network failure/timeouts return a generic error and do not throw.
section('network failure handling');
{
  const worker = load({
    store: { macengTgEnabled: true, macengTgToken: TOKEN, macengTgChat: '12345' },
    fetchImpl: async () => { throw new Error('boom'); },
  });
  const res = await worker.dispatch({ type: 'MACENG_TELEGRAM_UPLOAD', payload: uploadPayload }, tiktokSender);
  assert(res && res.ok === false && res.error === 'network error', 'network error returned');
}

// 9. Unrelated messages are ignored (no listener claim, no fetch).
section('unrelated messages ignored');
{
  const worker = load();
  const res = await worker.dispatch({ type: 'SOMETHING_ELSE', payload: {} }, tiktokSender);
  assert(res && res.__unhandled === true, 'unrelated type not handled');
  assert(worker.fetchCalls.length === 0, 'no fetch for unrelated message');
}

console.log(`\ntest-telegram: ${pass} checks passed, ${fail} failed`);
if (fail) process.exit(1);
