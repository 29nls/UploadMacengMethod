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
```
Note: the upload-card suite's page observer sits on the input target, so it observes both the pick and the delivered pair; suppression below the target (window-capture `stopPropagation`) is proven by the `2-deliver` / `3-throws` / `3-two-inputs` cases, which the `claim()`-no-op mutant flips.
