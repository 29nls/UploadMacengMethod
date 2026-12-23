FFmpeg.wasm core (bundled locally, 100% offline; no CDN fetch at runtime)

Package : @ffmpeg/core-mt 0.12.10 (UMD build, multithread; needs SharedArrayBuffer,
          available in extension pages)
License : GPL-2.0-or-later (@ffmpeg/core-mt 0.12.10 package; the bundled FFmpeg
          build is configured with --enable-gpl --enable-libx264 --enable-libx265.
          See NOTICE in the repository root and https://ffmpeg.org/legal.html).
          Full license text: COPYING.GPL-2.0 alongside this file.
Files   :
  ffmpeg-core.js        129115 bytes  sha256 62f5f5f468a37861da12c4581c321bb5ca8ba2f7b776377e08dd2ab72de293f9
  ffmpeg-core.wasm     32718323 bytes  sha256 be2c97605366b78f3f13e21b52e81a55a79e1f29c133b03a68ec187b1a2ec41a
  ffmpeg-core.worker.js     2213 bytes  sha256 97322a227c5f3d5ccfd0d0825890a6deeba137106a09b633ca75cadf49ddd2cb
  COPYING.GPL-2.0       17984 bytes (GNU General Public License version 2)
Source  :
  https://cdn.jsdelivr.net/npm/@ffmpeg/core-mt@0.12.10/dist/umd/ffmpeg-core.js
  https://cdn.jsdelivr.net/npm/@ffmpeg/core-mt@0.12.10/dist/umd/ffmpeg-core.wasm
  https://cdn.jsdelivr.net/npm/@ffmpeg/core-mt@0.12.10/dist/umd/ffmpeg-core.worker.js

Loaded only by src/ffmpeg-worker.js via chrome.runtime.getURL() local URLs.