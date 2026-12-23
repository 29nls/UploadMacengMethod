# Rencana HDR 100% Browser (Universal)

Tujuan: konversi SDR ke HDR 10-bit dan Dolby Vision Profile 8.1/8.4 berjalan di Android, iOS, PC, dan laptop tanpa aplikasi native, server, atau CDN. Semua pemrosesan di browser.

## Status implementasi saat ini (v1.15.4)

- `src/hdr.js`: konversi warna SDR BT.709 ke BT.2020 10-bit (HLG/PQ) lewat WebGL2, plus referensi CPU.
- `src/hdr-meta.js`: SEI HDR10+ ST 2094-40, box `colr`/`mdcv`/`clli`/`dvvC`/`amve`, injeksi NAL SEI/RPU, template RPU Profile 8.1/8.4 dari `dovi_tool` 2.3.4 (bucket low/mid/high).
- `src/webcodecs.js`: encode HEVC Main10 hardware lewat WebCodecs bila tersedia.
- `src/reencode.js` dan `src/upload-card.js`: jalur utama WebCodecs HEVC Main10 hardware; bila tidak tersedia, fallback ke `libx265` 10-bit di `@ffmpeg/core-mt` 0.12.10 (multithread) + `webcodecs.js` `remuxHdr()` untuk menyisipkan SEI/RPU dan box HDR. Timeout HDR 30 menit.
- `@ffmpeg/core-mt` 0.12.10 menjalankan x265 dengan `pools=2:frame-threads=2:bframes=0`; core single-thread 0.12.10 macet di x265. Perangkat tanpa HEVC hardware tetap mendapat HDR lokal (lebih lambat).

## Temuan riset yang mengikat desain

- WebCodecs HEVC Main10 HDR tersedia di Chrome 158+ Windows 11 24H2 (D3D12, GPU Intel Gen11-Xe3/NVIDIA tertentu), Safari/Orion, dan Chrome Android bergantung encoder MediaCodec perangkat. Linux Chrome umumnya tidak memiliki encoder HEVC platform.
- `assets/vendor/ffmpeg` kini memakai `@ffmpeg/core-mt` 0.12.10 (multithread + `ffmpeg-core.worker.js`) berisi libx264, libx265, libzimg/zscale. Uji Chromium headless: `libx264` cepat; `libx265` 10-bit berjalan bila `pools=2:frame-threads=2` (720p 24 frame ~3,6 s). Core single-thread 0.12.10 sebelumnya macet di x265.
- `dovi_rpu_builder` (repo `tinof/hdr-analyze`) berlisensi MIT, pure Rust, tanpa FFmpeg/CUDA, menghasilkan RPU Profile 8.1/8.4 satu NAL per access unit. Ini kandidat kuat untuk WASM.

## Rencana bertahap

### Tahap 1: RPU dinamis lewat WASM (tanpa ketergantungan perangkat)

1. Siapkan toolchain `wasm32-unknown-unknown` dan clone `hdr-analyze`.
2. Buat wrapper C ABI kecil untuk `dovi_rpu_builder`:
   - input: profil (8.1/8.4), parameter L6/L5, nilai L1 (`min_pq`, `avg_pq`, `max_pq`), `scene_refresh`;
   - output: byte NAL UNSPEC62 (`0x7C 0x01` + payload) dalam memori WASM.
3. Panggil wrapper dari `src/hdr-meta.js` per shot/frame. Ganti template statis di `DV_TEMPLATES` dengan RPU hasil WASM.
4. Hitung L1 per shot dari frame output:
   - ambil persentil luminansi PQ/HLG;
   - `min_pq`, `avg_pq`, `max_pq` dari statistik Y/UV;
   - kirim ke WASM bersamaan dengan `scene_refresh` saat keyframe/shot berubah.
5. Pertahankan injeksi NAL dan box yang sudah ada. Uji ulang `tools/test-hdr.mjs` dan validasi RPU dengan `dovi_tool` di mesin pengembang.

### Tahap 2: Fallback encode software universal

1. (Sudah dikerjakan di v1.15.4) memakai `@ffmpeg/core-mt` 0.12.10 dengan libx265 10-bit (`pools=2:frame-threads=2:bframes=0`) sebagai fallback software universal.
2. Opsi peningkatan berikutnya:
   - build custom `ffmpeg.wasm` dengan optimasi x265 single-thread (butuh emscripten), atau
   - build `x265` langsung ke WASM dengan wrapper encode (tanpa FFmpeg), atau
   - cari paket ffmpeg.wasm lain yang x265 10-bit-nya lebih cepat.
3. Filter warna wajib: `zscale` SDR ke HLG/PQ atau implementasi WebGL2 yang membaca balik frame; `format=yuv420p10le`.
4. Batasi beban fallback software:
   - default sisi pendek 720p atau 1080p dengan peringatan durasi;
   - progress per frame;
   - batas ukuran/durasi agar tab tidak OOM (WASM 32-bit).
5. Setelah HEVC 10-bit jadi, remux MP4 lewat `webcodecs.js`/muxer yang ada dan sisipkan SEI/RPU.

### Tahap 3: Matriks dukungan dan UX

1. Probe capabilities saat opsi HDR dipilih:
   - `VideoEncoder.isConfigSupported` untuk `hvc1.2.4.*` dengan `hardwareAcceleration: 'prefer-hardware'`;
   - ketersediaan WebGL2;
   - ketersediaan fallback software (bila sudah dibangun).
2. Tampilkan status di halaman Pengaturan: "Hardware HEVC tersedia", "Software fallback tersedia", atau "Tidak didukung".
3. Jangan mengirim file ke TikTok bila HDR diminta tetapi encoder tidak tersedia (sudah diterapkan untuk jalur hardware).

### Tahap 4: Validasi perangkat

- Android Chrome (perangkat HEVC Main10 dan tanpa HEVC).
- iOS Orion/Safari.
- Windows Chrome 158+ (Intel/NVIDIA) dan Chrome lama.
- macOS Safari/Chrome.
- Linux Chrome (kandidat utama fallback software).
- Validasi metadata: RPU dibaca `dovi_tool`, HDR10+ dibaca parser ST 2094-40, MP4 lolos verifier patcher.
- Legal: pastikan distribusi RPU/Dolby Vision mematuhi kebijakan Dolby dan lisensi komponen; ini bukan encoder Dolby bersertifikat.

## Kriteria selesai 100% browser universal

- RPU dinamis dihasilkan WASM tanpa template statis per bucket.
- Minimal satu jalur encode HEVC Main10 menghasilkan video valid di perangkat tanpa hardware HEVC.
- Semua test Node dan smoke Chromium lulus.
- Tidak ada request jaringan tambahan; semua aset lokal.
