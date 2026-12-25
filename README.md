# UploadMacengMethod

Ekstensi browser untuk **TikTok Studio** yang menyiapkan video sebelum diunggah: merapikan MP4/MOV (faststart), mengubah container lain (MKV/AVI/FLV/WMV/MPEG/TS) menjadi MP4, meng-encode ulang bila perlu, dan secara opsional mengonversi video SDR menjadi HDR.

Secara default semuanya berjalan **di browser Anda sendiri** (lokal). Video tidak dikirim ke mana pun, kecuali Anda mengisi **Server** di Pengaturan atau mengaktifkan notifikasi Telegram.

## Apa yang dilakukan ekstensi?

Saat Anda membuka TikTok Studio, ekstensi menampilkan kartu **MACENG** di atas area upload. Kartu itu:

1. Membaca video yang Anda pilih.
2. Memperbaiki struktur MP4 (memindahkan `moov` ke depan `mdat`) tanpa mengubah isi video.
3. Bila file tidak bisa diperbaiki langsung (contoh: MKV, AVI, FLV, WMV, MPEG, TS, MP4 terfragmentasi), meng-encode ulang menjadi MP4 H.264 di browser.
4. Menyerahkan file hasil ke input upload TikTok Studio.

Hasilnya tetap video Anda, hanya struktur container/metadatanya yang dirapikan.

## Pasang

Unduhan rilis: https://upload.maceng.my.id

**Chrome / Edge / Brave (PC)**

1. Ekstrak ZIP yang diunduh.
2. Buka `chrome://extensions` (atau `edge://extensions`, `brave://extensions`).
3. Aktifkan **Developer mode**.
4. Klik **Load unpacked**, lalu pilih folder `GENERAL/`.
5. Buka TikTok Studio: https://www.tiktok.com/tiktokstudio/upload?from=upload

**Android (Chrome, Kiwi, Lemur, Quetta, dll.)**

Gunakan folder `GENERAL/` melalui menu eksperimental "Load unpacked" di browser Anda.

**iOS (Orion Browser)**

Gunakan folder `iOS/` melalui fitur install ekstensi Orion.

Butuh browser dengan dukungan `world: "MAIN"` content script (Chrome 111 ke atas).

## Cara memakai

1. Buka TikTok Studio halaman upload.
2. Kartu MACENG muncul di atas area upload. Klik **Pilih Video**.
3. Pilih video Anda. Ekstensi memprosesnya (progres terlihat di kartu) lalu menyerahkannya ke TikTok Studio.
4. Lanjutkan seperti biasa di TikTok Studio.
5. Bila ingin mengubah pilihan, klik ikon gerigi di popup ekstensi untuk membuka **Pengaturan**.

## Pengaturan

| Pengaturan | Default | Fungsi |
|---|---|---|
| Uploader | ON | Menampilkan kartu dan memproses video di TikTok Studio. |
| Mode encode | FastStart (auto) | Lihat tabel mode di bawah. |
| Konversi HDR | Off (SDR) | Mengubah SDR menjadi 10-bit HDR: Rec.2100 HLG, HDR10+, Dolby Vision 8.4 (HLG) atau 8.1 (HDR10). Butuh encoder HEVC Main10 hardware; bila tidak ada, dipakai FFmpeg.wasm libx265 (lebih lambat). |
| Signature & mention caption | OFF | Menambahkan caption ` UploadMacengMethod @maceng.3gp` saat publish. Tidak ada pencarian akun dan tidak ada request jaringan. |
| Normalisasi payload publish | OFF | Merapikan field payload publish TikTok (draft/canvas/vedit, tipe post, saved sound, original audio). |
| Mode desktop (HP) | OFF | Menampilkan layout desktop TikTok Studio di browser HP. Perlu reload halaman. |
| Notifikasi Telegram | OFF | Mengirim pesan singkat ke Telegram setelah video siap diunggah. Hanya nama file, ukuran, resolusi, FPS, dan codec; video tidak pernah dikirim. |
| Server pemrosesan (opsional) | kosong | Kosong berarti semua diproses di browser. Isi URL dan token bila ingin memproses video di server (lokal atau VPS). Lihat [`server/README.md`](server/README.md). |
| Bahasa | mengikuti browser | EN / ID. |
| Cek pembaruan | - | Tombol **Check for updates** di Pengaturan membaca https://upload.maceng.my.id/version.json. Pembaruan tidak otomatis: unduh ZIP, ekstrak menimpa folder yang dimuat, lalu Reload di halaman ekstensi. |

### Mode encode

| Mode | Cara kerja | Cocok untuk |
|---|---|---|
| **FastStart (auto)** | Hanya memindahkan struktur MP4. Encode ulang hanya bila file ditolak (fragmented, multi-`mdat`, tabel sampel rusak). Paling cepat dan tidak mengubah bitstream video. | Sebagian besar MP4/MOV biasa. |
| **HQ Encode** | Selalu encode ulang dulu (sisi pendek maksimal 1080, FPS dan tag HDR sumber dipertahankan), lalu di-patch. | Video dengan resolusi/FPS besar yang ingin dirapikan tanpa mengubah FPS. |
| **TikTok-safe (1080p60)** | Selalu encode ulang ke batas TikTok: sisi pendek maksimal 1080, 60 fps CFR, H.264 High 4.2, GOP 2 detik, bitrate 12-15 Mbps, audio AAC 192 kbps. | Video yang FPS/resolusinya di luar batas TikTok (misalnya 120 fps) agar tidak diturunkan saat diproses TikTok. |
| **TikTok-safe 2K (1440p60)** | Profil yang sama dengan sisi pendek maksimal 1440, H.264 High 5.1, bitrate 20-26 Mbps. | Konten 2K yang ingin dikirim dalam resolusi lebih tinggi; delivery 2K tidak dijamin TikTok. |
| **TikTok-safe 4K (2160p60)** | Profil yang sama dengan sisi pendek maksimal 2160, H.264 High 5.2, bitrate 40-52 Mbps. | Konten 4K; delivery 4K tidak dijamin TikTok dan sedang/lambat di encode lokal. |

Catatan 2K/4K: TikTok Studio Web menerima upload 2K dan 4K, tetapi pemilihan rendition bergantung pada perangkat penonton. TikTok dapat tetap menyajikan 1080p atau 720p. Kartu upload menampilkan peringatan ini saat profil 2K/4K dipilih.

### Pengingat dan verifikasi hasil upload

- Kartu upload selalu menampilkan pengingat untuk menyalakan **More options → Allow high-quality uploads (Upload HD)** sebelum posting, karena TikTok default ke kualitas standar.
- Halaman **Pengaturan → Cek kualitas** meminta link video TikTok yang sudah diposting, lalu membaca ladder rendition yang disajikan TikTok (resolusi, fps, bitrate, ukuran) dan membandingkannya dengan file terakhir yang diserahkan dari kartu upload. Pengecekan membutuhkan video publik atau sesi login tiktok.com di browser ini; data hanya dibaca, tidak ada yang diunggah.

## Privasi dan data

- **Mode lokal (default):** tidak ada analitik, tidak ada video yang dikirim keluar. Content script hanya berjalan di `*.tiktok.com`.
- **Cek kualitas upload (opsional):** hanya meminta halaman video `tiktok.com` yang Anda tempel di Pengaturan dan menampilkan rendisinya. Tidak ada data yang dikirim ke pihak lain.
- **Server opsional:** hanya dipakai jika Anda mengisi URL server. Video lalu dikirim ke server tersebut (misalnya `https://api.upload.maceng.my.id` atau `http://127.0.0.1:8787`) dan hasilnya dikembalikan.
- **Telegram opsional:** hanya mengirim pesan teks (metadata file) ke `api.telegram.org` bila Anda mengaktifkannya dan mengisi token bot + chat ID.
- Token bot, chat ID, dan URL server disimpan di `chrome.storage.local` (hanya di profil browser ini).
- Halaman website https://upload.maceng.my.id juga punya panel **Pemrosesan video** yang memanggil server yang Anda tentukan (default `https://api.upload.maceng.my.id`; bisa diganti ke `http://127.0.0.1:8787`).

## Batasan penting

- Ekstensi menyerahkan video ke TikTok Studio; apa yang dilakukan TikTok setelah upload (encode ulang, perubahan resolusi/FPS/HDR) di luar kendali ekstensi. TikTok dapat menurunkan HDR menjadi SDR beberapa jam setelah upload; **HLG** adalah mode HDR yang paling kompatibel.
- Tidak ada metode yang membuat resolusi/FPS "permanen". TikTok selalu meng-encode ulang dan memilih rendition per penonton. Fps di atas 60 berada di luar batas resmi TikTok (23-60 fps) dan berisiko diturunkan ke gear terendah, seperti yang terjadi pada upload 1080p120.
- Cek kualitas membacanya dari halaman publik TikTok; video yang privat atau masih diproses bisa mengembalikan `status_deleted` bila sesi tiktok.com belum login.
- Mode TikTok-safe dan konversi HDR gagal tertutup: bila encode ulang gagal, video tidak dikirim dan muncul pesan galat. Mode HQ masih memakai FastStart patch untuk file asli bila encode ulang gagal, dan menampilkan peringatan di kartu.
- Konversi HDR di jalur lokal mendukung sumber MP4/MOV dan container lain (MKV/AVI/FLV/WMV/MPEG/TS). Pada container non-MP4, dimensi/FPS sumber belum dibaca sebelum encode, jadi pembatasan profil TikTok-safe memakai default 60 fps dan sisi pendek sesuai profil.
- Batas ukuran: patcher menerima sampai 4 GB secara format, tetapi encode ulang lokal di wasm dibatasi 512 MB dan bisa lambat untuk file besar. Untuk video ratusan MB, gunakan Server opsional.
- HDR hardware dan WebCodecs bergantung pada perangkat. Verifikasi E2E dilakukan pada Chromium dengan origin TikTok yang di-spoof, bukan sesi TikTok Studio asli yang login. Varian Orion/iOS belum diuji runtime penuh.

## Keamanan

- Content script hanya berjalan di `tiktok.com`.
- Signature caption, normalisasi payload, mode desktop, dan notifikasi Telegram default **MATI**.
- Server membatasi upload default 512 MB (`MACENG_MAX_UPLOAD_MB`). Untuk VPS gunakan HTTPS dan `MACENG_SERVER_TOKEN`.
- Ekstensi membundel patcher/encoder untuk mode lokal, jadi method dapat dianalisis dari paket ekstensi. Untuk menyembunyikan method, gunakan server (method berjalan di server) atau build yang di-harden (`node tools/harden.mjs`).
- Tidak berafiliasi dengan, tidak disponsori, dan tidak didukung oleh TikTok. Patuhi [Terms of Service](https://www.tiktok.com/legal/page/row/terms-of-service/en) dan Community Guidelines TikTok.

## Untuk pengembang

Struktur singkat:

```
src/        kode ekstensi (UI, content script, patcher, meta, HDR, reencode)
variants/   manifest dan README per varian (general, ios)
assets/     ikon ekstensi dan vendor/ffmpeg (FFmpeg.wasm)
server/     server pemrosesan Node (opsional; patch/encode/HDR/MKV)
site/       halaman unduhan + panel pemrosesan web
tools/      build.mjs dan suite test
GENERAL/    hasil build Chrome/Edge/Brave/Android (jangan edit manual)
iOS/        hasil build Orion iOS (jangan edit manual)
docs/       spesifikasi (page-hook.md, rencana HDR)
DESIGN.md   token dan arah desain
```

Perintah utama (butuh Node.js, tanpa dependency untuk build/test):

```bash
node tools/build.mjs            # regenerasi GENERAL/ dan iOS/
node tools/build.mjs --check    # cek sinkronisasi tanpa menulis
for t in patcher meta page-hook upload-card reencode webcodecs hdr telegram update server quality; do node tools/test-$t.mjs; done
```

Detail build, deploy situs, dan rilis ada di [`BUILD.md`](BUILD.md); detail server di [`server/README.md`](server/README.md); detail hook halaman TikTok di [`docs/page-hook.md`](docs/page-hook.md).

## Lisensi

Kode proyek ini dilisensikan di bawah **MIT License** ([`LICENSE`](LICENSE)). Subtree `assets/vendor/ffmpeg/` (ikut dikirim ke `GENERAL/vendor/ffmpeg/` dan `iOS/vendor/ffmpeg/`) berisi `@ffmpeg/core-mt` 0.12.10 dengan lisensi **GPL-2.0-or-later**; server memakai binary `ffmpeg-static`. Teks lisensi GPL ada di `assets/vendor/ffmpeg/COPYING.GPL-2.0`, ringkasan lengkap di [`NOTICE`](NOTICE).
