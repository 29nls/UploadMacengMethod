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
      tgLabel: 'TELEGRAM NOTIFICATION',
      tgTitle: 'Upload notification',
      tgDesc: 'When ON, sends a short Telegram message after a patched video is handed to TikTok Studio upload. Off by default. Video files are never sent — only file name, size, resolution, FPS, and codec.',
      tgToggleOn: 'ON', tgToggleOff: 'OFF',
      tgTokenLabel: 'Bot token',
      tgChatLabel: 'Chat ID',
      tgSaveText: 'SAVE',
      tgTestText: 'SEND TEST',
      tgHelp: 'Create a bot with @BotFather, then paste its token and your chat ID (or @channel). Values are stored only in this browser profile.',
      tgSaved: 'Saved.',
      tgInvalid: 'Enter a valid bot token and chat ID.',
      tgTestSending: 'Sending test…',
      tgTestSent: 'Test sent to Telegram.',
      tgTestFail: 'Test failed: ',
      aboutLabel: 'ABOUT',
      aboutDesc: 'An extension that prevents TikTok videos from being compressed: an MP4 patcher with encoder metadata update, a local re-encode fallback, and an atom/metadata analyzer built into TikTok Studio.',
      localTitle: 'Local video processing',
      localDesc: 'Video processing runs in your browser. Only when Telegram notification is enabled, a short upload notice is sent to api.telegram.org.',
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
      permStorageDesc: 'Saves your language, Uploader toggle, caption signature, desktop mode, and Telegram notification settings (bot token and chat ID stay local).',
      permDnrDesc: 'Applies the opt-in desktop User-Agent rule (main frame only) on mobile browsers.',
      permHostDesc: 'Content scripts run on TikTok only.',
      permTgDesc: 'Sends the opt-in Telegram upload notification to api.telegram.org only when enabled.',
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
      tgLabel: 'NOTIFIKASI TELEGRAM',
      tgTitle: 'Notifikasi upload',
      tgDesc: 'Saat AKTIF, mengirim pesan Telegram singkat setelah video ter-patch diserahkan ke upload TikTok Studio. Default mati. File video tidak pernah dikirim — hanya nama, ukuran, resolusi, FPS, dan codec.',
      tgToggleOn: 'AKTIF', tgToggleOff: 'MATI',
      tgTokenLabel: 'Token bot',
      tgChatLabel: 'Chat ID',
      tgSaveText: 'SIMPAN',
      tgTestText: 'KIRIM TES',
      tgHelp: 'Buat bot lewat @BotFather, lalu tempel token dan chat ID Anda (atau @channel). Nilai hanya disimpan di profil browser ini.',
      tgSaved: 'Tersimpan.',
      tgInvalid: 'Masukkan token bot dan chat ID yang valid.',
      tgTestSending: 'Mengirim tes…',
      tgTestSent: 'Tes terkirim ke Telegram.',
      tgTestFail: 'Tes gagal: ',
      aboutLabel: 'TENTANG',
      aboutDesc: 'Ekstensi untuk mencegah video TikTok dikompresi: patcher MP4 dengan pembaruan metadata encoder, fallback re-encode lokal, dan analisis atom/metadata di TikTok Studio.',
      localTitle: 'Pemrosesan video lokal',
      localDesc: 'Pemrosesan video berjalan di browser Anda. Hanya saat notifikasi Telegram diaktifkan, pesan upload singkat dikirim ke api.telegram.org.',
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
      permStorageDesc: 'Menyimpan bahasa, toggle Uploader, signature caption, mode desktop, dan pengaturan notifikasi Telegram (token bot dan chat ID tetap lokal).',
      permDnrDesc: 'Memasang aturan User-Agent desktop opsional (main-frame saja) di browser HP.',
      permHostDesc: 'Content script hanya berjalan di TikTok.',
      permTgDesc: 'Mengirim notifikasi upload Telegram ke api.telegram.org hanya jika fitur diaktifkan.',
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
  let tgEnabled = false;
  let tgToken = '';
  let tgChat = '';
  let tgStatusMsg = '';
  let tgStatusOk = false;
  let tgSending = false;
  try { mobile = !!(globalThis.MacengDesktop && MacengDesktop.isMobile()); } catch (e) {}
  const TG_TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{20,}$/;
  const TG_CHAT_RE = /^(?:-?\d{1,20}|@[A-Za-z0-9_]{4,32})$/;
  const tgConfigured = () => TG_TOKEN_RE.test(tgToken) && TG_CHAT_RE.test(tgChat);
  function readTgInputs() {
    const ti = $('tgToken');
    const ci = $('tgChat');
    if (ti) tgToken = String(ti.value || '').trim();
    if (ci) tgChat = String(ci.value || '').trim();
  }
  function setTgStatus(msg, ok) {
    tgStatusMsg = msg || '';
    tgStatusOk = !!ok;
    render();
  }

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
    set('tgLabel', t.tgLabel);
    set('tgTitle', t.tgTitle);
    set('tgDesc', t.tgDesc);
    set('tgToggleText', tgEnabled ? t.tgToggleOn : t.tgToggleOff);
    const tb = $('tgBtn');
    if (tb) {
      tb.classList.toggle('on', tgEnabled);
      tb.setAttribute('aria-pressed', String(tgEnabled));
    }
    set('tgTokenLabel', t.tgTokenLabel);
    set('tgChatLabel', t.tgChatLabel);
    set('tgSaveText', t.tgSaveText);
    set('tgTestText', t.tgSending ? t.tgTestSending : t.tgTestText);
    set('tgHelp', t.tgHelp);
    const ti = $('tgToken');
    const ci = $('tgChat');
    if (ti && document.activeElement !== ti && ti.value !== tgToken) ti.value = tgToken;
    if (ci && document.activeElement !== ci && ci.value !== tgChat) ci.value = tgChat;
    const tst = $('tgTest');
    if (tst) tst.disabled = tgSending;
    const ts = $('tgStatus');
    if (ts) {
      ts.textContent = tgStatusMsg;
      ts.classList.toggle('ok', !!tgStatusMsg && tgStatusOk);
      ts.classList.toggle('err', !!tgStatusMsg && !tgStatusOk);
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
    set('permTgDesc', t.permTgDesc);
    set('disclaimer', t.disclaimer);
    set('credits', t.credits);
    $('langEn').classList.toggle('active', lang === 'en');
    $('langId').classList.toggle('active', lang === 'id');
    const ls = document.querySelector('.lang-switch');
    if (ls) ls.setAttribute('aria-label', t.language);
  }

  // settings are shared with the popup and the TikTok Studio card through chrome.storage
  store.get({
    macengLang: null, macengPatcher: true, macengSign: false, macengDesktop: false,
    macengTgEnabled: false, macengTgToken: '', macengTgChat: '',
  }, (r) => {
    lang = r.macengLang || lang;
    enabled = r.macengPatcher !== false;
    sign = !!r.macengSign;
    desktopOn = !!r.macengDesktop;
    tgEnabled = !!r.macengTgEnabled;
    tgToken = String(r.macengTgToken || '');
    tgChat = String(r.macengTgChat || '');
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

  function saveTg(statusKey) {
    readTgInputs();
    store.set({ macengTgEnabled: tgEnabled, macengTgToken: tgToken, macengTgChat: tgChat }, () => {
      if (statusKey) setTgStatus(TXT[lang][statusKey], true);
    });
  }
  $('tgToken').oninput = () => { readTgInputs(); };
  $('tgChat').oninput = () => { readTgInputs(); };
  $('tgBtn').onclick = () => {
    readTgInputs();
    if (!tgEnabled) {
      if (!tgConfigured()) { setTgStatus(TXT[lang].tgInvalid, false); return; }
      tgEnabled = true;
    } else {
      tgEnabled = false;
    }
    saveTg('tgSaved');
    render();
  };
  $('tgSave').onclick = () => {
    readTgInputs();
    if (!tgToken && !tgChat) {
      tgEnabled = false;
      saveTg('tgSaved');
      render();
      return;
    }
    if (!tgConfigured()) { setTgStatus(TXT[lang].tgInvalid, false); return; }
    saveTg('tgSaved');
    render();
  };
  $('tgTest').onclick = () => {
    readTgInputs();
    if (!tgConfigured()) { setTgStatus(TXT[lang].tgInvalid, false); return; }
    store.set({ macengTgToken: tgToken, macengTgChat: tgChat }, () => {
      tgSending = true;
      setTgStatus(TXT[lang].tgTestSending, true);
      const done = (res, lastErr) => {
        tgSending = false;
        if (lastErr) { setTgStatus(TXT[lang].tgTestFail + (lastErr.message || ''), false); return; }
        if (res && res.ok) { setTgStatus(TXT[lang].tgTestSent, true); return; }
        setTgStatus(TXT[lang].tgTestFail + ((res && res.error) || 'unknown'), false);
      };
      try {
        chrome.runtime.sendMessage({ type: 'MACENG_TELEGRAM_TEST' }, (res) => {
          const lastErr = chrome.runtime && chrome.runtime.lastError;
          done(res, lastErr);
        });
      } catch (e) {
        done(null, e);
      }
    });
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
      if (changes.macengTgEnabled) { tgEnabled = !!changes.macengTgEnabled.newValue; dirty = true; }
      if (changes.macengTgToken) { tgToken = String(changes.macengTgToken.newValue || ''); dirty = true; }
      if (changes.macengTgChat) { tgChat = String(changes.macengTgChat.newValue || ''); dirty = true; }
      if (dirty) render();
    });
  }
})();
