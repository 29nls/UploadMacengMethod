if (typeof chrome === 'undefined' && typeof browser !== 'undefined') { try { globalThis.chrome = browser; } catch (e) {} }
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const TXT = {
    en: {
      settings: 'Settings', language: 'Language', subtitle: 'Settings & about',
      settingsLabel: 'SETTINGS',
      patcherTitle: 'Uploader',
      patcherDesc: 'When ON, MP4 videos are patched automatically in TikTok Studio.',
      on: 'UPLOADER ON', off: 'UPLOADER OFF',
      signToggleTitle: 'Caption signature & mention',
      signToggleDesc: 'Append “✦ UploadMacengMethod @maceng.3gp” and a mention to publish captions. Off by default; when off no caption is changed and no account lookup is made.',
      signOn: 'ON', signOff: 'OFF',
      desktopTitle: 'Desktop mode (mobile)',
      desktopOnDesc: 'Optional: spoof the desktop User-Agent for tiktok.com main-frame requests so Studio opens in desktop layout on mobile browsers. Off by default. Reload TikTok Studio after changing.',
      desktopOffDesc: 'Not needed on desktop browsers.',
      toggleOn: 'ON', toggleOff: 'OFF',
      aboutLabel: 'ABOUT',
      aboutDesc: 'An extension that prevents TikTok videos from being compressed: an MP4 patcher with encoder metadata update, a local re-encode fallback, and an atom/metadata analyzer built into TikTok Studio.',
      localTitle: '100% local',
      localDesc: 'Runs in your browser; nothing is sent to a third-party server.',
      patchTitle: 'MP4 patcher',
      patchDesc: 'Applies faststart locally on TikTok Studio upload, with a local FFmpeg.wasm re-encode fallback when a file cannot be patched.',
      analysisTitle: 'Atom analysis',
      analysisDesc: 'Analyzes MP4 atoms & metadata before upload and shows compact warnings.',
      cleanTitle: 'Metadata cleaning',
      cleanDesc: 'Updates only the encoder tag (©too) to UploadMacengMethod; preserves artist, comment, and other metadata.',
      signTitle: 'Caption signature',
      signDesc: 'Optional caption signature + @maceng.3gp mention (off by default).',
      deskTitle: 'Mobile browsers',
      deskDesc: 'Desktop mode is optional (off by default) and only available on mobile browsers.',
      accountTitle: 'TikTok account',
      accountDesc: 'Opens in a new tab.',
      permLabel: 'PERMISSIONS',
      permStorageDesc: 'Saves your language, Uploader toggle, caption signature, and desktop mode settings.',
      permDnrDesc: 'Applies the opt-in desktop User-Agent rule (main frame only) on mobile browsers.',
      permHostDesc: 'Content scripts run on TikTok only.',
      disclaimer: 'Not affiliated with, sponsored by, or endorsed by TikTok. Only upload content you own or have permission to use, and comply with TikTok’s Terms of Service and Community Guidelines.',
      credits: 'By MACENG.'
    },
    id: {
      settings: 'Pengaturan', language: 'Bahasa', subtitle: 'Pengaturan & tentang',
      settingsLabel: 'PENGATURAN',
      patcherTitle: 'Uploader',
      patcherDesc: 'Saat AKTIF, video MP4 di-patch otomatis di TikTok Studio.',
      on: 'UPLOADER AKTIF', off: 'UPLOADER MATI',
      signToggleTitle: 'Signature & mention caption',
      signToggleDesc: 'Tambahkan “✦ UploadMacengMethod @maceng.3gp” dan mention ke caption saat publish. Default mati; saat mati caption tidak diubah dan tidak ada pencarian akun.',
      signOn: 'AKTIF', signOff: 'MATI',
      desktopTitle: 'Mode desktop (HP)',
      desktopOnDesc: 'Opsional: palsukan User-Agent desktop untuk request main-frame tiktok.com agar Studio terbuka dalam layout desktop di browser HP. Default mati. Muat ulang TikTok Studio setelah mengubah.',
      desktopOffDesc: 'Tidak diperlukan di browser desktop.',
      toggleOn: 'AKTIF', toggleOff: 'MATI',
      aboutLabel: 'TENTANG',
      aboutDesc: 'Ekstensi untuk mencegah video TikTok dikompresi: patcher MP4 dengan pembaruan metadata encoder, fallback re-encode lokal, dan analisis atom/metadata di TikTok Studio.',
      localTitle: '100% lokal',
      localDesc: 'Berjalan di browser Anda; tidak ada data yang dikirim ke server pihak ketiga.',
      patchTitle: 'Patcher MP4',
      patchDesc: 'Memasang faststart secara lokal saat upload di TikTok Studio, dengan fallback re-encode FFmpeg.wasm lokal jika file tidak bisa di-patch.',
      analysisTitle: 'Analisis atom',
      analysisDesc: 'Menganalisis atom MP4 & metadata sebelum upload dan menampilkan peringatan ringkas.',
      cleanTitle: 'Pembersihan metadata',
      cleanDesc: 'Hanya memperbarui tag encoder (©too) menjadi UploadMacengMethod; mempertahankan artist, comment, dan metadata lain.',
      signTitle: 'Tanda tangan caption',
      signDesc: 'Signature caption + mention @maceng.3gp opsional (default mati).',
      deskTitle: 'Browser HP',
      deskDesc: 'Mode desktop opsional (default mati) dan hanya tersedia di browser HP.',
      accountTitle: 'Akun TikTok',
      accountDesc: 'Terbuka di tab baru.',
      permLabel: 'IZIN',
      permStorageDesc: 'Menyimpan bahasa, toggle Uploader, pengaturan signature caption, dan mode desktop.',
      permDnrDesc: 'Memasang aturan User-Agent desktop opsional (main-frame saja) di browser HP.',
      permHostDesc: 'Content script hanya berjalan di TikTok.',
      disclaimer: 'Tidak berafiliasi dengan, disponsori oleh, atau didukung oleh TikTok. Unggah hanya konten milik Anda atau yang Anda punya izin untuk menggunakannya, dan patuhi Terms of Service serta Community Guidelines TikTok.',
      credits: 'Oleh MACENG.'
    }
  };
  const store = chrome.storage.local;
  let lang = /^id/i.test(navigator.language || '') ? 'id' : 'en';
  let enabled = true;
  let sign = false;
  let desktopOn = false;
  let mobile = false;
  try { mobile = !!(globalThis.MacengDesktop && MacengDesktop.isMobile()); } catch (e) {}

  function render() {
    const t = TXT[lang];
    document.documentElement.lang = lang;
    document.title = 'UPLOADMACENGMETHOD — ' + t.settings;
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set('subtitle', t.subtitle);
    set('settingsLabel', t.settingsLabel);
    set('patcherTitle', t.patcherTitle);
    set('patcherDesc', t.patcherDesc);
    set('patcherText', enabled ? t.on : t.off);
    const pb = $('patcherBtn');
    pb.classList.toggle('on', enabled);
    pb.setAttribute('aria-pressed', String(enabled));
    set('signToggleTitle', t.signToggleTitle);
    set('signToggleDesc', t.signToggleDesc);
    set('signToggleText', sign ? t.signOn : t.signOff);
    const sb = $('signToggleBtn');
    sb.classList.toggle('on', sign);
    sb.setAttribute('aria-pressed', String(sign));
    set('desktopTitle', t.desktopTitle);
    set('desktopDesc', mobile ? t.desktopOnDesc : t.desktopOffDesc);
    set('desktopToggleText', desktopOn && mobile ? t.toggleOn : t.toggleOff);
    const db = $('desktopBtn');
    if (db) {
      db.disabled = !mobile;
      db.classList.toggle('on', desktopOn && mobile);
      db.setAttribute('aria-pressed', String(!!(desktopOn && mobile)));
    }
    set('aboutLabel', t.aboutLabel);
    set('aboutDesc', t.aboutDesc);
    set('localTitle', t.localTitle);
    set('localDesc', t.localDesc);
    set('patchTitle', t.patchTitle);
    set('patchDesc', t.patchDesc);
    set('analysisTitle', t.analysisTitle);
    set('analysisDesc', t.analysisDesc);
    set('cleanTitle', t.cleanTitle);
    set('cleanDesc', t.cleanDesc);
    set('signTitle', t.signTitle);
    set('signDesc', t.signDesc);
    set('deskTitle', t.deskTitle);
    set('deskDesc', t.deskDesc);
    set('accountTitle', t.accountTitle);
    set('accountDesc', t.accountDesc);
    set('permLabel', t.permLabel);
    set('permStorageDesc', t.permStorageDesc);
    set('permDnrDesc', t.permDnrDesc);
    set('permHostDesc', t.permHostDesc);
    set('disclaimer', t.disclaimer);
    set('credits', t.credits);
    $('langEn').classList.toggle('active', lang === 'en');
    $('langId').classList.toggle('active', lang === 'id');
    const ls = document.querySelector('.lang-switch');
    if (ls) ls.setAttribute('aria-label', t.language);
  }

  // settings are shared with the popup and the TikTok Studio card through chrome.storage
  store.get({ macengLang: null, macengPatcher: true, macengSign: false, macengDesktop: false }, (r) => {
    lang = r.macengLang || lang;
    enabled = r.macengPatcher !== false;
    sign = !!r.macengSign;
    desktopOn = !!r.macengDesktop;
    if (!r.macengLang) store.set({ macengLang: lang });
    render();
    try { if (globalThis.MacengDesktop) MacengDesktop.ensure(desktopOn); } catch (e) {}
  });
  render();

  $('langEn').onclick = () => { lang = 'en'; store.set({ macengLang: lang }); render(); };
  $('langId').onclick = () => { lang = 'id'; store.set({ macengLang: lang }); render(); };
  $('patcherBtn').onclick = () => { enabled = !enabled; store.set({ macengPatcher: enabled }); render(); };
  $('signToggleBtn').onclick = () => { sign = !sign; store.set({ macengSign: sign }); render(); };
  $('desktopBtn').onclick = () => {
    if (!mobile) return;
    desktopOn = !desktopOn;
    store.set({ macengDesktop: desktopOn });
    render();
    try { if (globalThis.MacengDesktop) MacengDesktop.ensure(desktopOn); } catch (e) {}
  };

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      let dirty = false;
      if (changes.macengLang && changes.macengLang.newValue) { lang = changes.macengLang.newValue; dirty = true; }
      if (changes.macengPatcher) { enabled = changes.macengPatcher.newValue !== false; dirty = true; }
      if (changes.macengSign) { sign = !!changes.macengSign.newValue; dirty = true; }
      if (changes.macengDesktop) {
        desktopOn = !!changes.macengDesktop.newValue;
        try { if (globalThis.MacengDesktop) MacengDesktop.ensure(desktopOn); } catch (e) {}
        dirty = true;
      }
      if (dirty) render();
    });
  }
})();
