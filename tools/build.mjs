#!/usr/bin/env node
// Builds the two shipped extension folders (GENERAL/, iOS/) from src/, assets/ and variants/.
// Zero dependencies. Deterministic. `--check` verifies the tree without writing.
import {
  readFileSync, writeFileSync, mkdirSync, readdirSync, linkSync, copyFileSync,
  statSync, unlinkSync, existsSync, rmdirSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC = path.join(ROOT, 'src');
const ASSETS = path.join(ROOT, 'assets');
const VARIANTS = path.join(ROOT, 'variants');

// Single source of truth for every value that differs between the two packages.
const VARIANTS_CONFIG = {
  general: { out: 'GENERAL', tokens: { VERSION: '1.14.0', FOOTER_VERSION: 'v1.14.0' } },
  ios: { out: 'iOS', tokens: { VERSION: '1.14.0', FOOTER_VERSION: 'v1.14.0' } },
};

const TOKEN_RE = /\{\{([A-Za-z0-9_]+)\}\}/g;
const CHECK = process.argv.includes('--check');
// Server-side core is used by server/ and the Node suites, not shipped in the client.
const SERVER_ONLY_SRC = new Set([
  'patcher.js', 'meta.js', 'hdr.js', 'hdr-meta.js', 'webcodecs.js', 'reencode.js',
  'ffmpeg-host.html', 'ffmpeg-host.js', 'ffmpeg-worker.js',
]);

// Sorted recursive listing of regular files, as paths relative to `dir`.
function listFiles(dir, base = dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full));
  }
  return out;
}

function render(text, tokens, label) {
  return text.replace(TOKEN_RE, (match, name) => {
    if (!Object.hasOwn(tokens, name)) throw new Error(`Unknown token ${match} in ${label}`);
    return tokens[name];
  });
}

// relative path -> { text: Buffer } | { linkTo: absolute path }
function plan(name, cfg) {
  const files = new Map();
  for (const rel of listFiles(SRC)) {
    if (SERVER_ONLY_SRC.has(rel)) continue;
    const label = `src/${rel}`;
    files.set(rel, { text: Buffer.from(render(readFileSync(path.join(SRC, rel), 'utf8'), cfg.tokens, label), 'utf8') });
  }
  for (const rel of listFiles(ASSETS)) {
    if (rel === 'vendor' || rel.startsWith('vendor/')) continue;
    files.set(rel, { linkTo: path.join(ASSETS, rel) });
  }
  for (const rel of listFiles(path.join(VARIANTS, name))) {
    const label = `variants/${name}/${rel}`;
    files.set(rel, { text: Buffer.from(render(readFileSync(path.join(VARIANTS, name, rel), 'utf8'), cfg.tokens, label), 'utf8') });
  }
  return files;
}

function contentMatches(dest, entry) {
  if (!existsSync(dest) || !statSync(dest).isFile()) return false;
  return readFileSync(dest).equals(entry.text ?? readFileSync(entry.linkTo));
}

function isHardlink(dest, entry) {
  if (!existsSync(dest) || !statSync(dest).isFile()) return false;
  const a = statSync(dest);
  const b = statSync(entry.linkTo);
  return a.dev === b.dev && a.ino === b.ino;
}

function writePath(dest, entry) {
  if (existsSync(dest)) unlinkSync(dest); // never write through an existing hardlink
  mkdirSync(path.dirname(dest), { recursive: true });
  if (entry.text) {
    writeFileSync(dest, entry.text);
    return;
  }
  try {
    linkSync(entry.linkTo, dest);
  } catch {
    copyFileSync(entry.linkTo, dest); // cross-device or no hardlink support
  }
}

// Removes anything in an output folder that the plan does not produce.
function prune(dir, prefix, expected, onExtra) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(path.join(ROOT, prefix), full);
    if (entry.isDirectory()) {
      prune(full, prefix, expected, onExtra);
      if (readdirSync(full).length === 0) rmdirSync(full);
    } else if (!expected.has(rel)) {
      onExtra(`${prefix}/${rel}`);
      if (!CHECK) unlinkSync(full);
    }
  }
}

const problems = [];
const counts = [];
let written = 0;
let removed = 0;

for (const [name, cfg] of Object.entries(VARIANTS_CONFIG)) {
  const dest = path.join(ROOT, cfg.out);
  const files = plan(name, cfg);
  counts.push(`${cfg.out}: ${files.size}`);
  for (const [rel, entry] of files) {
    const full = path.join(dest, rel);
    if (!contentMatches(full, entry)) {
      if (CHECK) problems.push(`${existsSync(full) ? 'content differs' : 'missing'}: ${cfg.out}/${rel}`);
      else { writePath(full, entry); written++; }
    } else if (!CHECK && entry.linkTo && !isHardlink(full, entry)) {
      writePath(full, entry); // same bytes, not yet hardlinked to assets/
      written++;
    }
  }
  prune(dest, cfg.out, files, (file) => {
    if (CHECK) problems.push(`unexpected file: ${file}`);
    else removed++;
  });
  if (!CHECK) mkdirSync(dest, { recursive: true }); // outputs may have been wiped
}

if (CHECK) {
  if (problems.length === 0) {
    console.log(`check: ${counts.join(', ')} - up to date`);
    process.exit(0);
  }
  for (const problem of problems.sort()) console.error(problem);
  console.error(`check failed: ${problems.length} file(s) differ`);
  process.exit(1);
}

console.log(`build: ${counts.join(', ')}: ${written} written, ${removed} removed`);
