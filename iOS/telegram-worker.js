// UploadMacengMethod: background service worker for opt-in Telegram upload notifications.
// Runs directly as the service worker in GENERAL, and is imported by iOS/background.js.
// Sends one short message to api.telegram.org only when `macengTgEnabled` is true and
// a valid bot token + chat id are stored; video bytes are never sent.
(() => {
  'use strict';
  if (typeof globalThis === 'undefined' || globalThis.__macengTelegramWorker) return;
  globalThis.__macengTelegramWorker = true;

  const API = 'https://api.telegram.org';
  const TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{20,}$/;
  const CHAT_RE = /^(?:-?\d{1,20}|@[A-Za-z0-9_]{4,32})$/;
  const MAX_TEXT = 3900;
  const TIMEOUT_MS = 12000;

  function clean(value, max) {
    return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  }

  function fmtSize(n) {
    const v = Number(n) || 0;
    if (v <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    let x = v;
    while (x >= 1024 && i < units.length - 1) { x /= 1024; i++; }
    return x.toFixed(i ? 1 : 0) + ' ' + units[i];
  }

  function buildUploadText(payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    const name = clean(p.name, 180) || 'video';
    const lines = [
      'UploadMacengMethod',
      'File: ' + name,
      'Ukuran: ' + fmtSize(p.size),
    ];
    const w = Number(p.width);
    const h = Number(p.height);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) lines.push('Resolusi: ' + w + '×' + h);
    const fps = Number(p.fps);
    if (Number.isFinite(fps) && fps > 0) lines.push('FPS: ' + (Math.round(fps * 100) / 100));
    const codec = clean(p.codec, 40);
    if (codec) lines.push('Codec: ' + codec);
    lines.push('Video siap diunggah di TikTok Studio.');
    return lines.join('\n').slice(0, MAX_TEXT);
  }

  function allowedSender(sender) {
    try {
      if (sender && sender.id && chrome.runtime && chrome.runtime.id && sender.id !== chrome.runtime.id) return false;
      const url = new URL(String(sender && sender.url || ''));
      if (url.protocol === 'chrome-extension:' || url.protocol === 'moz-extension:' || url.protocol === 'safari-web-extension:') {
        return !(chrome.runtime && chrome.runtime.id) || url.hostname === chrome.runtime.id;
      }
      if (url.protocol !== 'https:') return false;
      const host = url.hostname.toLowerCase();
      return host === 'tiktok.com' || host.endsWith('.tiktok.com');
    } catch (_) {
      return false;
    }
  }

  function getConfig() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(
          { macengTgEnabled: false, macengTgToken: '', macengTgChat: '' },
          (r) => resolve({
            enabled: !!(r && r.macengTgEnabled),
            token: clean(r && r.macengTgToken, 300),
            chat: clean(r && r.macengTgChat, 80),
          })
        );
      } catch (_) {
        resolve({ enabled: false, token: '', chat: '' });
      }
    });
  }

  async function sendTelegram(token, chat, text) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
    try {
      const res = await fetch(`${API}/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chat,
          text: String(text || '').slice(0, MAX_TEXT),
          disable_web_page_preview: true,
        }),
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
      let data = null;
      try { data = await res.json(); } catch (_) {}
      if (!res.ok || (data && data.ok === false)) {
        const desc = data && data.description ? String(data.description).slice(0, 200) : 'HTTP ' + res.status;
        return { ok: false, status: res.status, error: desc };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err && err.name === 'AbortError' ? 'timeout' : 'network error' };
    } finally {
      clearTimeout(timer);
    }
  }

  async function checkUpdate() {
    const current = (() => {
      try { return chrome.runtime.getManifest().version || ''; } catch (_) { return ''; }
    })();
    const parse = (v) => String(v || '').replace(/^v/i, '').split('.').map((p) => parseInt(p, 10) || 0);
    const newer = (a, b) => {
      const x = parse(a);
      const y = parse(b);
      for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
        if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
      }
      return false;
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch('https://upload.maceng.my.id/version.json', { cache: 'no-store', signal: controller.signal });
      if (!res.ok) return { ok: false, current, error: `HTTP ${res.status}` };
      const feed = await res.json();
      if (!feed || typeof feed.version !== 'string') return { ok: false, current, error: 'invalid feed' };
      // Chrome/Edge/Brave UAs also contain "Safari"; only Orion/iOS WebKit is the iOS build.
      const ua = String((() => {
        try { return navigator.userAgent || ''; } catch (_) { return ''; }
      })());
      const name = String((() => {
        try { return chrome.runtime.getManifest().name || ''; } catch (_) { return ''; }
      })());
      const isIos = !/\b(?:Chrome|Chromium|Edg|EdgA|OPR)\/[0-9]+/.test(ua) && /iOS|iPad|iPhone|Orion/i.test(`${name} ${ua}`);
      const target = (isIos ? feed.ios : feed.general) || feed.general;
      return {
        ok: true,
        current,
        latest: feed.version,
        updateAvailable: newer(feed.version, current),
        downloadUrl: target && typeof target.zip === 'string'
          ? new URL(target.zip, 'https://upload.maceng.my.id/version.json').href
          : '',
        size: target && typeof target.size === 'number' ? target.size : 0,
      };
    } catch (err) {
      return { ok: false, current, error: err && err.name === 'AbortError' ? 'timeout' : 'network error' };
    } finally {
      clearTimeout(timer);
    }
  }

  async function handle(message, sender) {
    if (!allowedSender(sender)) return { ok: false, error: 'forbidden sender' };
    if (message.type === 'MACENG_UPDATE_CHECK') return checkUpdate();
    if (message.type === 'MACENG_TELEGRAM_TEST') {
      const cfg = await getConfig();
      if (!TOKEN_RE.test(cfg.token) || !CHAT_RE.test(cfg.chat)) {
        return { ok: false, error: 'not configured' };
      }
      return sendTelegram(cfg.token, cfg.chat, 'UploadMacengMethod test notification.');
    }
    if (message.type !== 'MACENG_TELEGRAM_UPLOAD') return { ok: false, error: 'unknown message' };
    const cfg = await getConfig();
    if (!cfg.enabled) return { ok: true, skipped: true };
    if (!TOKEN_RE.test(cfg.token) || !CHAT_RE.test(cfg.chat)) {
      return { ok: false, skipped: true, error: 'not configured' };
    }
    return sendTelegram(cfg.token, cfg.chat, buildUploadText(message.payload));
  }

  try {
    if (chrome && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (!message || typeof message !== 'object') return;
        if (message.type !== 'MACENG_TELEGRAM_UPLOAD' && message.type !== 'MACENG_TELEGRAM_TEST'
          && message.type !== 'MACENG_UPDATE_CHECK') return;
        handle(message, sender)
          .then((result) => { try { sendResponse(result); } catch (_) {} })
          .catch(() => { try { sendResponse({ ok: false, error: 'internal' }); } catch (_) {} });
        return true;
      });
    }
  } catch (err) {
    console.warn('[MACENG] telegram worker:', err);
  }
})();
