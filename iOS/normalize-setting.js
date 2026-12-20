// UploadMacengMethod: isolated-world bridge for the opt-in publish payload
// normalization setting. Reads chrome.storage.local `macengNormalize` (default
// false) and publishes it to the MAIN-world page hook through
// document.documentElement.dataset.macengNormalize ('1'/'0') and
// window.postMessage({ source: 'MACENG_NORMALIZE_SETTING', enabled }, '*'). No
// other logic, no network.
(() => {
  'use strict';

  const KEY = 'macengNormalize';

  const publish = (enabled) => {
    const on = !!enabled;
    try {
      const root = document.documentElement;
      if (root && root.dataset) root.dataset.macengNormalize = on ? '1' : '0';
    } catch (_) {}
    try {
      window.postMessage({ source: 'MACENG_NORMALIZE_SETTING', enabled: on }, '*');
    } catch (_) {}
  };

  try {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;

    chrome.storage.local.get({ [KEY]: false }, (result) => {
      publish(result && result[KEY]);
    });

    if (chrome.storage.onChanged && typeof chrome.storage.onChanged.addListener === 'function') {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes || !Object.prototype.hasOwnProperty.call(changes, KEY)) return;
        const change = changes[KEY];
        publish(change && change.newValue);
      });
    }
  } catch (_) {}
})();
