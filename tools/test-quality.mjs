#!/usr/bin/env node
// Unit suite for src/quality.js: parses the TikTok video page JSON island and
// normalizes the rendition ladder. Usage: node tools/test-quality.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = readFileSync(path.join(ROOT, 'src/quality.js'), 'utf8');

const results = [];
const check = (id, ok, detail) => results.push({ id, ok: !!ok, detail: detail || '' });

const sandbox = { console };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(SRC, sandbox);
const Q = sandbox.MacengQuality;

const item = {
  id: '7722398589632400646',
  author: { uniqueId: 'maceng.3gp' },
  video: {
    width: 1080, height: 1920, definition: '540p', videoQuality: 'lowest',
    codecType: 1, bitrate: 213000,
    bitrateInfo: [
      { GearName: 'lowest_540_0', QualityType: 10, Bitrate: 213000, BitrateFPS: 30, PlayAddr: { Width: 576, Height: 1024, DataSize: 1200000 } },
      { GearName: 'adapt_lower_720_1', QualityType: 22, Bitrate: 900000, BitrateFPS: 30, PlayAddr: { Width: 720, Height: 1280, DataSize: 5100000 } },
      { GearName: 'normal_1080_0', QualityType: 30, Bitrate: 2400000, BitrateFPS: 60, PlayAddr: { Width: 1080, Height: 1920, DataSize: 13500000 } },
    ],
  },
};
const island = (obj) => `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(obj)}</script>`;
const page = `<html><head><title>x</title>${island({ __DEFAULT_SCOPE__: { 'webapp.video-detail': { statusCode: 0, itemInfo: { itemStruct: item } } } })}</head></html>`;

const parsed = Q.parsePage(page);
check('parse-page', !!parsed && parsed.id === item.id && parsed.video.width === 1080, 'parsed=' + !!parsed);

const sum = Q.summarize(parsed);
check('summarize-fields',
  sum.id === '7722398589632400646' && sum.author === 'maceng.3gp'
  && sum.width === 1080 && sum.height === 1920 && sum.bitrate === 213000
  && sum.gears.length === 3, JSON.stringify({ id: sum.id, author: sum.author, gears: sum.gears.length }));

check('gears-sorted-highest-first',
  sum.gears[0].gear === 'normal_1080_0' && sum.gears[0].width === 1080 && sum.gears[1].width === 720
  && sum.gears[2].gear === 'lowest_540_0' && sum.gears[2].fps === 30 && sum.gears[2].bitrate === 213000
  && sum.gears[2].size === 1200000,
  JSON.stringify(sum.gears.map((g) => g.gear + ':' + g.width + 'x' + g.height + '@' + g.fps)));

const best = Q.bestGear(sum);
check('best-gear', !!best && best.gear === 'normal_1080_0' && best.width === 1080, JSON.stringify(best));

check('parse-page-missing-island', Q.parsePage('<html><body>no data</body></html>') === null, 'null expected');
check('parse-page-bad-json', Q.parsePage('<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">not-json</script>') === null, 'null expected');
check('parse-page-no-iteminfo',
  Q.parsePage(island({ __DEFAULT_SCOPE__: { 'webapp.video-detail': { statusCode: 10204, statusMsg: 'status_deleted' } } })) === null,
  'null expected');
check('summarize-null-safe',
  Q.summarize(null).width === 0 && Q.summarize(null).gears.length === 0 && Q.bestGear(Q.summarize(null)) === null,
  'null-safe');
check('summarize-no-gears',
  Q.summarize({ id: '1', video: { width: 1080, height: 1920 } }).gears.length === 0, 'empty gears');

const failed = results.filter((r) => !r.ok);
const w = Math.max(4, ...results.map((r) => r.id.length));
console.log('\nSTATUS  ' + 'CASE'.padEnd(w + 2) + 'DETAIL');
for (const r of results) console.log((r.ok ? 'PASS' : 'FAIL').padEnd(8) + r.id.padEnd(w + 2) + r.detail);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
process.exitCode = failed.length ? 1 : 0;
