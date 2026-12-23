#!/usr/bin/env node
// Builds the static download site into dist-site/ from site/ and the shipped extension folders.
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, cpSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, 'dist-site');
const DOWNLOADS = path.join(OUT, 'downloads');

const versionOf = (manifest) => JSON.parse(readFileSync(path.join(ROOT, manifest, 'manifest.json'), 'utf8')).version;
const generalVersion = versionOf('GENERAL');
const iosVersion = versionOf('iOS');
if (generalVersion !== iosVersion) {
  throw new Error(`Manifest versions differ: GENERAL ${generalVersion}, iOS ${iosVersion}`);
}
const version = generalVersion;

const zips = {
  GENERAL: {
    source: 'GENERAL',
    folder: 'UploadMacengMethod-GENERAL',
    name: `UploadMacengMethod-${version}-general.zip`,
  },
  iOS: {
    source: 'iOS',
    folder: 'UploadMacengMethod-iOS',
    name: `UploadMacengMethod-${version}-ios.zip`,
  },
};

rmSync(OUT, { recursive: true, force: true });
mkdirSync(DOWNLOADS, { recursive: true });

for (const entry of Object.values(zips)) {
  const stage = path.join(OUT, entry.folder);
  cpSync(path.join(ROOT, entry.source), stage, { recursive: true });
  const res = spawnSync('zip', ['-qr', path.join(DOWNLOADS, entry.name), entry.folder], {
    cwd: OUT,
    stdio: 'inherit',
  });
  if (res.status !== 0) throw new Error(`zip failed for ${entry.name}`);
  rmSync(stage, { recursive: true, force: true });
}

const size = (zipName) => {
  const bytes = statSync(path.join(DOWNLOADS, zipName)).size;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

const html = readFileSync(path.join(ROOT, 'site', 'index.html'), 'utf8')
  .replaceAll('{{VERSION}}', version)
  .replaceAll('{{GENERAL_ZIP}}', zips.GENERAL.name)
  .replaceAll('{{IOS_ZIP}}', zips.iOS.name)
  .replaceAll('{{GENERAL_SIZE}}', size(zips.GENERAL.name))
  .replaceAll('{{IOS_SIZE}}', size(zips.iOS.name));
if (/\{\{[A-Z0-9_]+\}\}/.test(html)) throw new Error('Unresolved site token');

 writeFileSync(path.join(OUT, 'index.html'), html);

// Update feed read by the extension's update check (update.js / update-worker.js).
const sizeOf = (zipName) => statSync(path.join(DOWNLOADS, zipName)).size;
writeFileSync(
  path.join(OUT, 'version.json'),
  JSON.stringify(
    {
      version,
      general: { zip: `downloads/${zips.GENERAL.name}`, size: sizeOf(zips.GENERAL.name) },
      ios: { zip: `downloads/${zips.iOS.name}`, size: sizeOf(zips.iOS.name) },
    },
    null,
    2
  ) + '\n'
);
copyFileSync(path.join(ROOT, 'site', 'processor.js'), path.join(OUT, 'processor.js'));
for (const file of ['LICENSE', 'NOTICE', 'README.md']) {
  copyFileSync(path.join(ROOT, file), path.join(OUT, file));
}

console.log(`site: ${version} -> dist-site (${zips.GENERAL.name} ${size(zips.GENERAL.name)}, ${zips.iOS.name} ${size(zips.iOS.name)})`);
console.log(`update feed: version.json -> ${version}`);
