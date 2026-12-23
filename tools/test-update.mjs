#!/usr/bin/env node
// Tests for src/update.js (version compare + feed check) with a fake fetch.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC = readFileSync(path.join(ROOT, 'src', 'update.js'), 'utf8');
const BUILT = (dir) => readFileSync(path.join(ROOT, dir, 'update.js'), 'utf8');

let pass = 0;
let fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass += 1; return; }
  fail += 1;
  console.error(`  FAIL ${name}${extra ? ': ' + extra : ''}`);
};

const makeSandbox = (fetchImpl, manifestVersion = '1.15.8', userAgent = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36', manifestName = 'UploadMacengMethod Local', source = SRC) => {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    URL,
    AbortController,
    navigator: { userAgent },
    chrome: {
      runtime: {
        getManifest: () => ({ name: manifestName, version: manifestVersion }),
      },
    },
    fetch: fetchImpl,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'update.js' });
  return sandbox;
};

const FEED = {
  version: '1.16.0',
  general: { zip: 'downloads/UploadMacengMethod-1.16.0-general.zip', size: 13000000 },
  ios: { zip: 'downloads/UploadMacengMethod-1.16.0-ios.zip', size: 13000000 },
};

// 1. compareVersions / isNewer
{
  const sb = makeSandbox(async () => new Response(JSON.stringify(FEED)));
  const api = sb.MacengUpdate;
  check('isNewer 1.16.0 > 1.15.8', api.isNewer('1.16.0', '1.15.8') === true);
  check('isNewer 1.15.8 > 1.15.8', api.isNewer('1.15.8', '1.15.8') === false);
  check('isNewer 1.15.10 > 1.15.9', api.isNewer('1.15.10', '1.15.9') === true);
  check('isNewer 1.15.1 > 1.15', api.isNewer('1.15.1', '1.15') === true);
  check('isNewer v1.16.0 handled', api.isNewer('v1.16.0', '1.15.8') === true);
  check('compareVersions equal', api.compareVersions('2.0.0', '2.0.0') === 0);
}

// 2. update available
{
  const sb = makeSandbox(async () => new Response(JSON.stringify(FEED)));
  const res = await sb.MacengUpdate.check();
  check('ok true', res.ok === true);
  check('current 1.15.8', res.current === '1.15.8');
  check('latest 1.16.0', res.latest === '1.16.0');
  check('updateAvailable', res.updateAvailable === true);
  check('downloadUrl points at general zip', res.downloadUrl === 'https://upload.maceng.my.id/downloads/UploadMacengMethod-1.16.0-general.zip', res.downloadUrl);
  check('size carried', res.size === 13000000);
}

// 3. up to date
{
  const sb = makeSandbox(async () => new Response(JSON.stringify({ version: '1.15.8', general: FEED.general })),
    '1.15.8');
  const res = await sb.MacengUpdate.check();
  check('up to date ok', res.ok === true);
  check('up to date no update', res.updateAvailable === false);
}

// 4. http error
{
  const sb = makeSandbox(async () => new Response('nope', { status: 503 }));
  const res = await sb.MacengUpdate.check();
  check('http error reported', res.ok === false && /503/.test(res.error), res.error);
  check('http error keeps current', res.current === '1.15.8');
}

// 5. invalid feed
{
  const sb = makeSandbox(async () => new Response(JSON.stringify({ nope: true })));
  const res = await sb.MacengUpdate.check();
  check('invalid feed rejected', res.ok === false && res.error === 'invalid feed');
}

// 6. network throw
{
  const sb = makeSandbox(async () => { throw new Error('boom'); });
  const res = await sb.MacengUpdate.check();
  check('network error reported', res.ok === false && res.error === 'boom');
}

// 7. feed fetch uses no-store + version.json
{
  let seen = null;
  const sb = makeSandbox(async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify(FEED));
  });
  await sb.MacengUpdate.check();
  check('feed url', seen.url === 'https://upload.maceng.my.id/version.json', seen.url);
  check('cache no-store', seen.init && seen.init.cache === 'no-store');
}

// 8. variant selection: Chrome UA contains "Safari" but must still pick general
{
  const sb = makeSandbox(async () => new Response(JSON.stringify(FEED)));
  const res = await sb.MacengUpdate.check();
  check('Chrome UA picks general zip', res.downloadUrl.endsWith('-general.zip'), res.downloadUrl);
}
// 9. iOS Orion UA picks ios zip
{
  const sb = makeSandbox(
    async () => new Response(JSON.stringify(FEED)),
    '1.15.8',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Orion/1.0 Mobile Safari/604.1',
    'UploadMacengMethod iOS'
  );
  const res = await sb.MacengUpdate.check();
  check('iOS UA picks ios zip', res.downloadUrl.endsWith('-ios.zip'), res.downloadUrl);
}

// 10. built package: VARIANT token decides the target, regardless of user agent
{
  const chromeUa = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36';
  const gen = makeSandbox(async () => new Response(JSON.stringify(FEED)), '1.15.8', chromeUa, 'UploadMacengMethod Local', BUILT('GENERAL'));
  const genRes = await gen.MacengUpdate.check();
  check('GENERAL build picks general zip', genRes.downloadUrl.endsWith('-general.zip'), genRes.downloadUrl);

  const ios = makeSandbox(async () => new Response(JSON.stringify(FEED)), '1.15.8', chromeUa, 'UploadMacengMethod Local', BUILT('iOS'));
  const iosRes = await ios.MacengUpdate.check();
  check('iOS build picks ios zip even with a desktop UA', iosRes.downloadUrl.endsWith('-ios.zip'), iosRes.downloadUrl);
}

console.log(`${pass} checks passed, ${fail} failed`);
if (fail) process.exit(1);
