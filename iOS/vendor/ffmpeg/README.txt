FFmpeg.wasm core (bundled locally, 100% offline — no CDN fetch at runtime)

Package : @ffmpeg/core 0.12.10 (UMD build, single-thread; no SharedArrayBuffer needed)
License : GPL-2.0-or-later (@ffmpeg/core 0.12.10 package; the bundled FFmpeg
          build is configured with --enable-gpl --enable-libx264. See NOTICE
          in the repository root and https://ffmpeg.org/legal.html)
Files   :
  ffmpeg-core.js   112059 bytes  sha256 b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21
  ffmpeg-core.wasm 32232419 bytes sha256 9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7
Source  :
  https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.js
  https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.wasm

Loaded only by src/ffmpeg-worker.js via chrome.runtime.getURL() local URLs.
