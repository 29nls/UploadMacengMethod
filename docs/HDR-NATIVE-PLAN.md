# Rencana HDR Cepat di Semua Perangkat (Native)

Disimpan sebagai rencana cadangan. Jalur ini tidak dipakai selama target tetap 100% browser. Tujuannya kecepatan encoding GPU/native di Android, iOS, Windows, macOS, dan Linux tanpa bergantung WebCodecs browser.

## Kenapa tidak bisa murni browser

- Browser tidak boleh menjalankan MediaCodec, VideoToolbox, NVENC/QSV/AMF, atau binary `dovi_tool`.
- WebCodecs hardware tidak tersedia seragam di semua perangkat/browser.
- Software x265 di WASM lambat dan core FFmpeg.wasm bawaan belum berhasil encode x265 10-bit (timeout pada uji 1 frame).

## Opsi jalur cepat

### A. APK Android

- Aplikasi Android native/Kotlin dengan MediaCodec HEVC Main10 hardware.
- RPU dibuat di native memakai `dovi_rpu_builder`/`dovi_tool` (Rust static lib) atau pipeline FFmpeg native.
- Audio AAC copy/remux; container `hvc1` + `dvvC`/`dvcC` + `colr` dan `amve` untuk Profile 8.4.
- Integrasi ke browser: tidak bisa dipanggil langsung; pakai berbagi file (share intent) atau aplikasi berdiri sendiri. Untuk browser Android, perlu jembatan intent khusus, tetap tidak universal di iOS/PC.

### B. Helper desktop

- Binary kecil (Rust/Go) yang membungkus FFmpeg native:
  - Windows: `hevc_nvenc` / `hevc_qsv` / `hevc_amf`;
  - macOS: `hevc_videotoolbox`;
  - Linux: `hevc_nvenc` / `hevc_qsv` / `hevc_vaapi` / `libx265`.
- RPU via `dovi_tool`/`hdr-analyze` atau `dovi_rpu_builder` yang di-link native.
- Komunikasi dengan ekstensi:
  - **Chrome Native Messaging** (paling aman, perlu manifest host terpasang), atau
  - **server localhost** `127.0.0.1` dengan token sesi, CORS dibatasi, tanpa request keluar.
- Kelebihan: tercepat, kualitas terbaik, dukungan perangkat keras penuh.
- Kekurangan: instalasi manual di tiap OS; tidak jalan di iOS/Android browser tanpa APK.

### C. Server lokal LAN/desktop

- Server lokal menjalankan FFmpeg + dovi_tool; browser mengunggah file ke localhost.
- Hanya untuk PC/laptop; tidak cocok untuk iOS/Android browser.
- Wajib: bind loopback, token acak, hapus file setelah selesai, tanpa telemetry.

### D. iOS native

- App/Share Extension dengan AVFoundation/VideoToolbox HEVC Main10.
- Dolby Vision Profile 8.4 butuh `amve` dan RPU; bisa memakai static lib Rust (`dovi_rpu_builder`) atau pipeline native.
- Integrasi browser terbatas Share Sheet; tidak bisa dipanggil langsung dari Safari/Orion kecuali lewat skema URL/share extension.

## Rencana implementasi bertahap

1. **Prototipe CLI native** di satu mesin (Linux/desktop): input SDR -> HLG/PQ 10-bit -> RPU -> MP4; validasi `dovi_tool` dan playback.
2. **Helper desktop**:
   - Linux/Windows/macOS build;
   - mode GPU dengan fallback libx265;
   - native messaging host untuk ekstensi;
   - progress/abort dan batas ukuran.
3. **APK Android**:
   - MediaCodec HEVC Main10 + Rust RPU builder;
   - share intent;
   - uji GPU Adreno/Mali/Exynos dan perangkat tanpa HEVC (fallback x265 native).
4. **iOS app** (bila dibutuhkan):
   - AVAssetWriter/VideoToolbox HEVC Main10;
   - RPU native;
   - Share Extension.
5. **Keamanan & distribusi**:
   - tanda tangan binary/APK, update terpisah dari ekstensi;
   - tidak ada unggahan cloud;
   - catatan lisensi Dolby/paten dan komponen GPL/LGPL.

## Kriteria selesai jalur native

- Encoding 1080p SDR->HDR 10-bit jauh lebih cepat dari fallback WASM.
- Output DV 8.1/8.4 lolos `dovi_tool` dan diputar sebagai HDR/DV di perangkat uji.
- Helper/APK dapat dipasang dan diperbarui tanpa merusak ekstensi.
