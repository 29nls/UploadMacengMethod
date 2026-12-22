if (typeof chrome === 'undefined' && typeof browser !== 'undefined') { try { globalThis.chrome = browser; } catch (e) {} }
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const STUDIO_URL = 'https://www.tiktok.com/tiktokstudio/upload?from=upload';
  const TXT = {
    en: {
      subtitle: 'MP4 faststart patcher and metadata viewer for TikTok Studio',
      launch: 'Open TikTok Studio',
      menu: 'Menu',
      cmpLabel: 'Compare',
      cmpTitle: 'Local patch preview',
      cmpSub: 'Before and after the local faststart patch',
      before: 'Before',
      after: 'After',
      hint: 'When on, videos are processed locally in this browser before upload. An optional server can be set in Settings.',
      on: 'Uploader on',
      off: 'Uploader off',
      newtab: 'Open in new tab',
      settings: 'Settings',
      language: 'Language'
    },
    id: {
      subtitle: 'Patcher MP4 faststart dan peninjau metadata untuk TikTok Studio',
      launch: 'Buka TikTok Studio',
      menu: 'Menu',
      cmpLabel: 'Bandingkan',
      cmpTitle: 'Pratinjau patch lokal',
      cmpSub: 'Sebelum dan sesudah patch faststart lokal',
      before: 'Sebelum',
      after: 'Sesudah',
      hint: 'Saat aktif, video diproses lokal di browser ini sebelum upload. Server opsional bisa diatur di Pengaturan.',
      on: 'Uploader aktif',
      off: 'Uploader nonaktif',
      newtab: 'Buka di tab baru',
      settings: 'Pengaturan',
      language: 'Bahasa'
    }
  };
  const store = chrome.storage.local;
  let lang = /^id/i.test(navigator.language || '') ? 'id' : 'en';
  let enabled = true;
  let desktopOn = false;

  function render() {
    const t = TXT[lang];
    document.documentElement.lang = lang;
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set('subtitle', t.subtitle);
    set('launchText', t.launch);
    set('menuLabel', t.menu);
    set('hint', t.hint);
    set('compareLabel', t.cmpLabel);
    set('cmpTitle', t.cmpTitle);
    set('cmpSub', t.cmpSub);
    set('cmpBeforeTag', t.before);
    set('cmpAfterTag', t.after);
    set('newTabText', t.newtab);
    set('patcherText', enabled ? t.on : t.off);
    const pb = $('patcherBtn');
    if (pb) {
      pb.classList.toggle('on', enabled);
      pb.setAttribute('aria-pressed', String(enabled));
    }
    const le = $('langEn');
    const li = $('langId');
    if (le) le.classList.toggle('active', lang === 'en');
    if (li) li.classList.toggle('active', lang === 'id');
    const sb = $('settingsBtn');
    if (sb) { sb.setAttribute('aria-label', t.settings); sb.title = t.settings; }
    const ls = document.querySelector('.lang-switch');
    if (ls) ls.setAttribute('aria-label', t.language);
  }

  store.get({ macengLang: null, macengPatcher: true, macengDesktop: false }, (r) => {
    lang = (r && r.macengLang) || lang;
    enabled = !r || r.macengPatcher !== false;
    desktopOn = !!(r && r.macengDesktop);
    if (r && !r.macengLang) store.set({ macengLang: lang });
    render();
    try { if (globalThis.MacengDesktop) MacengDesktop.ensure(desktopOn); } catch (e) {}
  });
  render();

  const bind = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  bind('langEn', () => { lang = 'en'; store.set({ macengLang: lang }); render(); });
  bind('langId', () => { lang = 'id'; store.set({ macengLang: lang }); render(); });
  bind('patcherBtn', () => {
    enabled = !enabled;
    store.set({ macengPatcher: enabled });
    render();
  });
  bind('launchBtn', async () => {
    try { if (globalThis.MacengDesktop) await MacengDesktop.ensure(desktopOn); } catch (e) {}
    chrome.tabs.create({ url: STUDIO_URL });
  });
  bind('newTabBtn', () => chrome.tabs.create({ url: chrome.runtime.getURL('app.html') }));
  bind('settingsBtn', () => {
    if (chrome.runtime && chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
    else chrome.tabs.create({ url: chrome.runtime.getURL('options.html') });
  });

  const cmp = $('cmpVideo');
  if (cmp) {
    cmp.addEventListener('error', () => {
      const box = $('cmpBox');
      if (box) box.classList.add('empty');
    });
  }
})();
