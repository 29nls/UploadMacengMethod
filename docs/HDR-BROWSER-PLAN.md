# Rencana HDR 100% Browser (Universal)

Tujuan: konversi SDR ke HDR 10-bit dan Dolby Vision Profile 8.1/8.4 berjalan di Android, iOS, PC, dan laptop tanpa aplikasi native, server, atau CDN. Semua pemrosesan di browser.

## Status implementasi saat ini (v1.14.0)

- `src/hdr.js`: konversi warna SDR BT.709 ke BT.2020 10-bit (HLG/PQ) lewat WebGL2, plus referensi CPU.
- `src/hdr-meta.js`: SEI HDR10+ ST 2094-40, box `colr`/`mdcv`/`clli`/`dvvC`/`amve`, injeksi NAL SEI/RPU, template RPU Profile 8.1/8.4 dari `dovi_tool` 2.3.4 (bucket low/mid/high).
- `src/webcodecs.js`: encode HEVC Main10 hardware lewat WebCodecs bila tersedia.
- `src/reencode.js` dan `src/upload-card.js`: mode HDR tidak fallback diam-diam ke SDR/FFmpeg.
- Batas saat ini: hanya berjalan pada perangkat yang menyediakan encoder HEVC Main10 hardware lewat WebCodecs.

## Temuan riset yang mengikat desain

- WebCodecs HEVC Main10 HDR tersedia di Chrome 158+ Windows 11 24H2 (D3D12, GPU Intel Gen11-Xe3/NVIDIA tertentu), Safari/Orion, dan Chrome Android bergantung encoder MediaCodec perangkat. Linux Chrome umumnya tidak memiliki encoder HEVC platform.
- `assets/vendor/ffmpeg` (@ffmpeg/core 0.12.10) berisi libx264, libx265, libzimg/zscale, tetapi uji Chromium headless:
  - `libx264` 1 frame 160px berhasil.
  - `libx265` 8-bit dan 10-bit (1 frame 160px, `-preset ultrafast`, termasuk `pools=1:frame-threads=1`) timeout lebih dari 25-30 detik.
  - Artinya core bawaan belum bisa dipakai sebagai fallback software HEVC 10-bit.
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

1. Jangan memakai x265 dari `@ffmpeg/core` saat ini sampai penyebab hang ditemukan atau diganti.
2. Opsi yang layak:
   - build custom `ffmpeg.wasm` dengan libx265 10-bit single-thread (butuh emscripten), atau
   - build `x265` langsung ke WASM dengan wrapper encode (tanpa FFmpeg), atau
   - cari paket ffmpeg.wasm lain yang x265 10-bit-nya terbukti berjalan.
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
