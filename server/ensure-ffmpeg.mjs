#!/usr/bin/env node
// Downloads the ffmpeg-static binary when npm install-scripts were blocked.
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let bin;
try {
  bin = require('ffmpeg-static');
} catch (err) {
  console.error('ffmpeg-static is not installed. Run `npm install` in server/ first.');
  process.exit(1);
}
if (!bin || !existsSync(bin)) {
  const resolve = require.resolve('ffmpeg-static');
  const pkgDir = path.dirname(resolve);
  const installScript = path.join(pkgDir, 'install.js');
  const r = spawnSync(process.execPath, [installScript], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status || 1);
}
if (!bin || !existsSync(bin)) {
  console.error('ffmpeg binary still missing after install.');
  process.exit(1);
}
console.log('ffmpeg:', bin);
