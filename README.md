# UploadMacengMethod

Ekstensi browser (Manifest V3) dengan patcher MP4 faststart lokal untuk TikTok Studio. Patcher berjalan di browser, ditambah fallback re-encode FFmpeg.wasm lokal, analisis atom/metadata, dan halaman Pengaturan.

Tidak ada server dan tidak ada analitik. Pemrosesan video 100% lokal. Satu-satunya request keluar opsional adalah notifikasi Telegram (default **MATI**) ke `api.telegram.org` saat fitur itu diaktifkan.

## Fitur

- **UploadMacengMethod FastStart**: memindahkan `moov` ke depan `mdat`, rescale timescale, menulis ulang `stco/co64`, membersihkan timestamp, dan menyetel hanya tag encoder `©too`/mdta `encoder` menjadi `UploadMacengMethod` (metadata artis/komentar lain dipertahankan).
- **Re-encode fallback lokal**: FFmpeg.wasm (`@ffmpeg/core` 0.12.10) dibundel di `assets/vendor/ffmpeg/` untuk file yang ditolak FastStart (fragmented, multi-`mdat`, tabel sampel rusak). Batas 512 MB, dimensi ≤ 4096 px, timeout 15 menit; gagal = file tidak dikirim.
- **Kartu upload di TikTok Studio**: overlay, progres, info video (resolusi/FPS/bitrate/codec), dan panel **Analysis** opsional (atom, metadata, peringatan).
- **Signature & mention opsional**: caption `✦ UploadMacengMethod @maceng.3gp` + mention statis (`user_id: '0'`, tanpa lookup akun/request jaringan). Default **MATI**; aktifkan di Pengaturan.
- **Mode desktop opsional**: DNR rule khusus `main_frame` + spoof UA desktop di browser HP. Default **MATI**; aktifkan di Pengaturan lalu reload TikTok Studio.
- **Notifikasi upload Telegram opsional**: setelah video ter-patch diserahkan ke input upload TikTok Studio, service worker mengirim pesan singkat ke bot Telegram (hanya nama file, ukuran, resolusi, FPS, codec; file video tidak pernah dikirim). Default **MATI**; token bot dan chat ID disimpan lokal di `chrome.storage.local`.
- **Pengaturan & About**: bilingual EN/ID, status izin, disclaimer non-afiliasi.

## Pasang

### Chrome / Edge (PC)

1. Buka `chrome://extensions` atau `edge://extensions`, aktifkan **Developer mode**.
2. Klik **Load unpacked**, pilih folder **`GENERAL/`** (atau `iOS/` untuk Orion iOS).

### Android (Chrome, Kiwi, Lemur, Quetta, dll.)

Gunakan folder **`GENERAL/`** lewat menu eksperimental "Load unpacked" browser Anda.

### iOS (Orion Browser)

Gunakan folder **`iOS/`** melalui fitur install ekstensi Orion. Varian ini memiliki `background.js` untuk sinkronisasi aturan desktop.

> Browser membutuhkan dukungan `world: "MAIN"` content script (Chrome 111+). Ikon ekstensi belum disertakan.

## Pengaturan

Buka ikon gerigi di header popup (atau `chrome://extensions` → Details → Extension options):

| Setting | Key | Default | Fungsi |
|---|---|---|---|
| Uploader | `macengPatcher` | ON | Mengaktifkan kartu/patcher di TikTok Studio |
| Signature & mention caption | `macengSign` | OFF | Menambahkan caption `✦ UploadMacengMethod @maceng.3gp` saat publish |
| Mode desktop | `macengDesktop` | OFF | Spoof UA + viewport desktop di browser HP (perlu reload) |
| Notifikasi upload Telegram | `macengTgEnabled`, `macengTgToken`, `macengTgChat` | OFF / kosong | Kirim pesan singkat ke `api.telegram.org` saat video siap diunggah di TikTok Studio; ada tombol **Kirim Tes** |
| Bahasa | `macengLang` | `navigator.language` | EN / ID |

## Cara kerja

```
src/       sumber bersama
assets/    video perbandingan + vendor/ffmpeg
variants/  overlay per varian (manifest, README, background iOS)
GENERAL/   hasil build Chrome/Edge/Android, jangan edit manual
iOS/       hasil build Orion iOS, jangan edit manual
tools/     build.mjs + 6 suite test
docs/      docs/page-hook.md (spesifikasi page hook)
DESIGN.md  arah desain dan token dari referensi Spotify
```

- **MAIN world** (`document_start`, `tiktok.com`): `desktop-mode.js` (opt-in), `page-hook.js` (opt-in; membungkus `fetch`/XHR untuk menandatangani caption publish).
- **ISOLATED world**: `sign-setting.js`, `desktop-setting.js` (jembatan storage → MAIN), `meta.js` (parser ISO-BMFF), `patcher.js` (FastStart + verifikasi byte-level), `reencode.js` + iframe `ffmpeg-host`/`ffmpeg-worker.js`, `upload-card.js`.
- **Service worker**: `telegram-worker.js` (GENERAL) / `background.js` + `telegram-worker.js` (iOS); satu-satunya fungsi jaringan adalah mengirim notifikasi Telegram opt-in.
- **Halaman ekstensi**: `popup.html`, `options.html`, `app.html`, `desktop-rule.js`.

Detail perilaku hook (termasuk batasan dan delta terhadap fixture asli) ada di [`docs/page-hook.md`](docs/page-hook.md).

## Build & test

Butuh Node.js tanpa dependency. Lihat [`BUILD.md`](BUILD.md).

```bash
node tools/build.mjs           # regenerasi GENERAL/ dan iOS/
node tools/build.mjs --check   # verifikasi sinkronisasi tanpa menulis
node tools/test-patcher.mjs
node tools/test-patcher.mjs --built
node tools/test-meta.mjs
node tools/test-page-hook.mjs
node tools/test-upload-card.mjs
node tools/test-reencode.mjs
node tools/test-telegram.mjs
```

## Keamanan & batasan

- Semua pemrosesan video lokal. Content script hanya berjalan di `tiktok.com`.
- Signature/mention, mode desktop, dan notifikasi Telegram default mati; tidak ada pencarian akun atau endpoint internal TikTok yang dipanggil.
- Notifikasi Telegram hanya aktif jika diaktifkan pengguna dengan token bot + chat ID valid; `host_permissions` `api.telegram.org` hanya dipakai oleh service worker untuk `sendMessage`, dan video tidak pernah dikirim.
- Fallback re-encode memakai WebAssembly lokal dan CSP `'wasm-unsafe-eval'`; tidak ada script remote/CDN.
- Verifikasi E2E diuji pada Chromium lokal dengan origin `www.tiktok.com` di-spoof, bukan sesi TikTok Studio asli yang login. Varian Orion/iOS belum diuji runtime.

## Tanggung jawab pengguna & afiliasi

- Proyek ini tidak berafiliasi dengan, tidak disponsori, dan tidak didukung oleh TikTok.
- Unggah hanya konten milik Anda atau yang Anda punya izin untuk mengunggahnya.
- Gunakan dengan mematuhi [Terms of Service](https://www.tiktok.com/legal/page/row/terms-of-service/en) dan Community Guidelines TikTok. Penggunaan yang melanggar ketentuan TikTok sepenuhnya menjadi risiko pengguna.
- Ekstensi ini mengubah metadata file dan (opsional) payload publish; pahami risikonya sebelum memakai.

## Lisensi

Kode proyek ini dilisensikan di bawah **MIT License** ([`LICENSE`](LICENSE)); pengecualiannya adalah subtree `assets/vendor/ffmpeg/` serta salinannya di `GENERAL/vendor/ffmpeg/` dan `iOS/vendor/ffmpeg/`. FFmpeg.wasm `@ffmpeg/core` 0.12.10 di dalamnya dilisensikan di bawah **GPL-2.0-or-later**; lihat [`NOTICE`](NOTICE) dan teks lisensi lengkap [`assets/vendor/ffmpeg/COPYING.GPL-2.0`](assets/vendor/ffmpeg/COPYING.GPL-2.0).
