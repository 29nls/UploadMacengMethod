if (typeof chrome === 'undefined' && typeof browser !== 'undefined') { try { globalThis.chrome = browser; } catch (e) {} }
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const TXT = {
    en: {
      settings: 'Settings', language: 'Language', subtitle: 'Settings & about',
      settingsLabel: 'Settings',
      patcherTitle: 'Uploader',
      patcherDesc: 'When on, MP4, MOV, MKV, AVI, FLV, WMV, and MPEG videos are processed automatically in TikTok Studio.',
      on: 'Uploader on', off: 'Uploader off',
      signToggleTitle: 'Caption signature & mention',
      signToggleDesc: 'Append “ UploadMacengMethod @maceng.3gp” and a mention to publish captions. Off by default; when off no caption is changed and no account lookup is made.',
      signOn: 'On', signOff: 'Off',
      modeTitle: 'Encode mode',
      modeDesc: 'FastStart patches the container only and re-encodes when that fails. HQ Encode always re-encodes first with the short edge capped at 1080 and source FPS and HDR tags kept, then patches. TikTok-safe always re-encodes to the TikTok envelope: 1080p max, 60 fps CFR, H.264 High 4.2, 2 s GOP, 12-15 Mbps video, AAC 192 kbps.',
      modeAuto: 'FastStart (auto)',
      modeHq: 'HQ Encode',
      modeSafe: 'TikTok-safe (1080p60)',
      hdrTitle: 'HDR conversion',
      hdrDesc: 'Off by default. Converts SDR video to 10-bit HDR: Rec.2100 HLG, HDR10+ SEI, or Dolby Vision Profile 8.4 (HLG) / 8.1 (HDR10). Uses hardware HEVC Main10 with WebGL2 when available; otherwise falls back to bundled FFmpeg.wasm libx265 10-bit (software, slower). Dolby Vision uses valid Profile 8 RPU metadata templates, not a Dolby-certified encoder. TikTok re-encodes uploads and may downgrade HDR to SDR after server processing; HLG is the most compatible mode. TikTok playback and screen brightness boost depend on TikTok and the device display.',
      hdrOff: 'Off (SDR)',
      hdrHlg: 'Rec.2100 HLG (recommended)',
      hdrHdr10plus: 'HDR10+',
      hdrDv84: 'Dolby Vision 8.4 (HLG)',
      hdrDv81: 'Dolby Vision 8.1 (HDR10)',
      normTitle: 'Normalize publish payload',
      normDesc: 'Opt-in: removes draft and canvas fields, forces the post type, and keeps saved-sound and original-audio flags in publish requests. Off by default; when off publish payloads are never changed.',
      normOn: 'On', normOff: 'Off',
      desktopTitle: 'Desktop mode (mobile)',
      desktopOnDesc: 'Optional: spoof the desktop User-Agent for tiktok.com main-frame requests so Studio opens in desktop layout on mobile browsers. Off by default. Reload TikTok Studio after changing.',
      desktopOffDesc: 'Not needed on desktop browsers.',
      toggleOn: 'On', toggleOff: 'Off',
      serverLabel: 'Processing server (optional)',
      serverTitle: 'Optional processing server',
      serverDesc: 'Leave empty to process videos locally in this browser. Fill this only when you want processing to run on an UploadMacengMethod server; the method then runs on that server, not in this extension.',
      serverUrlLabel: 'Server URL',
      serverTokenLabel: 'Server token (optional)',
      serverSaveText: 'Save',
      serverTestText: 'Test connection',
      serverHelp: 'Leave empty for local processing. If filled, the URL must be reachable from this browser; for a VPS use https://, set MACENG_SERVER_TOKEN on the server, and enter the same token here.',
      serverSaved: 'Saved.',
      serverLocal: 'Server URL is empty: videos are processed locally in this browser.',
      serverInvalid: 'Enter a valid http(s) server URL.',
      serverTesting: 'Testing…',
      serverOk: 'Connected: ',
      serverFail: 'Connection failed: ',
      tgLabel: 'Telegram notification',
      tgTitle: 'Upload notification',
      tgDesc: 'When on, sends a short Telegram message after a patched video is handed to TikTok Studio upload. Off by default. Video files are never sent. Only file name, size, resolution, FPS, and codec are included.',
      tgToggleOn: 'On', tgToggleOff: 'Off',
      tgTokenLabel: 'Bot token',
      tgChatLabel: 'Chat ID',
      tgSaveText: 'Save',
      tgTestText: 'Send test',
      tgHelp: 'Create a bot with @BotFather, then paste its token and your chat ID (or @channel). Values are stored only in this browser profile.',
      tgSaved: 'Saved.',
      tgInvalid: 'Enter a valid bot token and chat ID.',
      tgTestSending: 'Sending test…',
      tgTestSent: 'Test sent to Telegram.',
      tgTestFail: 'Test failed: ',
      updateLabel: 'Update',
      updateTitle: 'Extension update',
      updateDesc: 'Checks the published version on upload.maceng.my.id. Updates are not installed automatically: download the ZIP, extract it over the folder you loaded, then reload the extension.',
      updateCheckText: 'Check for updates',
      updateChecking: 'Checking…',
      updateUpToDate: 'This is the latest version (v',
      updateAvailable: 'New version available: v',
      updateDownloadText: 'Download update',
      updateFail: 'Could not check for updates: ',
      updateCurrent: 'v',
      aboutLabel: 'About',
      aboutDesc: 'A browser-local faststart converter for MP4, MOV, MKV, AVI, FLV, WMV, and MPEG with encoder metadata update, re-encode fallback, HDR conversion, and an atom/metadata analyzer for TikTok Studio.',
      localTitle: 'Local video processing',
      localDesc: 'Videos are processed in this browser by default: MP4/MOV patching, FFmpeg.wasm or WebCodecs re-encode, and hardware HDR conversion. If an optional processing server URL is set in Settings, videos are sent there instead. Only when Telegram notification is enabled, a short upload notice is sent to api.telegram.org.',
      patchTitle: 'Video patcher',
      patchDesc: 'Applies faststart in this browser during TikTok Studio upload, with local re-encode fallback when a file cannot be patched (MKV included) and an HQ Encode mode. Uses the processing server only when one is configured.',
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
      permLabel: 'Permissions',
      permStorageDesc: 'Saves your language, Uploader toggle, encode mode, HDR conversion, caption signature, publish normalization, desktop mode, Telegram notification settings, and the processing server URL/token (stored in this browser profile).',
      permDnrDesc: 'Applies the opt-in desktop User-Agent rule (main frame only) on mobile browsers.',
      permHostDesc: 'Content scripts run on TikTok only. Optional server and Telegram origins are requested only when you enable those features.',
      permTgDesc: 'Sends the opt-in Telegram upload notification to api.telegram.org only when enabled.',
      disclaimer: 'Not affiliated with, sponsored by, or endorsed by TikTok. Only upload content you own or have permission to use, and comply with TikTok’s Terms of Service and Community Guidelines.',
      credits: 'By MACENG.'
    },
    id: {
      settings: 'Pengaturan', language: 'Bahasa', subtitle: 'Pengaturan & tentang',
      settingsLabel: 'Pengaturan',
      patcherTitle: 'Uploader',
      patcherDesc: 'Saat aktif, video MP4, MOV, MKV, AVI, FLV, WMV, dan MPEG diproses otomatis di TikTok Studio.',
      on: 'Uploader aktif', off: 'Uploader nonaktif',
      signToggleTitle: 'Signature & mention caption',
      signToggleDesc: 'Tambahkan “ UploadMacengMethod @maceng.3gp” dan mention ke caption saat publish. Default mati; saat mati caption tidak diubah dan tidak ada pencarian akun.',
      signOn: 'Aktif', signOff: 'Nonaktif',
      modeTitle: 'Mode encode',
      modeDesc: 'FastStart hanya memindahkan container dan encode ulang saat gagal. HQ Encode selalu encode ulang dulu dengan sisi pendek maksimal 1080 serta FPS dan tag HDR sumber dipertahankan, lalu patch. TikTok-safe selalu encode ulang ke batas TikTok: maks 1080p, 60 fps CFR, H.264 High 4.2, GOP 2 detik, video 12-15 Mbps, AAC 192 kbps.',
      modeAuto: 'FastStart (otomatis)',
      modeHq: 'HQ Encode',
      modeSafe: 'TikTok-safe (1080p60)',
      hdrTitle: 'Konversi HDR',
      hdrDesc: 'Default mati. Mengubah video SDR menjadi HDR 10-bit: Rec.2100 HLG, SEI HDR10+, atau Dolby Vision Profile 8.4 (HLG) / 8.1 (HDR10). Memakai HEVC Main10 hardware + WebGL2 bila tersedia; jika tidak, fallback ke libx265 10-bit di FFmpeg.wasm bawaan (software, lebih lambat). Dolby Vision memakai RPU Profile 8 valid dari template, bukan encoder tersertifikasi Dolby. TikTok melakukan encode ulang saat upload dan dapat menurunkan HDR menjadi SDR setelah diproses server; HLG adalah mode paling kompatibel. Pemutaran HDR dan boost kecerahan layar bergantung pada TikTok dan layar perangkat.',
      hdrOff: 'Mati (SDR)',
      hdrHlg: 'Rec.2100 HLG (disarankan)',
      hdrHdr10plus: 'HDR10+',
      hdrDv84: 'Dolby Vision 8.4 (HLG)',
      hdrDv81: 'Dolby Vision 8.1 (HDR10)',
      normTitle: 'Normalisasi payload publish',
      normDesc: 'Opsional: menghapus field draft dan canvas, memaksa tipe post, serta menjaga flag saved sound dan sound asli pada request publish. Default mati; saat mati payload publish tidak pernah diubah.',
      normOn: 'Aktif', normOff: 'Nonaktif',
      desktopTitle: 'Mode desktop (HP)',
      desktopOnDesc: 'Opsional: palsukan User-Agent desktop untuk request main-frame tiktok.com agar Studio terbuka dalam layout desktop di browser HP. Default mati. Muat ulang TikTok Studio setelah mengubah.',
      desktopOffDesc: 'Tidak diperlukan di browser desktop.',
      toggleOn: 'Aktif', toggleOff: 'Nonaktif',
      serverLabel: 'Server pemrosesan (opsional)',
      serverTitle: 'Server pemrosesan opsional',
      serverDesc: 'Biarkan kosong untuk memproses video secara lokal di browser ini. Isi hanya jika Anda ingin pemrosesan berjalan di server UploadMacengMethod; method kemudian berjalan di server tersebut, bukan di ekstensi.',
      serverUrlLabel: 'URL server',
      serverTokenLabel: 'Token server (opsional)',
      serverSaveText: 'Simpan',
      serverTestText: 'Uji koneksi',
      serverHelp: 'Kosongkan untuk pemrosesan lokal. Jika diisi, URL harus dapat diakses dari browser ini; untuk VPS gunakan https://, set MACENG_SERVER_TOKEN di server, dan masukkan token yang sama di sini.',
      serverSaved: 'Tersimpan.',
      serverLocal: 'URL server kosong: video diproses lokal di browser ini.',
      serverInvalid: 'Masukkan URL server http(s) yang valid.',
      serverTesting: 'Menguji…',
      serverOk: 'Terhubung: ',
      serverFail: 'Koneksi gagal: ',
      tgLabel: 'Notifikasi Telegram',
      tgTitle: 'Notifikasi upload',
      tgDesc: 'Saat aktif, mengirim pesan Telegram singkat setelah video ter-patch diserahkan ke upload TikTok Studio. Default mati. File video tidak pernah dikirim. Hanya nama, ukuran, resolusi, FPS, dan codec yang dikirim.',
      tgToggleOn: 'Aktif', tgToggleOff: 'Nonaktif',
      tgTokenLabel: 'Token bot',
      tgChatLabel: 'Chat ID',
      tgSaveText: 'Simpan',
      tgTestText: 'Kirim tes',
      tgHelp: 'Buat bot lewat @BotFather, lalu tempel token dan chat ID Anda (atau @channel). Nilai hanya disimpan di profil browser ini.',
      tgSaved: 'Tersimpan.',
      tgInvalid: 'Masukkan token bot dan chat ID yang valid.',
      tgTestSending: 'Mengirim tes…',
      tgTestSent: 'Tes terkirim ke Telegram.',
      tgTestFail: 'Tes gagal: ',
      updateLabel: 'Pembaruan',
      updateTitle: 'Pembaruan ekstensi',
      updateDesc: 'Mengecek versi terbit di upload.maceng.my.id. Pembaruan tidak dipasang otomatis: unduh ZIP, ekstrak ke folder yang Anda muat, lalu reload ekstensinya.',
      updateCheckText: 'Cek pembaruan',
      updateChecking: 'Mengecek…',
      updateUpToDate: 'Ini versi terbaru (v',
      updateAvailable: 'Versi baru tersedia: v',
      updateDownloadText: 'Unduh pembaruan',
      updateFail: 'Gagal mengecek pembaruan: ',
      updateCurrent: 'v',
      aboutLabel: 'Tentang',
      aboutDesc: 'Konverter faststart lokal di browser untuk MP4, MOV, MKV, AVI, FLV, WMV, dan MPEG dengan pembaruan metadata encoder, fallback re-encode, konversi HDR, dan analisis atom/metadata untuk TikTok Studio.',
      localTitle: 'Pemrosesan video lokal',
      localDesc: 'Video diproses di browser ini secara default: patch MP4/MOV, encode ulang FFmpeg.wasm atau WebCodecs, dan konversi HDR hardware. Jika URL server pemrosesan opsional diisi di Pengaturan, video dikirim ke server itu. Hanya saat notifikasi Telegram diaktifkan, pesan upload singkat dikirim ke api.telegram.org.',
      patchTitle: 'Patcher video',
      patchDesc: 'Memasang faststart di browser ini saat upload di TikTok Studio, dengan fallback encode ulang lokal jika file tidak bisa di-patch (termasuk MKV) plus mode HQ Encode. Server pemrosesan hanya dipakai jika dikonfigurasi.',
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
      permLabel: 'Izin',
      permStorageDesc: 'Menyimpan bahasa, toggle Uploader, mode encode, konversi HDR, signature caption, normalisasi payload publish, mode desktop, pengaturan notifikasi Telegram, dan URL/token server pemrosesan (disimpan di profil browser ini).',
      permDnrDesc: 'Memasang aturan User-Agent desktop opsional (main-frame saja) di browser HP.',
      permHostDesc: 'Content script hanya berjalan di TikTok. Origin server opsional dan Telegram hanya diminta saat fitur tersebut Anda aktifkan.',
      permTgDesc: 'Mengirim notifikasi upload Telegram ke api.telegram.org hanya jika fitur diaktifkan.',
      disclaimer: 'Tidak berafiliasi dengan, disponsori oleh, atau didukung oleh TikTok. Unggah hanya konten milik Anda atau yang Anda punya izin untuk menggunakannya, dan patuhi Terms of Service serta Community Guidelines TikTok.',
      credits: 'Oleh MACENG.'
    }
  };
  const store = chrome.storage.local;
  let lang = /^id/i.test(navigator.language || '') ? 'id' : 'en';
  let enabled = true;
  let sign = false;
  let mode = 'auto';
  const normMode = (v) => (v === 'hq' ? 'hq' : v === 'safe' ? 'safe' : 'auto');
  let hdr = 'off';
  let normalizeOn = false;
  let desktopOn = false;
  let mobile = false;
  let tgEnabled = false;
  let tgToken = '';
  let tgChat = '';
  let tgStatusMsg = '';
  let tgStatusOk = false;
  let tgSending = false;
  let serverUrl = '';
  let serverToken = '';
  // Older builds defaulted to a local server; empty now means browser-local mode.
  const LEGACY_SERVER = /^https?:\/\/(127\.0\.0\.1|localhost):8787\/?$/i;
  const cleanServerUrl = (raw) => { const s = String(raw || '').trim(); return LEGACY_SERVER.test(s) ? '' : s; };
  let serverStatusMsg = '';
  let serverStatusOk = false;
  let serverTesting = false;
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
    document.title = 'UploadMacengMethod - ' + t.settings;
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
    set('modeTitle', t.modeTitle);
    set('modeDesc', t.modeDesc);
    set('modeAuto', t.modeAuto);
    set('modeHq', t.modeHq);
    set('modeSafe', t.modeSafe);
    const ms = $('modeSelect');
    if (ms) ms.value = mode;
    set('hdrTitle', t.hdrTitle);
    set('hdrDesc', t.hdrDesc);
    set('hdrOff', t.hdrOff);
    set('hdrHlg', t.hdrHlg);
    set('hdrHdr10Plus', t.hdrHdr10plus);
    set('hdrDv84', t.hdrDv84);
    set('hdrDv81', t.hdrDv81);
    const hs = $('hdrSelect');
    if (hs) hs.value = hdr;
    set('normTitle', t.normTitle);
    set('normDesc', t.normDesc);
    set('normToggleText', normalizeOn ? t.normOn : t.normOff);
    const nb = $('normBtn');
    if (nb) {
      nb.classList.toggle('on', normalizeOn);
      nb.setAttribute('aria-pressed', String(normalizeOn));
    }
    set('desktopTitle', t.desktopTitle);
    set('desktopDesc', mobile ? t.desktopOnDesc : t.desktopOffDesc);
    set('desktopToggleText', desktopOn && mobile ? t.toggleOn : t.toggleOff);
    const db = $('desktopBtn');
    if (db) {
      db.disabled = !mobile;
      db.classList.toggle('on', desktopOn && mobile);
      db.setAttribute('aria-pressed', String(!!(desktopOn && mobile)));
    }
    set('serverLabel', t.serverLabel);
    set('serverTitle', t.serverTitle);
    set('serverDesc', t.serverDesc);
    set('serverUrlLabel', t.serverUrlLabel);
    set('serverTokenLabel', t.serverTokenLabel);
    set('serverSaveText', t.serverSaveText);
    set('serverTestText', serverTesting ? t.serverTesting : t.serverTestText);
    set('serverHelp', t.serverHelp);
    const su = $('serverUrl');
    const st = $('serverToken');
    if (su && document.activeElement !== su && su.value !== serverUrl) su.value = serverUrl;
    if (st && document.activeElement !== st && st.value !== serverToken) st.value = serverToken;
    const stt = $('serverStatus');
    if (stt) {
      stt.textContent = serverStatusMsg;
      stt.classList.toggle('ok', !!serverStatusMsg && serverStatusOk);
      stt.classList.toggle('err', !!serverStatusMsg && !serverStatusOk);
    }
    const stest = $('serverTest');
    if (stest) stest.disabled = serverTesting;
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
    set('updateLabel', t.updateLabel);
    set('updateTitle', t.updateTitle);
    set('updateDesc', t.updateDesc);
    set('updateCheckText', t.updateCheckText);
    set('updateDownloadText', t.updateDownloadText);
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
    macengMode: 'auto', macengHdr: 'off', macengNormalize: false,
    macengTgEnabled: false, macengTgToken: '', macengTgChat: '',
    macengServerUrl: '', macengServerToken: '',
  }, (r) => {
    lang = r.macengLang || lang;
    enabled = r.macengPatcher !== false;
    sign = !!r.macengSign;
    mode = normMode(r.macengMode);
    hdr = ['hlg', 'hdr10plus', 'dv84', 'dv81'].includes(r.macengHdr) ? r.macengHdr : 'off';
    normalizeOn = !!r.macengNormalize;
    desktopOn = !!r.macengDesktop;
    tgEnabled = !!r.macengTgEnabled;
    tgToken = String(r.macengTgToken || '');
    tgChat = String(r.macengTgChat || '');
    serverUrl = cleanServerUrl(r.macengServerUrl);
    if (r.macengServerUrl && !serverUrl) store.set({ macengServerUrl: '', macengServerToken: '' });
    serverToken = String(r.macengServerToken || '');
    if (!r.macengLang) store.set({ macengLang: lang });
    render();
    try { if (globalThis.MacengDesktop) MacengDesktop.ensure(desktopOn); } catch (e) {}
  });
  render();

  $('langEn').onclick = () => { lang = 'en'; store.set({ macengLang: lang }); render(); };
  $('langId').onclick = () => { lang = 'id'; store.set({ macengLang: lang }); render(); };
  $('patcherBtn').onclick = () => { enabled = !enabled; store.set({ macengPatcher: enabled }); render(); };
  $('signToggleBtn').onclick = () => { sign = !sign; store.set({ macengSign: sign }); render(); };
  const modeSelect = $('modeSelect');
  if (modeSelect) modeSelect.onchange = () => {
    mode = normMode(modeSelect.value);
    store.set({ macengMode: mode });
    render();
  };
  const hdrSelect = $('hdrSelect');
  if (hdrSelect) hdrSelect.onchange = () => {
    hdr = ['hlg', 'hdr10plus', 'dv84', 'dv81'].includes(hdrSelect.value) ? hdrSelect.value : 'off';
    store.set({ macengHdr: hdr });
    render();
  };
  $('normBtn').onclick = () => { normalizeOn = !normalizeOn; store.set({ macengNormalize: normalizeOn }); render(); };
  const readServerInputs = () => {
    const su = $('serverUrl');
    const st = $('serverToken');
    if (su) serverUrl = String(su.value || '').trim();
    if (st) serverToken = String(st.value || '').trim();
  };
  async function ensureServerPermission(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      const origin = u.origin + '/*';
      if (!chrome.permissions || !chrome.permissions.contains) return true;
      const has = await new Promise((resolve) => chrome.permissions.contains({ origins: [origin] }, (r) => resolve(!!r)));
      if (has) return true;
      if (!chrome.permissions.request) return true;
      return await new Promise((resolve) => chrome.permissions.request({ origins: [origin] }, (r) => resolve(!!r)));
    } catch (_) { return false; }
  }
  $('serverSave').onclick = async () => {
    readServerInputs();
    serverUrl = cleanServerUrl(serverUrl);
    if (!serverUrl) {
      store.set({ macengServerUrl: '', macengServerToken: '' }, () => {
        serverStatusMsg = TXT[lang].serverLocal; serverStatusOk = true; render();
      });
      return;
    }
    let u = null;
    try { u = new URL(serverUrl); } catch (_) {}
    if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) {
      serverStatusMsg = TXT[lang].serverInvalid; serverStatusOk = false; render(); return;
    }
    const ok = await ensureServerPermission(serverUrl);
    if (!ok) { serverStatusMsg = TXT[lang].serverFail + 'permission'; serverStatusOk = false; render(); return; }
    store.set({ macengServerUrl: serverUrl, macengServerToken: serverToken }, () => {
      serverStatusMsg = TXT[lang].serverSaved; serverStatusOk = true; render();
    });
  };
  $('serverTest').onclick = async () => {
    readServerInputs();
    serverUrl = cleanServerUrl(serverUrl);
    if (!serverUrl) {
      serverStatusMsg = TXT[lang].serverLocal; serverStatusOk = true; render(); return;
    }
    let u = null;
    try { u = new URL(serverUrl); } catch (_) {}
    if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) {
      serverStatusMsg = TXT[lang].serverInvalid; serverStatusOk = false; render(); return;
    }
    serverTesting = true; serverStatusMsg = TXT[lang].serverTesting; serverStatusOk = false; render();
    try {
      const ok = await ensureServerPermission(serverUrl);
      if (!ok) throw new Error('permission denied');
      const headers = {};
      if (serverToken) headers.Authorization = 'Bearer ' + serverToken;
      const res = await fetch(serverUrl.replace(/\/+$/, '') + '/health', { headers });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      serverStatusMsg = TXT[lang].serverOk + (j.name || 'UploadMacengMethod') + ' v' + (j.version || '');
      serverStatusOk = true;
    } catch (err) {
      serverStatusMsg = TXT[lang].serverFail + String(err && err.message || err);
      serverStatusOk = false;
    } finally {
      serverTesting = false;
      render();
    }
  };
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

  let updateBusy = false;
  const setUpdateStatus = (text, ok) => {
    const el = $('updateStatus');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('ok', ok === true);
    el.classList.toggle('err', ok === false);
  };
  const updateBtn = $('updateCheckBtn');
  if (updateBtn) {
    updateBtn.onclick = () => {
      if (updateBusy) return;
      updateBusy = true;
      const t = TXT[lang];
      const row = $('updateRow');
      if (row) row.hidden = true;
      setUpdateStatus(t.updateChecking, null);
      const finish = (res, lastErr) => {
        updateBusy = false;
        if (lastErr) { setUpdateStatus(t.updateFail + (lastErr.message || 'unknown'), false); return; }
        if (!res || !res.ok) { setUpdateStatus(t.updateFail + ((res && res.error) || 'unknown'), false); return; }
        if (res.updateAvailable) {
          setUpdateStatus(`${t.updateAvailable}${res.latest}${res.downloadUrl ? '' : ' (ZIP tidak tersedia)'}`, true);
          const link = $('updateDownload');
          if (link && res.downloadUrl) {
            link.href = res.downloadUrl;
            const sizeText = res.size ? ` (${(res.size / 1024 / 1024).toFixed(1)} MB)` : '';
            const label = $('updateDownloadText');
            if (label) label.textContent = t.updateDownloadText + sizeText;
            if (row) row.hidden = false;
          }
          return;
        }
        setUpdateStatus(`${t.updateUpToDate}${res.current})`, true);
      };
      try {
        chrome.runtime.sendMessage({ type: 'MACENG_UPDATE_CHECK' }, (res) => {
          const lastErr = chrome.runtime && chrome.runtime.lastError;
          finish(res, lastErr);
        });
      } catch (e) {
        finish(null, e);
      }
    };
  }

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      let dirty = false;
      if (changes.macengLang && changes.macengLang.newValue) { lang = changes.macengLang.newValue; dirty = true; }
      if (changes.macengPatcher) { enabled = changes.macengPatcher.newValue !== false; dirty = true; }
      if (changes.macengSign) { sign = !!changes.macengSign.newValue; dirty = true; }
      if (changes.macengMode) { mode = normMode(changes.macengMode.newValue); dirty = true; }
      if (changes.macengHdr) { hdr = ['hlg', 'hdr10plus', 'dv84', 'dv81'].includes(changes.macengHdr.newValue) ? changes.macengHdr.newValue : 'off'; dirty = true; }
      if (changes.macengNormalize) { normalizeOn = !!changes.macengNormalize.newValue; dirty = true; }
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
