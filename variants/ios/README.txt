UploadMacengMethod - Chrome/Edge extension (minimal UI)

Install:
1. Extract this ZIP.
2. Open chrome://extensions (or edge://extensions) and enable Developer mode.
3. Click Load unpacked and select the extracted folder.

Fitur saat ini (v1.16.5): patcher MP4 lokal (UploadMacengMethod FastStart) dengan pembaruan metadata encoder saja,
re-encode lokal FFmpeg.wasm dengan tiga mode: FastStart otomatis (patch dulu, encode ulang bila perlu), HQ Encode
(sisi pendek maksimal 1080, FPS dan tag HDR sumber dipertahankan, bitrate target dari sumber), dan TikTok-safe
(1080p60 CFR, H.264 High 4.2, GOP 2 detik, 12-15 Mbps, AAC 192 kbps), TikTok-safe 2K (1440p60, High 5.1, 20-26 Mbps),
dan TikTok-safe 4K (2160p60, High 5.2, 40-52 Mbps), analisis atom/metadata di TikTok Studio, cek kualitas hasil upload di
halaman Pengaturan, dan halaman Pengaturan. Ikon ekstensi 16/32/48/128 disertakan.
Payload publish TikTok tidak diubah dan tidak ada pencarian akun kecuali opsi "Normalisasi payload publish"
diaktifkan (default MATI). Signature caption & mention
@maceng.3gp opsional lewat tombol "Signature & mention caption" di Pengaturan (default MATI). Mode desktop
opsional di browser HP lewat tombol "Mode desktop" (default MATI). Notifikasi upload Telegram opsional lewat
bagian "Notifikasi Telegram" di Pengaturan (default MATI; token bot + chat ID disimpan lokal; hanya metadata
file yang dikirim ke api.telegram.org, bukan video). Pemrosesan video tetap 100% lokal. Riwayat perubahan ada di bawah.

Tanggung jawab pengguna & afiliasi:
- Ekstensi ini tidak berafiliasi dengan, tidak disponsori, dan tidak didukung oleh TikTok.
- Unggah hanya konten milik Anda atau yang Anda punya izin untuk mengunggahnya; Anda bertanggung jawab atas konten yang diunggah.
- Gunakan ekstensi ini dengan mematuhi Terms of Service dan Community Guidelines TikTok. Penggunaan yang melanggar ketentuan TikTok sepenuhnya menjadi risiko pengguna.


v1.1.0: TikTok Web posts made with this extension get the caption signature " UploadMacengMethod @maceng.3gp" (page-hook.js). It is always on and is not exposed as a popup setting.


v1.2.0: patcher.js replaced with core v5.0 (+ small MacengMp4Patcher adapter so popup.js keeps working).


v1.3.0: Kartu upload "UploadMacengMethod" tampil langsung di halaman TikTok Studio (tombol Pilih Video (AutoPatch)). Video MP4 otomatis di-patch lokal lalu diteruskan ke input upload TikTok. Jika patch gagal, file asli dikirim apa adanya. Popup tetap berfungsi seperti sebelumnya.

v1.3.1: Background kartu upload bisa berupa video. Taruh file video kamu di folder ini dengan nama bg.mp4 (dianjurkan di bawah 10 MB, tanpa suara tidak masalah), lalu Reload extension. Tanpa bg.mp4 kartu memakai background polos.

v1.3: Kartu upload dibuat minimalis. Menampilkan progres patch 0-100%, chip format (H.264/AVC, H.265/HEVC, MP4, MOV), dan info video (resolusi, FPS, bitrate, codec) yang dibaca lokal dari file. Background video tetap lewat bg.mp4 (opsional).

v1.3:
- Popup disederhanakan: Launch TikTok Studio, Patcher ON/OFF, Buka di Tab Baru. Log, report, dan info video dihapus dari popup.
- Info video (resolusi, FPS, ukuran, bitrate, codec) + progres patch hanya tampil di TikTok Studio saat Patcher ON.
- Bahasa kartu di TikTok Studio mengikuti pilihan EN/ID di popup.
- Perbaikan: video yang dipilih tidak lagi bisa "hilang" (harus pilih 2x). File selalu diteruskan ke TikTok (ter-patch, atau asli jika patch gagal).

v1.3: Tombol Launch TikTok Studio membuka https://www.tiktok.com/tiktokstudio/upload?from=upload (tidak lagi lewat link onelink). Popup dirapikan dengan garis pemisah, label seksi, hint, dan footer.

v1.3.2: Desktop mode otomatis. Di browser HP (Kiwi, Quetta, Lemur, dll) tombol Launch TikTok Studio mengganti User-Agent ke tiktok.com menjadi desktop (desktop-rule.js + background.js) dan desktop-mode.js menyamakan navigator + viewport 1280. Di PC tidak ada perubahan.

v1.3.4: Warna tombol kartu Studio jadi #FE2B54. Toggle Patcher bergaya iOS (ON hijau #4BDF7F). Background tombol Launch TikTok Studio bisa diganti video: taruh bglaunch.mp4 di folder ini (tanpa file itu, background tetap hitam polos).

v1.3.1 (update): Background selalu hitam (tidak ikut mode terang/gelap HP). Bug video background hilang setelah keluar dari Chrome diperbaiki (video diputar ulang otomatis saat kembali). Tab baru: Patcher ON/OFF di kiri, Buka di Tab Baru di kanan. Ditambah bagian "LIHAT PERBEDAANNYA / SEE THE DIFFERENCE" dengan video perbandingan: taruh file compare.mp4 di folder ini. Hint, MACENG v1.3.1 dan 100% LOCAL sekarang di bawah video perbandingan.


=====================================================================
v1.4.0 - UploadMacengMethod
=====================================================================
- patcher.js diganti dengan core baru (core UploadMacengMethod FastStart) yang sudah di-rebrand
  menjadi "UploadMacengMethod" (tag artist/metadata = "UploadMacengMethod"). Ada adapter kecil
  MacengMp4Patcher supaya upload-card.js tetap berjalan tanpa perubahan.
- FIX error "'background.scripts' requires manifest version of 2 or lower":
  background.js dihapus dan blok "background" dibuang dari manifest. Desktop mode
  sekarang dipasang dari popup (tombol Launch TikTok Studio), jadi manifest bersih
  dan jalan di Chrome, Kiwi, Lemur, Quetta, dan Orion tanpa error.
- Tambah shim chrome/browser agar API ekstensi juga jalan di browser WebExtension (Orion iOS).
- Pre-check file sebelum patch (fragmented MP4 / >4GB ditolak dengan pesan jelas).

Browser yang dituju
- Android: Chrome, Lemur, Quetta, Kiwi  (Developer mode ON -> "(from .zip/.crx/.user.js)" -> pilih ZIP).
- iOS: Orion Browser (Settings -> Extensions). Orion tidak punya "Load unpacked";
  paket ini harus dimuat lewat fitur install ekstensi Orion.
- PC: Chrome / Edge -> Load unpacked.


=====================================================================
v1.4.1 - Perbaikan audio
=====================================================================
- FIX audio delay / tidak sinkron dengan gerakan video: sample rate, jumlah channel, dan
  AudioSpecificConfig diambil apa adanya dari file sumber (tidak ada label tetap 48 kHz /
  stereo). Di mdhd hanya creation/modification timestamp yang di-nol-kan; timescale dan
  stsd audio tidak disentuh. Audio 44.1 kHz (atau 32 kHz) tetap di rate aslinya.
- FIX suara jadi kecil: jumlah channel asli dipakai, termasuk frame mono untuk ekor
  senyap; audio mono tetap mono (tidak dilabeli stereo yang menurunkan volume ~3 dB).
- FIX lagu/sound tidak terdeteksi: sound asli tetap terdeteksi karena yang dipakai ASC
  asli, bukan ASC tetap 48 kHz stereo.
- Priming / edit list audio sumber dipertahankan (sinkron A/V lebih akurat).
- Track audio non-AAC-LC (mis. MP3 di dalam MP4) tidak ditolak: header dan sample table
  tetap utuh, hanya beberapa sample ekor yang ditimpa filler.
- Audio hasil patch sama dengan sumber, kecuali beberapa sample ekor yang ditimpa filler.


=====================================================================
v1.4.2 - SoundSafe & CoverSafe (selalu ON)
=====================================================================
- Tambah soundsafe-hook.js sebagai content script (MAIN world, document_start) di
  halaman TikTok. Selalu aktif, tidak ada tombol/toggle baru di popup maupun kartu.
- Fungsi: saat posting, payload dinormalisasi agar sound asli aman (has_original_audio,
  buang draft/canvas_config/vedit_segment_info, dll.) dan field cover/thumbnail/poster
  dikembalikan seperti semula (CoverSafe).
- Dimuat langsung lewat manifest (content script MAIN world), jadi injector + sinkron
  setting dari popup tidak diperlukan: fitur permanen ON.
- Watermark bawaan hook (F R Y 60fps) dimatikan permanen supaya tidak dobel dengan
  tanda tangan MACENG di page-hook.js.


=====================================================================
v1.4.1 SOUND FIX (rilis akhir: audio fix + SoundSafe & CoverSafe)
=====================================================================
- Patch gagal: kartu menampilkan "Gagal" (ID) / "Failed" (EN) berwarna merah + toast alasan,
  dan video TIDAK dikirim ke TikTok (sebelumnya video asli diteruskan).
- Tag metadata artist sekarang: "UploadMacengMethod https://tiktok.com/@maceng.3gp".


=====================================================================
v1.4.2 iOS (Orion) - perbaikan install
=====================================================================
- FIX "Extensions Error: Something went wrong" di Orion iOS: blok "background" tetap
  dipertahankan karena Orion menolak paket tanpa background entry. Namun array "scripts"
  (khusus MV2) dihapus, cukup "service_worker". background.js tetap memasang ulang aturan
  UA desktop saat install/startup.
- Semua fitur v1.4.1 (audio fix) dan SoundSafe/CoverSafe tetap ada.

v1.4.3 iOS: patcher.js diganti dengan core UploadMacengMethod FastStart (komentar header dipertahankan, tag "UploadMacengMethod https://tiktok.com/@maceng.3gp") + adapter kecil MacengMp4Patcher agar upload-card.js tetap berfungsi.


=====================================================================
v1.4.4 - perbaikan manifest & versi
=====================================================================
- Hapus "background.scripts" (khusus MV2) dari manifest iOS.
- Tambah "minimum_chrome_version": "111".
- Tambah host permission apex "https://tiktok.com/*".
- Versi manifest dan footer sekarang sama: v1.4.4.


=====================================================================
v1.5.0 - Rebrand ke UploadMacengMethod
=====================================================================
- Nama produk di manifest, popup, kartu upload, footer, dan dokumentasi diganti
  dari HIDZZ menjadi UploadMacengMethod (label pendek: MACENG).
- Semua identifier internal ikut rebrand: class CSS .maceng-*, storage macengLang /
  macengPatcher, global MacengMeta / MacengMp4Patcher / MacengDesktop, penanda
  window __MACENG_PAGE_HOOK__, dan pesan MACENG_PAGE_HOOK.
- Engine patcher menjadi UploadMacengMethod FastStart; tag metadata MP4 menjadi
  "UploadMacengMethod https://tiktok.com/@maceng.3gp".
- Handle akun TikTok diganti menjadi @maceng.3gp.
- Versi manifest dan footer: v1.5.0.


=====================================================================
v1.5.1 - Handle akun @maceng.3gp
=====================================================================
- Handle akun TikTok di page-hook.js, signature caption, mention, URL pencarian
  akun, dan tag metadata MP4 menjadi @maceng.3gp / https://tiktok.com/@maceng.3gp.
- Versi manifest dan footer: v1.5.1.


=====================================================================
v1.5.2 - Signature ✦ UploadMacengMethod @maceng.3gp
=====================================================================
- Prefix signature caption di page-hook.js diganti dari "✦ Upload Method" menjadi
  "✦ UploadMacengMethod", sehingga signature lengkap menjadi
  "✦ UploadMacengMethod @maceng.3gp".
- Pola pendeteksi signature lama ikut diperbarui agar signature yang sudah ada
  tidak terduplikasi saat publish ulang.
- Versi manifest dan footer: v1.5.2.


=====================================================================
v1.5.3 - Bersihkan signature lama dan baru saat publish
=====================================================================
- Saat publish, page-hook.js sekarang menghapus signature lama
  "✦ Upload Method @..." DAN signature baru "✦ UploadMacengMethod @..."
  sebelum menambahkan signature baru satu kali, sehingga caption lama tidak
  berakhir dengan dua signature.
- Versi manifest dan footer: v1.5.3.



=====================================================================
v1.6.0 - Halaman Pengaturan & About
=====================================================================
- Tambah halaman pengaturan & about (options.html + options.js), terdaftar sebagai
  options_ui (open_in_tab: true) di manifest GENERAL dan iOS.
- Bagian Settings: toggle Uploader ON/OFF (macengPatcher), pilihan bahasa EN/ID
  (macengLang), dan status mode desktop (otomatis di browser HP, tidak perlu di desktop).
- Bagian About: nama produk, versi, deskripsi singkat, info fitur & batas lokal,
  daftar izin (storage, declarativeNetRequest, host tiktok.com), link akun
  https://tiktok.com/@maceng.3gp, dan kredit MACENG.
- Tombol pengaturan (ikon gear) ditambahkan di header popup dan app tab.
- Pengaturan tersinkron dengan popup lewat chrome.storage.local.
- Versi manifest dan footer: v1.6.0.


=====================================================================
v1.7.0 - Re-encode fallback, pembersihan metadata, panel analisis
=====================================================================
- Fallback re-encode lokal via FFmpeg.wasm yang dibundel (assets/vendor/ffmpeg,
  @ffmpeg/core-mt 0.12.10, offline, tanpa CDN). Dipicu saat patcher FastStart menolak
  file (fragmented/multi-mdat/tabel rusak/gagal verifikasi). Batas input 512 MB dan
  dimensi 4096 px, timeout 15 menit; jika gagal tetap fail-closed (video tidak
  dikirim). Hasil re-encode di-patch ulang dan diverifikasi ulang sebelum dikirim.
- Pembersihan metadata: ©too = "UploadMacengMethod https://tiktok.com/@maceng.3gp",
  ©ART = "UploadMacengMethod", tag ©cmt lama dihapus, entri mdta encoder/artist/comment
  lama dibersihkan; metadata lain (©nam, covr, key mdta tak terkait) dipertahankan
  dan disatukan dalam satu pohon udta kanonik.
- Panel analisis atom/metadata di kartu upload: daftar atom top-level + anak moov,
  tag metadata, dan peringatan seperti fragmented/multi-mdat/HDR/resolusi/fps,
  dengan toggle Analysis/Analisis.
- Versi manifest dan footer: v1.7.0.


=====================================================================
v1.8.0 - Mitigasi ToS: payload tidak dimodifikasi & signature opsional
=====================================================================
- Menghapus soundsafe-hook.js beserta normalisasi flag publish (kualitas/audio/
  bitrate/sound). Ekstensi tidak lagi mengubah payload publish TikTok dan tidak
  lagi menimpa JSON.stringify.
- Signature caption & mention @maceng.3gp sekarang opsional, default MATI,
  diatur lewat tombol "Signature & mention caption" di halaman Pengaturan
  (storage macengSign). Saat mati: caption tidak diubah, tidak ada pencarian
  akun, dan page hook tidak dipasang. Saat aktif: caption publish diberi
  signature dan mention seperti sebelumnya.
- Versi manifest dan footer: v1.8.0.


=====================================================================
v1.9.0 - Mitigasi ToS lanjutan: tanpa lookup akun, metadata minimal, desktop opsional
=====================================================================
- Page hook tidak lagi melakukan pencarian akun otomatis ke endpoint internal TikTok
  (/api/upload/search/user/, /api/search/user/full/) dan tidak memakai cookie sesi untuk
  lookup. Mention memakai handle statis @maceng.3gp dengan user_id 0 tanpa sec_uid.
  Signature caption tetap opsional (default MATI).
- Pembersihan metadata MP4 sekarang hanya memperbarui tag encoder ©too menjadi
  "UploadMacengMethod" (tanpa URL/handle). ©ART, ©cmt, mdta artist/comment, dan metadata
  lain dipertahankan; tidak ada tag artist yang ditimpa atau dihapus.
- Mode desktop sekarang opsional, default MATI, lewat tombol "Mode desktop" di Pengaturan
  (storage macengDesktop) dan hanya tersedia di browser HP. Aturan DNR User-Agent dibatasi
  ke request main_frame; muat ulang TikTok Studio setelah mengubah. Tidak lagi aktif otomatis.
- Tambah catatan tanggung jawab pengguna dan ketidakafiliasian dengan TikTok di README
  dan halaman Pengaturan.
- Versi manifest dan footer: v1.9.0.


=====================================================================
v1.10.0 - Notifikasi upload Telegram (opsional)
=====================================================================
- Tambah notifikasi upload Telegram opsional di halaman Pengaturan (bagian
  "Notifikasi Telegram": toggle, token bot, chat ID, Simpan, Kirim Tes; bilingual EN/ID).
  Default MATI (macengTgEnabled=false); token (macengTgToken) dan chat ID (macengTgChat)
  disimpan lokal di chrome.storage.local.
- Service worker baru telegram-worker.js (GENERAL sebagai service_worker; iOS diimpor oleh
  background.js) mengirim POST ke api.telegram.org/bot<token>/sendMessage hanya setelah
  video ter-patch berhasil diserahkan ke input upload TikTok Studio. Isi pesan hanya nama
  file, ukuran, resolusi, FPS, dan codec; byte video tidak pernah dikirim. Validasi format
  token/chat, validasi pengirim (hanya tiktok.com atau halaman ekstensi), timeout 12 detik,
  dan tanpa log token.
- Tambah host permission https://api.telegram.org/* di kedua manifest; halaman Pengaturan
  mencantumkan izin baru dan teks privasi diperbarui (pemrosesan video tetap lokal; hanya
  notifikasi Telegram opt-in yang keluar ke api.telegram.org). Footer diubah menjadi LOCAL VIDEO.
- Tambah tools/test-telegram.mjs (44 check) dan perbarui BUILD.md/README.
- Versi manifest dan footer: v1.10.0.


=====================================================================
v1.10.1 - Perbaikan notifikasi Telegram saat delivery
=====================================================================
- FIX ReferenceError variabel meta (block scope) di upload-card.js yang membuat
  notifikasi Telegram tidak pernah terkirim setelah video berhasil diserahkan
  ke input upload TikTok Studio (error tertelan try/catch dan memunculkan toast).
  Variabel meta kini di-hoist ke scope processFile; pesan Telegram terkirim
  dengan metadata file.
- Tambah kasus test 2-telegram-notify di tools/test-upload-card.mjs (sekarang 38 kasus).
- Versi manifest dan footer: v1.10.1.


=====================================================================
v1.11.0 - UI Spotify-inspired, accessibility, dan copy fixes
=====================================================================
- Token desain gelap: #000/#121212/#1f1f1f, teks #fff/#b3b3b3, satu accent hijau
  #1ed760; kartu upload memakai token yang sama (lihat DESIGN.md).
- Target sentuh minimal 44px, fokus keyboard terlihat, state disabled, dukungan
  prefers-reduced-motion, dan layout 320px tanpa overflow horizontal.
- Hapus video latar autoplay di popup, app, dan kartu upload; video perbandingan
  kini memakai controls dan atribut ukuran eksplisit.
- Copy faktual tanpa em dash dan tanpa emoji di notifikasi Telegram; komentar kode
  dibersihkan dari banner dan riwayat versi.
- Versi manifest dan footer: v1.11.0.


=====================================================================
v1.12.0 - Keunggulan pipeline ABIMS (mode HQ, normalisasi payload, ikon)
=====================================================================
- Mode encode lewat Pengaturan (storage macengMode, default "auto"):
  "FastStart (auto)" mem-patch dulu lalu fallback encode ulang hanya saat FastStart gagal;
  "HQ Encode" selalu encode ulang lalu patch. Fallback re-encode kini memakai meta sumber:
  FPS dipertahankan (dibatasi 60), sisi pendek maksimal 1080, bitrate target 0.877x
  bitrate sumber (lantai 1.2 Mbps di auto, 6 Mbps di HQ, maks 15 Mbps; CRF 20 bila
  bitrate tidak diketahui), tag warna HLG/PQ dipertahankan, metadata/chapters dihapus.
- Normalisasi payload publish opsional (storage macengNormalize, default MATI) lewat
  normalize-setting.js + page-hook.js: menghapus draft/canvas_config/vedit_segment_info,
  memaksa post_type 3 dan enter_post_page_from 1, menurunkan music_id_string dari
  music_info.id, menjaga saved sound (hapus tiktok_snap_shot_lite_params, application 1),
  dan menyetel has_original_audio 1 saat tidak ada musik eksternal.
- Tambah ikon ekstensi 16/32/48/128 (monogram M di tile hijau) di manifest GENERAL dan iOS.
- meta.js: fpsNum/fpsDen, rotation, hdrMode, hasAudio; reencode.js: buildArgs().
- Test: meta 14 kasus, reencode 21 kasus, upload-card 42 kasus, page-hook 20 kasus.
- Versi manifest dan footer: v1.12.0.


=====================================================================
v1.13.0 - WebCodecs iOS, smart interleaving, dan amve Dolby Vision
=====================================================================
- Tambah webcodecs.js: jalur encode hardware iOS/WebKit (VideoDecoder + VideoEncoder
  H.264, prefer-hardware) yang mendemux MP4/MOV lokal, me-render frame dengan rotasi
  dan skala ke sisi pendek maksimal 1080, meng-encode H.264, mempertahankan audio AAC
  apa adanya, lalu memux MP4 FastStart dengan sampel ter-interleave. Jika WebCodecs
  tidak didukung atau sumber HDR/codec tidak cocok, reencode.js otomatis fallback ke
  FFmpeg.wasm. Mode HQ dan fallback tetap memakai bitrate/FPS yang sama.
- Smart interleaving: layout mdat yang terpisah (semua video lalu semua audio)
  dibangun ulang per sampel berdasarkan DTS (stsc/stco ditulis ulang); layout yang
  sudah sehat tidak diubah. Ini yang membuat output WebCodecs langsung streamable.
- amve Dolby Vision: payload amve 8 byte dari video sample entry sumber disalin ke
  output WebCodecs dan disuntikkan ke video stsd oleh patcher saat encode ulang
  (opsi sourceAmve); box yang sudah ada tidak diduplikasi.
- Invarian video track: stsz, stts, ctts, stss, dan stsd (setelah amve aditif dilepas)
  byte-identik; sampel video byte-identik berurutan; audio identik kecuali ekor filler;
  verifier menolak span di luar mdat atau tumpang tindih. Hanya stsc/stco yang boleh
  berubah karena interleaving.
- Versi manifest dan footer: v1.13.0.


=====================================================================
v1.14.0 - Konversi HDR offline dengan akselerasi GPU (WebCodecs HEVC Main10)
=====================================================================
- Tambah pengaturan "Konversi HDR" (storage macengHdr, default "off"): Off (SDR),
  Rec.2100 HLG, HDR10+, Dolby Vision 8.4 (HLG), dan Dolby Vision 8.1 (HDR10).
- hdr.js: konversi SDR ke BT.2020 10-bit limited-range lewat WebGL2 (HLG/PQ OETF,
  white SDR dipetakan ke 203 nits) dan subsampling chroma 4:2:0, plus jalur CPU
  referensi untuk test. hdr-meta.js: payload SEI HDR10+ ST 2094-40 (T.35, maxscl,
  average maxRGB, 9 persentil), box colr/mdcv/clli/dvvC/amve, serta injeksi NAL
  SEI/RPU ke access unit HEVC. Template RPU Dolby Vision Profile 8.1/8.4 berasal
  dari dovi_tool 2.3.4 (bucket low/mid/high); L1 dipilih dari luminansi frame.
- webcodecs.js: memilih VideoEncoder HEVC Main10 (hvc1.2.4.L120/L150.B0,
  prefer-hardware), frame I420P10 dengan colorSpace BT.2020 HLG/PQ, mux hvc1 FastStart
  dengan kotak HDR, dan menyisipkan SEI/RPU sebelum VCL. reencode.js dan upload-card.js
  memaksa jalur WebCodecs saat HDR aktif dan tidak fallback diam-diam ke SDR/FFmpeg.
- Batasan: butuh encoder HEVC Main10 hardware dan WebGL2 (Chrome Android, Windows 11
  24H2 Chrome 158+ D3D12, Safari/Orion, macOS). FFmpeg.wasm tetap SDR. Dolby Vision
  memakai RPU valid dari template, bukan encoder Dolby bersertifikat. TikTok melakukan
  encode ulang upload dan dapat menurunkan HDR menjadi SDR setelah diproses server;
  HLG adalah mode paling kompatibel. Pemutaran HDR dan boost kecerahan layar
  bergantung pada TikTok dan perangkat.
- Test baru tools/test-hdr.mjs (25 kasus) mencakup math warna, I420P10, payload/SEI
  HDR10+, box HDR/DV, injeksi NAL, dan encode end-to-end dengan WebCodecs tiruan.
- Versi manifest dan footer: v1.14.0.


=====================================================================
v1.15.0 - Kembali 100% lokal di browser; server menjadi opsi lanjutan
=====================================================================
- Default `macengServerUrl` sekarang kosong: video diproses lokal di browser
  (patcher MP4/MOV, FFmpeg.wasm/WebCodecs re-encode, HDR hardware). Tidak ada
  video yang dikirim ke mana pun.
- Build kembali menyertakan modul inti lokal (patcher.js, meta.js, hdr.js,
  hdr-meta.js, webcodecs.js, reencode.js) dan vendor/ffmpeg di kedua varian.
- Pengaturan: kolom URL server bisa dikosongkan untuk mode lokal; nilai lama
  `http://127.0.0.1:8787` otomatis dianggap mode lokal. Tombol Simpan/Uji
  menampilkan status mode lokal saat URL kosong.
- Halaman Pengaturan dan popup menjelaskan pemrosesan lokal sebagai default;
  server (lokal/VPS) tetap tersedia sebagai opsi lanjutan dengan token Bearer.
- host_permissions statis localhost dihapus; izin server diminta saat diisi.
- Versi manifest dan footer: v1.15.0.

=====================================================================
v1.15.1 - Tombol Select video di TikTok Studio berfungsi lagi
=====================================================================
- Tombol "Select video" di kartu upload kini mengklik kontrol nyata (button/label/link
  atau elemen pointer-cursor), bukan wrapper drop-zone ber-class "upload" yang
  menelan klik.
- Fallback terakhir `openPicker()` langsung ke `input[type=file]` tanpa klik wrapper.
- Test regresi `1-wrapper-class` dan `1-pointer-div` ditambahkan (47/47 lulus).
- Versi manifest dan footer: v1.15.1.

=====================================================================
v1.15.2 - Select video membuka dialog file langsung lewat input
=====================================================================
- openPicker() kini mengklik input[type=file] lebih dulu (dijamin membuka
  dialog OS dalam gesture pengguna), lalu tombol native sebagai fallback.
  Tombol TikTok yang bergantung pada pointerdown/mousedown tidak lagi
  memblokir pembukaan dialog.
- Pencarian input juga menembus open shadow root.
- Test regresi 1-pointerdown-button ditambahkan (48/48 lulus).
- Versi manifest dan footer: v1.15.2.


v1.15.3 - HDR gagal jelas saat encoder HEVC Main10 tidak tersedia
=====================================================================
- Pemilihan jalur HDR kini memeriksa kemampuan encoder HEVC Main10
  perangkat lebih dulu (probe WebCodecs ter-cache). Perangkat tanpa
  encoder HEVC Main10 hardware langsung mendapat pesan jelas, bukan
  kegagalan encoder yang membingungkan.
- HDR tidak lagi jatuh ke FFmpeg.wasm (binary bawaan tidak punya x265),
  sehingga tidak pernah menghasilkan file SDR diam-diam.
- Pesan galat mengarahkan ke server di Pengaturan untuk HDR di perangkat
  tanpa encoder hardware.
- Test regresi 25-hdr-no-hardware-refuses dan 26-hdr-hardware-path
  ditambahkan (26/26 lulus).
- Versi manifest dan footer: v1.15.3.


v1.16.5 - Profil TikTok-safe 2K/4K, pengingat HD, dan cek kualitas
------------------------------------------------

- Mode TikTok-safe sekarang punya tiga profil: 1080p60 (High 4.2, 12-15 Mbps), 2K 1440p60 (High 5.1, 20-26 Mbps), dan 4K 2160p60 (High 5.2, 40-52 Mbps). Semua memakai 60 fps CFR, GOP 2 detik, dan AAC 192 kbps.
- Kartu upload menampilkan pengingat "More options -> Allow high-quality uploads (Upload HD)" dan peringatan delivery untuk profil 2K/4K (TikTok bisa tetap menyajikan 1080p/720p).
- Halaman Pengaturan mendapat bagian "Cek kualitas": tempel link video TikTok yang sudah diposting untuk melihat daftar rendition yang disajikan TikTok (resolusi, fps, bitrate, ukuran) dan membandingkannya dengan file terakhir yang dikirim dari kartu.
- Server dan panel situs mendukung mode safe2k dan safe4k, plus pemilihan mode 2K/4K di situs.
- Perbaikan: filter scale di encode lokal sekarang menyubstitusi ukuran sisi pendek dengan benar (sebelumnya `${e}` literal).
- Test baru: test-quality.mjs, kasus safe2k/safe4k di test-reencode, test-upload-card, dan test-server.
- Versi manifest dan footer: v1.16.5.


v1.16.4 - Perbaikan versi server, metadata HDR, dan fallback mode encode
------------------------------------------------

- Server: versi dibaca dari server/package.json (1.16.4); /health dan header X-Maceng-Version tidak lagi basi di 1.15.0.
- Server: metadata master-display x265 memakai primaries BT.2020, sama dengan zscale dan box mdcv (bukan BT.709).
- Konversi HDR kini juga berlaku untuk container non-MP4 (MKV/AVI/FLV/WMV/MPEG/TS) di jalur lokal, tidak lagi diabaikan diam-diam.
- Mode TikTok-safe dan konversi HDR gagal tertutup: bila encode ulang gagal, video tidak dikirim. Mode HQ tetap memakai FastStart patch disertai peringatan di kartu.
- README ditulis ulang untuk pemula; dokumentasi BUILD dan server disesuaikan.
- Test baru: health-version, hdr-hlg-mastering-bt2020, 25d-transcode-hdr, 6-mode-hdr-transcode, 6-mode-safe-fails-closed. Hasil: test-upload-card 60/60, test-reencode 38/38, test-server 34 checks.
- Versi manifest dan footer: v1.16.4.

v1.16.3 - Mode TikTok-safe (1080p60 CFR)
------------------------------------------------

- Mode encode baru `safe` (TikTok-safe) di Pengaturan, kartu upload, dan panel situs: selalu encode ulang H.264 High 4.2, sisi pendek maksimal 1080, 60 fps CFR (sumber di atas 60 fps diturunkan ke 60), GOP 2 detik, bitrate video 12-15 Mbps, audio AAC 192 kbps, lalu patch faststart.
- Peringatan kartu baru untuk sumber di atas 1080p (`res-over-1080`); `fps-high` sekarang memakai batas 60 fps untuk semua resolusi.
- Server: mode `safe` memakai x264 dengan argumen yang sama (GOP, bitrate, audio 192k) untuk MP4/MOV dan container MKV/AVI/FLV/WMV/MPEG.
- Mode `safe` selalu lewat FFmpeg (bukan WebCodecs) supaya level, GOP, dan bitrate tepat.
- Downscale >1080p berjalan di FFmpeg.wasm untuk MP4 maupun MKV/AVI/FLV: filter graph dijalankan single-thread (`-filter_threads 1`) karena filter `scale` menggantung di core multithread tanpa itu.
- Versi manifest dan footer: v1.16.3.


v1.16.2 - Picker mobile hanya di ponsel dan tablet
------------------------------------------------

- Deteksi mobile memakai user agent (Android/iPhone/iPod/Mobile), `navigator.userAgentData.mobile`, dan iPadOS (Macintosh + layar sentuh). Laptop dengan layar sentuh tetap memakai daftar format lengkap, jadi MKV/AVI/FLV tidak hilang.
- Input tanpa atribut `accept` kini tetap kehilangan `capture` sementara di perangkat mobile, dan nilai `capture` asli (mis. `environment`) dipulihkan apa adanya setelah dialog ditutup.
- Kasus uji baru: `1-touch-laptop-accept`, `1-ipados-accept`, `1-capture-restore`; `tools/test-upload-card.mjs` 56/56 lulus.


v1.16.1 - Picker mobile diarahkan ke galeri
------------------------------------------------

- Di perangkat sentuh, `accept` dipersempit ke MP4/MOV (`mp4, m4v, mov, video/mp4, video/quicktime`) dan atribut `capture` dilepas sementara, supaya pemilih file Android/iOS membuka galeri alih-alih kamera. Desktop tetap memakai daftar format lengkap.
- Atribut `accept` dan `capture` dipulihkan seperti semula setelah dialog ditutup.
- Dua kasus uji baru di `tools/test-upload-card.mjs` (touch dan desktop), 53/53 lulus.


v1.16.0 - Upload TUS resumable, progres 4 tahap, dan heartbeat
------------------------------------------------

- Server: endpoint TUS 1.0 (`POST /api/tus`, `PATCH /api/tus/:id`, `HEAD /api/tus/:id`, `POST /api/tus/:id/finish`) dengan Upload-Offset, Upload-Length, Upload-Metadata; sesi mengembalikan 409 saat offset tidak cocok dan 404 setelah hasil diambil.
- Panel situs: unggah per chunk 8 MB dengan resume dari offset server, teks tahap Menyiapkan / Mengunggah / Server memproses / Menerima hasil beserta perkiraan sisa waktu, tombol Batalkan, dan fallback POST tunggal untuk server lama.
- Ekstensi: host server memakai TUS lebih dulu, meneruskan progres ke kartu upload, dan mengirim ping /health tiap 20 detik selama tahap proses agar channel tetap hidup.
- CORS: metode PATCH/HEAD dan header TUS diizinkan; header TUS diekspos ke klien.


v1.15.9 - Dukungan container AVI, FLV, WMV, dan MPEG di jalur lokal
------------------------------------------------

- File non-MP4 dikenali lewat magic bytes (RIFF/AVI, FLV, ASF/WMV, MPEG-TS, MPEG-PS) dan container itu kini diterima lewat jalur lokal: FFmpeg.wasm men-decode lalu meng-encode ulang ke H.264/AAC MP4, kemudian dipatch seperti biasa.
- Input file: atribut accept TikTok diperlebar sementara saat kartu membuka dialog file, sehingga picker OS tidak menyembunyikan .mkv/.avi/.flv/.wmv/.mpeg.
- Chip format baru (AVI, FLV, WMV, MPEG) hanya tampil bila file yang dipilih cocok.
- Server: deteksi container digeneralisasi; MKV tetap remux cepat (-c:v copy) untuk mode auto, sedangkan AVI/FLV/WMV/MPEG di-encode ulang.
- Hasil selalu dikirim sebagai .mp4 (ekstensi sumber diganti).
- Versi manifest dan footer: v1.15.9.


v1.15.7 - File MKV dikirim sebagai .mp4 dan encode lokal gagal cepat
------------------------------------------------

- Video hasil patch dari sumber .mkv sekarang dikirim ke TikTok dengan nama .mp4, karena TikTok Studio menolak byte MP4 dengan ekstensi .mkv.
- Watchdog encode lokal: bila encoder wasm tidak melaporkan progres selama 4 menit, proses dihentikan dengan pesan yang meminta memakai Server atau memperkecil file, bukan menggantung sampai batas 15 menit.
- Versi manifest dan footer: v1.15.7.

v1.15.6 - Encoder lokal memakai preset yang tidak macet
------------------------------------------------

- Preset x264 di jalur encode lokal diganti dari veryfast ke faster: preset veryfast macet di FFmpeg.wasm sehingga encode ulang gagal dengan pesan encoder lokal tidak tersedia.
- Versi manifest dan footer: v1.15.6.

v1.15.5 - Host encoder lokal tahan iframe hilang
=====================================================================
- ffmpeg-host.js mengirim ping "ready" ke parent saat skrip host selesai
  dimuat, sehingga handshake tidak bergantung pada event load iframe saja.
- reencode.js: bila iframe host dihapus halaman, waitHostReady memasang
  ulang iframe secara berkala; pesan galat "Local encoder unavailable"
  kini menyebutkan alasannya (iframe dihapus, tidak ada window, atau
  halaman host tidak merespons).
- Test regresi 9b-ready-ping dan 9-host-not-ready (dengan alasan)
  ditambahkan; test-reencode 28/28 lulus.
- Versi manifest dan footer: v1.15.5.


v1.15.4 - HDR lokal tetap jalan tanpa encoder HEVC hardware
=====================================================================
- Konversi HDR kini punya fallback software 100% lokal: FFmpeg.wasm
  diganti ke @ffmpeg/core-mt 0.12.10 (multithread, dengan
  ffmpeg-core.worker.js) sehingga libx265 benar-benar berjalan; core
  single-thread sebelumnya macet di x265.
- reencode.js: buildHdrArgs() mengubah SDR ke BT.2020 10-bit lewat
  zscale + libx265 (HLG arib-std-b67 / PQ smpte2084), tag hvc1,
  bframes=0, pools=2:frame-threads=2, dan timeout HDR 30 menit.
- webcodecs.js: remuxHdr() menyisipkan SEI HDR10+ / RPU Dolby Vision
  per sampel dan menulis box colr/mdcv/clli/dvvC/amve setelah encode
  x265. Jalur hardware WebCodecs tetap dipakai lebih dulu bila ada.
- Pengaturan dan dokumentasi HDR diperbarui; buildHdrArgs dan
  remuxHdr ditambahkan ke test.
- Versi manifest dan footer: v1.15.4.
