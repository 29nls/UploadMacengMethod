if (typeof chrome === 'undefined' && typeof browser !== 'undefined') { try { globalThis.chrome = browser; } catch (e) {} }
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const STUDIO_URL = 'https://www.tiktok.com/tiktokstudio/upload?from=upload';
  const TXT = {
    en: { subtitle: 'This is an extension to prevent your TikTok videos from being compressed',
          launch: 'LAUNCH TIKTOK STUDIO', menu: 'MENU', cmpLabel: 'COMPARE', cmpTitle: 'SEE THE DIFFERENCE', cmpSub: 'same video better quality', before: 'BEFORE (Normal Upload)', after: 'AFTER (UploadMacengMethod)', hint: 'When ON, videos are patched automatically in TikTok Studio.', on: 'UPLOADER ON', off: 'UPLOADER OFF', newtab: 'OPEN IN NEW TAB', settings: 'Settings', language: 'Language' },
    id: { subtitle: 'Ini adalah ekstensi untuk mencegah video TikTok Anda dikompresi',
          launch: 'LUNCURKAN TIKTOK STUDIO', menu: 'MENU', cmpLabel: 'BANDINGKAN', cmpTitle: 'LIHAT PERBEDAANNYA', cmpSub: 'video sama, kualitas lebih baik', before: 'SEBELUM (Upload Biasa)', after: 'SESUDAH (UploadMacengMethod)', hint: 'Saat AKTIF, video di-patch otomatis di TikTok Studio.', on: 'UPLOADER AKTIF', off: 'UPLOADER MATI', newtab: 'BUKA DI TAB BARU', settings: 'Pengaturan', language: 'Bahasa' }
  };
  const store = chrome.storage.local;
  let lang = /^id/i.test(navigator.language || '') ? 'id' : 'en';
  let enabled = true;

  function render() {
    const t = TXT[lang];
    document.documentElement.lang = lang;
    $('subtitle').textContent = t.subtitle;
    $('launchText').textContent = t.launch;
    $('menuLabel').textContent = t.menu;
    $('hint').textContent = t.hint;
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set('compareLabel', t.cmpLabel); set('cmpTitle', t.cmpTitle); set('cmpSub', t.cmpSub);
    set('cmpBeforeTag', t.before); set('cmpAfterTag', t.after);
    set('cmpBeforeVal', '480p 30fps'); set('cmpAfterVal', '1080p/4K 60/120fps');
    $('newTabText').textContent = t.newtab;
    $('patcherText').textContent = enabled ? t.on : t.off;
    $('patcherBtn').classList.toggle('on', enabled);
    $('patcherBtn').setAttribute('aria-pressed', String(enabled));
    $('langEn').classList.toggle('active', lang === 'en');
    $('langId').classList.toggle('active', lang === 'id');
    const sb = $('settingsBtn');
    if (sb) { sb.setAttribute('aria-label', t.settings); sb.title = t.settings; }
    const ls = document.querySelector('.lang-switch');
    if (ls) ls.setAttribute('aria-label', t.language);
  }

  // language + patcher state are shared with the TikTok Studio card through chrome.storage
  let desktopOn = false;
  store.get({ macengLang: null, macengPatcher: true, macengDesktop: false }, (r) => {
    lang = r.macengLang || lang;
    enabled = r.macengPatcher !== false;
    desktopOn = !!r.macengDesktop;
    if (!r.macengLang) store.set({ macengLang: lang });
    render();
    try { if (globalThis.MacengDesktop) MacengDesktop.ensure(desktopOn); } catch (e) {}
  });
  render();

  $('langEn').onclick = () => { lang = 'en'; store.set({ macengLang: lang }); render(); };
  $('langId').onclick = () => { lang = 'id'; store.set({ macengLang: lang }); render(); };
  $('patcherBtn').onclick = () => { enabled = !enabled; store.set({ macengPatcher: enabled }); render(); };
  $('launchBtn').onclick = async () => {
    // terapkan aturan desktop hanya jika pengguna mengaktifkannya
    try { if (globalThis.MacengDesktop) await MacengDesktop.ensure(desktopOn); } catch (e) {}
    chrome.tabs.create({ url: STUDIO_URL });
  };
  // Video ringan: pause saat halaman tersembunyi, play lagi (dengan jeda) saat kembali.
  // Tanpa polling dan tanpa load() berulang supaya Chrome tidak berat / blackscreen.
  const vids = [];
  function manage(v, onMissing, lazy) {
    let visible = !lazy, retried = false, timer = 0;
    const play = () => { if (document.hidden || !visible) return; const p = v.play(); if (p && p.catch) p.catch(() => {}); };
    v.muted = true; v.removeAttribute('autoplay');
    v.addEventListener('canplay', play, { once: true });
    v.addEventListener('error', () => {
      if (!retried) { retried = true; setTimeout(() => { v.load(); }, 600); }
      else if (onMissing) onMissing();
    });
    if (lazy && 'IntersectionObserver' in window) {
      new IntersectionObserver((en) => {
        visible = en[0].isIntersecting;
        if (visible) play(); else v.pause();
      }, { threshold: 0.25 }).observe(v);
    }
    vids.push({ v, play, setTimer: (t) => { clearTimeout(timer); timer = t; } });
    return vids[vids.length - 1];
  }
  document.addEventListener('visibilitychange', () => {
    vids.forEach((o) => {
      if (document.hidden) { o.setTimer(0); o.v.pause(); }
      else o.setTimer(setTimeout(() => { if (o.v.error) o.v.load(); o.play(); }, 300));
    });
  });
  window.addEventListener('pageshow', (ev) => {
    if (!ev.persisted) return;
    document.body.style.display = 'none'; void document.body.offsetHeight; document.body.style.display = '';
    vids.forEach((o) => o.play());
  });
  const bg = document.querySelector('.launch-bg');
  if (bg) {
    const dim = document.querySelector('.launch-dim');
    manage(bg, () => { bg.remove(); if (dim) dim.remove(); }, false);
  }
  const cmp = $('cmpVideo');
  if (cmp) manage(cmp, () => { $('cmpBox').classList.add('empty'); }, true);
  $('newTabBtn').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('app.html') });
  const settingsBtn = $('settingsBtn');
  if (settingsBtn) settingsBtn.onclick = () => {
    if (chrome.runtime && chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
    else chrome.tabs.create({ url: chrome.runtime.getURL('options.html') });
  };
})();
