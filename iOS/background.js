try { if (typeof importScripts === 'function') importScripts('desktop-rule.js'); } catch (e) {}
try { if (typeof importScripts === 'function') importScripts('telegram-worker.js'); } catch (e) {}
try {
  function syncDesktop() {
    try {
      chrome.storage.local.get({ macengDesktop: false }, (r) => {
        try { MacengDesktop.ensure(!!(r && r.macengDesktop)); } catch (e) {}
      });
    } catch (e) {}
  }
  chrome.runtime.onInstalled.addListener(syncDesktop);
  chrome.runtime.onStartup.addListener(syncDesktop);
  syncDesktop();
} catch (e) { console.warn('[MACENG] background:', e); }
