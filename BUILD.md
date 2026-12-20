# Build
Edit shared files in `src/`, variant-only files in `variants/<name>/`, binaries in `assets/`.
Run `node tools/build.mjs` to regenerate the shipped `GENERAL/` and `iOS/` folders (never edit those by hand).
Run `node tools/build.mjs --check` to verify without writing; it exits non-zero and lists differing files.
`{{VERSION}}` and `{{FOOTER_VERSION}}` are substituted per variant; the values live in `tools/build.mjs`.
Run the suites:
```
node tools/test-patcher.mjs
node tools/test-patcher.mjs --built
node tools/test-meta.mjs
node tools/test-page-hook.mjs
node tools/test-upload-card.mjs
node tools/test-reencode.mjs
node tools/test-telegram.mjs
node tools/test-webcodecs.mjs
node tools/test-hdr.mjs
```
Note: the upload-card suite's page observer sits on the input target, so it observes both the pick and the delivered pair; suppression below the target (window-capture `stopPropagation`) is proven by the `2-deliver` / `3-throws` / `3-two-inputs` cases, which the `claim()`-no-op mutant flips.

# Harden with BLA (optional release step)
Install `bla-agents` once (`npm install -g bla-agents@3.10.16`), then run `node tools/harden.mjs`.
The script rebuilds `GENERAL/` and `iOS/` and applies BLA `bankrupt` hardening to every shipped JS file.
HTML and `vendor/ffmpeg` are excluded; BLA injects an inline script into HTML that MV3 CSP rejects, and the vendored FFmpeg must stay untouched.
The seed and settings live in `bla.config.json`; `.bla-hardened/` is scratch output and is ignored.
Run `node tools/build.mjs` again to return to readable build output (and re-run `node tools/harden.mjs` after every rebuild).
BLA raises reverse-engineering cost; it is not encryption at rest.

# Deploy download site
`upload.maceng.my.id` serves a static download page plus the two extension ZIPs from a static-assets Worker (`wrangler.site.jsonc`).
Run `node tools/build-site.mjs` to build `dist-site/` from `site/`, `GENERAL/`, and `iOS/`, then `npx wrangler deploy -c wrangler.site.jsonc`.
`dist-site/` is generated and ignored by git. The site is a download page; the extension itself still runs locally after install.
