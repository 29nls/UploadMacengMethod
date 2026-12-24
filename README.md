# UploadMacengMethod

Ekstensi browser (Manifest V3) untuk TikTok Studio yang memproses video **lokal di browser** secara default: patch faststart MP4/MOV, re-encode FFmpeg.wasm atau WebCodecs, dan konversi HDR hardware. Server UploadMacengMethod tetap tersedia sebagai opsi lanjutan: isi URL server di Pengaturan hanya jika ingin method berjalan di server (lokal atau VPS).

Tidak ada analitik. Video tidak dikirim ke mana pun saat mode lokal aktif. Request keluar hanya terjadi jika Anda mengisi URL server, atau jika notifikasi Telegram (default **MATI**) diaktifkan ke `api.telegram.org`. Lihat [`server/README.md`](server/README.md) untuk opsi server.

## Fitur

- **UploadMacengMethod FastStart**: memindahkan `moov` ke depan `mdat`, rescale timescale, menulis ulang `stco/co64`, membersihkan timestamp, dan menyetel hanya tag encoder `©too`/mdta `encoder` menjadi `UploadMacengMethod` (metadata artis/komentar lain dipertahankan).
- **Re-encode lokal**: FFmpeg.wasm di dalam ekstensi meng-encode ulang H.264, mempertahankan FPS sumber (dibatasi 60), sisi pendek maksimal 1080, dan metadata HDR sumber; jalur WebCodecs hardware dipakai lebih dulu di iOS/perangkat yang mendukung. Mode **FastStart (auto)** mem-patch dulu dan hanya encode ulang jika FastStart menolak file (fragmented, multi-`mdat`, tabel sampel rusak); mode **HQ Encode** selalu encode ulang lalu patch; mode **TikTok-safe** selalu encode ulang ke batas yang didokumentasikan TikTok: sisi pendek maksimal 1080, 60 fps CFR, H.264 High 4.2, GOP 2 detik, bitrate video 12-15 Mbps, audio AAC 192 kbps, lalu patch. Kegagalan encode tidak pernah mengirim file asli.
- **MKV dan container lain**: `.mkv`/`.webm`, `.avi`, `.flv`, `.wmv`, `.mpeg`/`.mpg`, dan `.ts` dikenali lewat magic bytes (EBML, RIFF/AVI, FLV, ASF, MPEG-TS, MPEG-PS) di jalur lokal: FFmpeg.wasm men-decode lalu meng-encode ulang H.264/AAC dan patcher menulis ulang menjadi MP4. Jika URL server opsional diisi, server menangani MKV dengan remux cepat (`-c:v copy`) untuk mode auto, sedangkan container lama (AVI/FLV/WMV/MPEG) di-encode ulang. Hasil akhir selalu MP4.
- **Server opsional**: jika URL server diisi, unggah memakai TUS 1.0 per chunk 8 MB dengan resume otomatis dari `Upload-Offset`, teks tahap (Menyiapkan/Mengunggah/Server memproses/Menerima hasil) ber-ETA, dan tombol Batalkan. Server tetap menerima `POST /api/process` sekali jalan untuk kompatibilitas.
- **Smart interleaving**: Jika layout `mdat` sumber memisahkan track video dan audio (segregated), `patcher.js` membangun ulang `mdat` per sampel berdasarkan DTS dan menulis ulang `stsc`/`stco`; layout yang sudah ter-interleave sehat tidak diubah.
- **amve Dolby Vision**: payload `amve` 8 byte dari video sample entry sumber disalin ke output WebCodecs dan disuntikkan ke video `stsd` saat encode ulang (opsi `sourceAmve`); box yang sudah ada tidak diduplikasi.
- **Konversi HDR lokal (opsional)**: `macengHdr` (default `off`) mengubah video SDR menjadi 10-bit BT.2020 HEVC Main10 di browser: **Rec.2100 HLG**, **HDR10+** (SEI ST 2094-40), **Dolby Vision 8.4 (HLG)**, atau **Dolby Vision 8.1 (HDR10)**. Jalur utama memakai WebCodecs HEVC Main10 hardware + WebGL2; bila perangkat tidak punya encoder HEVC Main10 hardware, ekstensi otomatis memakai `libx265` 10-bit dari FFmpeg.wasm bawaan (`@ffmpeg/core-mt`) sehingga tetap 100% lokal meski lebih lambat. Dolby Vision memakai RPU Profile 8 valid dari template, bukan encoder tersertifikasi Dolby. Jika URL server opsional diisi, konversi HDR memakai `libx265` native di server. TikTok melakukan encode ulang upload dan dapat menurunkan HDR ke SDR secara asinkron; **HLG** adalah mode paling kompatibel. Pemutaran HDR dan boost kecerahan layar bergantung pada TikTok dan perangkat.
- **Kartu upload di TikTok Studio**: overlay, progres, info video (resolusi/FPS/bitrate/codec), dan panel **Analysis** opsional (atom, metadata, peringatan).
- **Signature & mention opsional**: caption ` UploadMacengMethod @maceng.3gp` + mention statis (`user_id: '0'`, tanpa lookup akun/request jaringan). Default **MATI**; aktifkan di Pengaturan.
- **Normalisasi payload publish opsional**: menghapus field `draft`, `canvas_config`, `vedit_segment_info`, memaksa `post_type`/`enter_post_page_from`, dan menjaga flag saved sound (`music_id_string`, `application`) serta `has_original_audio`. Default **MATI**; aktifkan di Pengaturan.
- **Mode desktop opsional**: DNR rule khusus `main_frame` + spoof UA desktop di browser HP. Default **MATI**; aktifkan di Pengaturan lalu reload TikTok Studio.
- **Notifikasi upload Telegram opsional**: setelah video ter-patch diserahkan ke input upload TikTok Studio, service worker mengirim pesan singkat ke bot Telegram (hanya nama file, ukuran, resolusi, FPS, codec; file video tidak pernah dikirim). Default **MATI**; token bot dan chat ID disimpan lokal di `chrome.storage.local`.
- **Server pemrosesan opsional**: biarkan URL server kosong untuk pemrosesan 100% lokal di browser. Untuk memakai server (lokal atau VPS), isi URL `https://...` dan token yang sama dengan `MACENG_SERVER_TOKEN` di Pengaturan.
- **Panel pemrosesan di website**: `upload.maceng.my.id` bisa memproses video memakai server lokal yang sedang berjalan di mesin pengunjung; cukup buka halaman, pilih file, mode, dan HDR.
- **Pengaturan & About**: bilingual EN/ID, pengaturan mode encode dan normalisasi payload, status izin, disclaimer non-afiliasi.
- **Cek pembaruan**: tombol **Check for updates** di Pengaturan membaca `https://upload.maceng.my.id/version.json`, membandingkan dengan versi terpasang, dan menampilkan tombol unduh ZIP bila ada versi baru. Pembaruan tidak dipasang otomatis (ekstensi unpacked tidak bisa memasang sendiri): unduh ZIP, ekstrak menimpa folder yang dimuat, lalu Reload di `chrome://extensions`.
- **Ikon ekstensi**: ikon 16/32/48/128 dari monogram M di `icons/`.

## Pasang

Unduhan rilis tersedia di https://upload.maceng.my.id. Halaman itu juga punya panel **Pemrosesan video** yang default ke `https://api.upload.maceng.my.id` (HTTPS lewat Cloudflare Tunnel); ganti URL ke `http://127.0.0.1:8787` untuk server lokal di mesin yang sama. Origin website sudah diizinkan untuk CORS.

### Chrome / Edge (PC)

1. Buka `chrome://extensions` atau `edge://extensions`, aktifkan **Developer mode**.
2. Klik **Load unpacked**, pilih folder **`GENERAL/`** (atau `iOS/` untuk Orion iOS).

### Android (Chrome, Kiwi, Lemur, Quetta, dll.)

Gunakan folder **`GENERAL/`** lewat menu eksperimental "Load unpacked" browser Anda.

### iOS (Orion Browser)

Gunakan folder **`iOS/`** melalui fitur install ekstensi Orion. Varian ini memiliki `background.js` untuk sinkronisasi aturan desktop.

> Browser membutuhkan dukungan `world: "MAIN"` content script (Chrome 111+).

## Pengaturan

Buka ikon gerigi di header popup (atau `chrome://extensions` → Details → Extension options):

| Setting | Key | Default | Fungsi |
|---|---|---|---|
| Uploader | `macengPatcher` | ON | Mengaktifkan kartu/patcher di TikTok Studio |
| Mode encode | `macengMode` | `auto` | `auto`: FastStart dulu lalu fallback encode ulang. `hq`: selalu encode ulang kualitas tinggi (sisi pendek ≤1080, FPS dan tag HDR dipertahankan) lalu patch. `safe`: TikTok-safe, selalu encode ulang ke 1080p60 CFR (H.264 High 4.2, GOP 2 detik, 12-15 Mbps, AAC 192 kbps) lalu patch |
| Konversi HDR | `macengHdr` | `off` | `off` / `hlg` / `hdr10plus` / `dv84` / `dv81`; encode HEVC Main10 hardware lewat WebCodecs + WebGL2 |
| Signature & mention caption | `macengSign` | OFF | Menambahkan caption ` UploadMacengMethod @maceng.3gp` saat publish |
| Normalisasi payload publish | `macengNormalize` | OFF | Menormalkan payload publish (draft/canvas/vedit, post type, saved sound, original audio) |
| Mode desktop | `macengDesktop` | OFF | Spoof UA + viewport desktop di browser HP (perlu reload) |
| Notifikasi upload Telegram | `macengTgEnabled`, `macengTgToken`, `macengTgChat` | OFF / kosong | Kirim pesan singkat ke `api.telegram.org` saat video siap diunggah di TikTok Studio; ada tombol **Kirim Tes** |
| Server URL | `macengServerUrl` | kosong | Kosong = pemrosesan lokal di browser. Isi `https://...` hanya untuk memakai server (lokal atau VPS) |
| Server token | `macengServerToken` | kosong | Token Bearer opsional; harus sama dengan `MACENG_SERVER_TOKEN` di server |
| Bahasa | `macengLang` | `navigator.language` | EN / ID |

## Cara kerja

```
src/       klien ekstensi + modul inti server (patcher/meta/hdr/webcodecs)
server/    server pemrosesan Node (core + HTTP)
assets/    video perbandingan, ikon ekstensi, vendor/ffmpeg (tidak dikirim di build klien)
variants/  overlay per varian (manifest, README, background iOS)
GENERAL/   hasil build Chrome/Edge/Android, jangan edit manual
iOS/       hasil build Orion iOS, jangan edit manual
tools/     build.mjs + suite test
docs/      docs/page-hook.md (spesifikasi page hook), HDR-BROWSER-PLAN.md, HDR-NATIVE-PLAN.md
DESIGN.md  arah desain dan token dari referensi Spotify
```

- **MAIN world** (`document_start`, `tiktok.com`): `desktop-mode.js` (opt-in), `page-hook.js` (opt-in; membungkus `fetch`/XHR untuk menandatangani caption publish dan/atau menormalkan payload publish).
- **ISOLATED world**: `sign-setting.js`, `normalize-setting.js`, `desktop-setting.js` (jembatan storage → MAIN), `server-client.js` + iframe `server-host` (kirim video ke server), `upload-card.js`. Modul inti (`patcher.js`, `meta.js`, `hdr.js`, `hdr-meta.js`, `webcodecs.js`, `reencode.js`) berjalan di `server/`, tidak ikut dibuild ke klien.
- **Service worker**: `telegram-worker.js` (GENERAL) / `background.js` + `telegram-worker.js` (iOS); satu-satunya fungsi jaringan adalah mengirim notifikasi Telegram opt-in.
- **Halaman ekstensi**: `popup.html`, `options.html`, `app.html`, `desktop-rule.js`.

Detail perilaku hook (termasuk batasan dan delta terhadap fixture asli) ada di [`docs/page-hook.md`](docs/page-hook.md).

## Build & test

Butuh Node.js tanpa dependency. Lihat [`BUILD.md`](BUILD.md).

```bash
node tools/build.mjs           # regenerasi GENERAL/ dan iOS/
node tools/build.mjs --check   # verifikasi sinkronisasi tanpa menulis
node tools/test-patcher.mjs
node tools/test-meta.mjs
node tools/test-page-hook.mjs
node tools/test-upload-card.mjs
node tools/test-reencode.mjs
node tools/test-webcodecs.mjs
node tools/test-telegram.mjs
node tools/test-hdr.mjs
node tools/test-server.mjs
```

## Invarian video track

Patcher hanya boleh mengubah kontainer, bukan payload video. `verifyDetailed` menuntut:

- `ftyp` brand, jumlah track, handler, serta `stsz`, `stts`, `ctts`, `stss` byte-identik.
- Video `stsd` identik setelah box `amve` aditif dilepas (injeksi amve hanya menambah metadata, tidak mengubah `avcC`/dimensi).
- Setiap sampel video byte-identik dalam urutan sampel; audio identik kecuali `AUDIO_TAIL_SAMPLE_COUNT` sampel terakhir yang ditimpa filler.
- Span sampel output harus berada di dalam `mdat` dan tidak saling tumpang tindih.

Smart interleaving hanya mengubah `stsc` dan `stco/co64` (urutan chunk di `mdat`), tidak pernah mengubah sampel, ukuran, timestamp, atau keyframe. Untuk file tanpa audio, seluruh payload `mdat` harus sama persis. amve Dolby Vision tidak mengubah bitstream video; injeksi hanya dilakukan pada salinan `stsd` output encode ulang, dan verifikasi menormalkan box aditif tersebut sebelum membandingkan.

## Keamanan & batasan

- Pemrosesan video berjalan lokal di browser secara default; video tidak dikirim ke mana pun. Jika `macengServerUrl` diisi, video dikirim ke server tersebut. Content script hanya berjalan di `tiktok.com`.
- Signature/mention, normalisasi payload publish, mode desktop, dan notifikasi Telegram default mati; tidak ada pencarian akun atau endpoint internal TikTok yang dipanggil.
- Server membatasi upload default 512 MB (`MACENG_MAX_UPLOAD_MB`); kegagalan encode/patch tidak pernah mengirim file asli. Untuk VPS gunakan HTTPS + `MACENG_SERVER_TOKEN`.
- Notifikasi Telegram hanya aktif jika diaktifkan pengguna dengan token bot + chat ID valid; `host_permissions` `api.telegram.org` hanya dipakai oleh service worker untuk `sendMessage`, dan video tidak pernah dikirim.
- Ekstensi membundel patcher/encoder inti untuk mode lokal, sehingga method dapat dianalisis dari paket ekstensi. Untuk menyembunyikan method, kosongkan URL server dan gunakan build yang di-harden; memakai server VPS memindahkan method keluar dari perangkat pengguna.
- Normalisasi payload publish hanya aktif jika diaktifkan pengguna; saat mati `page-hook.js` tidak terpasang dan payload TikTok tidak disentuh.
- Verifikasi E2E diuji pada Chromium lokal dengan origin `www.tiktok.com` di-spoof, bukan sesi TikTok Studio asli yang login: jalur lokal mem-patch dan menyerahkan file ke input upload, dan jalur server opsional diuji terpisah. WebCodecs hardware dan encode FFmpeg.wasm nyata hanya diuji sebagian; varian Orion/iOS belum diuji runtime.

## Tanggung jawab pengguna & afiliasi

- Proyek ini tidak berafiliasi dengan, tidak disponsori, dan tidak didukung oleh TikTok.
- Unggah hanya konten milik Anda atau yang Anda punya izin untuk mengunggahnya.
- Gunakan dengan mematuhi [Terms of Service](https://www.tiktok.com/legal/page/row/terms-of-service/en) dan Community Guidelines TikTok. Penggunaan yang melanggar ketentuan TikTok sepenuhnya menjadi risiko pengguna.
- Ekstensi ini mengubah metadata file dan (opsional, lewat dua pengaturan default mati) payload publish; pahami risikonya sebelum memakai.

## Lisensi

Kode proyek ini dilisensikan di bawah **MIT License** ([`LICENSE`](LICENSE)); pengecualiannya adalah subtree `assets/vendor/ffmpeg/`, yang ikut dikirim ke `GENERAL/vendor/ffmpeg/` dan `iOS/vendor/ffmpeg/`. FFmpeg.wasm `@ffmpeg/core-mt` 0.12.10 di dalamnya dilisensikan di bawah **GPL-2.0-or-later**; server memakai binary `ffmpeg-static` yang juga tunduk pada lisensi FFmpeg terkait (lihat [`NOTICE`](NOTICE)).
