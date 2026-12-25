# Build
Edit shared files in `src/`, variant-only files in `variants/<name>/`, binaries in `assets/`.
Run `node tools/build.mjs` to regenerate the shipped `GENERAL/` and `iOS/` folders (never edit those by hand).
Run `node tools/build.mjs --check` to verify without writing; it exits non-zero and lists differing files.
`{{VERSION}}` and `{{FOOTER_VERSION}}` are substituted per variant; the values live in `tools/build.mjs`.
Run the suites:
```
node tools/test-patcher.mjs
node tools/test-meta.mjs
node tools/test-page-hook.mjs
node tools/test-upload-card.mjs
node tools/test-reencode.mjs
node tools/test-telegram.mjs
node tools/test-webcodecs.mjs
node tools/test-hdr.mjs
node tools/test-server.mjs
node tools/test-quality.mjs
```
`node tools/test-patcher.mjs --built` runs the same suite against `GENERAL/patcher.js` (the patcher ships in both variants for local processing). Server setup and VPS migration: [`server/README.md`](server/README.md). Note: the upload-card suite's page observer sits on the input target, so it observes both the pick and the delivered pair; suppression below the target (window-capture `stopPropagation`) is proven by the `2-deliver` / `3-throws` / `3-two-inputs` cases, which the `claim()`-no-op mutant flips.

# Harden with BLA (optional release step)
Install `bla-agents` once (`npm install -g bla-agents@3.10.16`), then run `node tools/harden.mjs`.
The script rebuilds `GENERAL/` and `iOS/` and applies BLA `bankrupt` hardening to every shipped JS file.
HTML is excluded; BLA injects an inline script into HTML that MV3 CSP rejects. The browser-side core modules and the ffmpeg vendor subtree are copied into `GENERAL/`/`iOS/` by `build.mjs` so processing works 100% locally in the browser; the server in `server/` stays optional.
The seed and settings live in `bla.config.json`; `.bla-hardened/` is scratch output and is ignored.
Run `node tools/build.mjs` again to return to readable build output (and re-run `node tools/harden.mjs` after every rebuild).
BLA raises reverse-engineering cost; it is not encryption at rest.

# Deploy download site
`upload.maceng.my.id` serves the static site, two extension ZIPs, and a browser panel (`site/processor.js`) that calls the processing server from the visitor's device (default `https://api.upload.maceng.my.id`; use `http://127.0.0.1:8787` for a server on the same machine). The Worker cannot reach a visitor's localhost, so the page calls the server directly with CORS.
Run `node tools/build-site.mjs` to build `dist-site/` from `site/`, `GENERAL/`, and `iOS/`, then `npx wrangler deploy -c wrangler.site.jsonc`.
`dist-site/` is generated and ignored by git. The installed extension processes video locally in the browser by default and ships the patcher, WebCodecs/HDR modules, and FFmpeg.wasm. A processing server is optional: fill its URL in Settings to send videos to a local server or VPS instead (see `server/README.md`). The website panel uses the HTTPS tunnel by default; switching it to `http://127.0.0.1:8787` requires Chromium because it makes a mixed-content/private-network request to localhost.
