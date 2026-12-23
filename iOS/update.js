// Update check against upload.maceng.my.id/version.json.
// Compares the published version to the running manifest version and hands back
// the download URL + size. Never installs anything itself: an unpacked extension
// cannot self-install, so the user downloads the ZIP and reloads it.
if (typeof chrome === 'undefined' && typeof browser !== 'undefined') { try { globalThis.chrome = browser; } catch (e) {} }
(() => {
  'use strict';

  const FEED_URL = 'https://upload.maceng.my.id/version.json';
  const TIMEOUT_MS = 8000;

  const parseVersion = (value) => String(value || '')
    .trim()
    .replace(/^v/i, '')
    .split('.')
    .map((part) => parseInt(part, 10))
    .map((n) => (Number.isFinite(n) && n > 0 ? n : 0));

  const compareVersions = (a, b) => {
    const left = parseVersion(a);
    const right = parseVersion(b);
    const len = Math.max(left.length, right.length);
    for (let i = 0; i < len; i += 1) {
      const x = left[i] || 0;
      const y = right[i] || 0;
      if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
  };

  const isNewer = (remote, local) => compareVersions(remote, local) > 0;

  const currentVersion = () => {
    try {
      const manifest = chrome.runtime.getManifest();
      return manifest && manifest.version ? manifest.version : '';
    } catch (_) {
      return '';
    }
  };

  // Chrome/Edge/Brave UAs also contain "Safari", so treat Chromium engines as
  // desktop and only Orion/iOS WebKit as the iOS build.
  const variant = () => {
    try {
      const manifest = chrome.runtime.getManifest();
      const name = String((manifest && manifest.name) || '');
      const ua = String(navigator.userAgent || '');
      if (/\b(?:Chrome|Chromium|Edg|EdgA|OPR)\/[0-9]+/.test(ua)) return 'general';
      if (/iOS|iPad|iPhone|Orion/i.test(`${name} ${ua}`)) return 'ios';
      return 'general';
    } catch (_) {
      return 'general';
    }
  };

  const fetchFeed = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(FEED_URL, { cache: 'no-store', signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data || typeof data.version !== 'string') throw new Error('invalid feed');
      return data;
    } finally {
      clearTimeout(timer);
    }
  };

  // Returns { ok, current, latest, updateAvailable, downloadUrl, size, error }.
  const check = async () => {
    const current = currentVersion();
    try {
      const feed = await fetchFeed();
      const latest = feed.version;
      const target = feed[variant()] || feed.general || null;
      let downloadUrl = '';
      if (target && typeof target.zip === 'string') {
        downloadUrl = new URL(target.zip, FEED_URL).href;
      }
      return {
        ok: true,
        current,
        latest,
        updateAvailable: isNewer(latest, current),
        downloadUrl,
        size: target && typeof target.size === 'number' ? target.size : 0,
      };
    } catch (error) {
      return {
        ok: false,
        current,
        latest: '',
        updateAvailable: false,
        downloadUrl: '',
        size: 0,
        error: error && error.message ? error.message : String(error),
      };
    }
  };

  const api = { check, isNewer, compareVersions, currentVersion, FEED_URL };
  globalThis.MacengUpdate = api;
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || message.type !== 'MACENG_UPDATE_CHECK') return undefined;
      check().then((result) => sendResponse(result)).catch((error) => {
        sendResponse({ ok: false, current: currentVersion(), error: String(error) });
      });
      return true;
    });
  }
})();
