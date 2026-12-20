#!/usr/bin/env node
// Rebuild both variants, then harden every shipped JS file with BLA.
// HTML is excluded because BLA injects an inline script that MV3 CSP rejects.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = path.join(ROOT, 'bla.config.json');
const VARIANTS = ['GENERAL', 'iOS'];
const saved = readFileSync(CONFIG, 'utf8');
const config = JSON.parse(saved);
const bla = process.env.BLA_BIN || 'bla';

function run(cmd, args) {
  execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
}

try {
  execFileSync(process.execPath, [path.join(ROOT, 'tools/build.mjs')], { cwd: ROOT, stdio: 'inherit' });
  config.exclude = ['vendor', '*.html'];
  for (const variant of VARIANTS) {
    config.input = `./${variant}`;
    writeFileSync(CONFIG, `${JSON.stringify(config, null, 2)}\n`);
    run(bla, ['harden', '.']);
    const mirror = path.join(ROOT, '.bla-hardened', variant);
    if (!existsSync(mirror)) throw new Error(`BLA mirror missing: ${mirror}`);
    cpSync(mirror, path.join(ROOT, variant), { recursive: true, force: true });
    rmSync(path.join(ROOT, '.bla-hardened'), { recursive: true, force: true });
  }
} finally {
  writeFileSync(CONFIG, saved);
  rmSync(path.join(ROOT, '.bla-hardened'), { recursive: true, force: true });
}
