# `src/page-hook.js`: behavioural specification

Review of the MAIN-world page hook shipped by the UploadMacengMethod MV3 extension.

| | |
|---|---|
| Runs in | `MAIN` world, `document_start`, `all_frames: true`, match `https://*.tiktok.com/*` (per `variants/*/manifest.json`) |
| Ships as | `src/page-hook.js` → copied verbatim into `GENERAL/` and `iOS/` by `tools/build.mjs`; regenerate both with that command after editing this file |
| Original shipped build (fixture) | `tools/fixtures/page-hook.obfuscated.js`: 15,127 bytes (15,123 UTF-16 units, two `✦`), one line, obfuscated, `sha256:509f3514…`; never shipped |
| Readable source (shipped) | `src/page-hook.js`: 20403 bytes, 559 lines, `sha256:fd459167…` |
| Options bridge (isolated world) | `src/sign-setting.js`: 1334 bytes, 37 lines, `sha256:47908ab8…`; reads `chrome.storage.local.macengSign` (default `false`) and publishes it via `document.documentElement.dataset.macengSign` and `window.postMessage({ source: 'MACENG_SIGN_SETTING', enabled }, '*')` |
| Normalize bridge (isolated world) | `src/normalize-setting.js`: 1379 bytes, 38 lines, `sha256:ec8e96aa…`; reads `chrome.storage.local.macengNormalize` (default `false`) and publishes it via `document.documentElement.dataset.macengNormalize` and `window.postMessage({ source: 'MACENG_NORMALIZE_SETTING', enabled }, '*')` |
| Equivalence oracle | `tools/test-page-hook.mjs`: 11 equivalence cases + 1 `shipped-handle` check + 8 shipped-only mitigation cases (`default OFF`, `enable -> disable -> enable`, `malformed config ignored`, `dataset macengSign=1`, `normalize OFF`, `normalize ON -> OFF`, `dataset macengNormalize=1`, `sign + normalize`). Default run hard-pins `tools/fixtures/page-hook.obfuscated.js` (sha256 prefix `509f3514`, 15,127 bytes) as the **original** side and compares it against the shipped `src/page-hook.js`. The frozen fixture still performs the removed account lookup; lookup fetch calls are stripped and fetch sequence numbers renumbered before comparing, and fixture search plans return no match so both sides keep `user_id: '0'`. postMessage `source` is canonicalised; shipped signature prefix/regex and handle are mapped back to the fixture values; the shipped hook is enabled before each equivalence case with a `MACENG_SIGN_SETTING` message |

> **Branding delta (v1.5.0).** The frozen fixture encodes the pre-rebrand identifiers
> `HIDZZ_PAGE_HOOK` and `__hidzzUrl` (visible in the decoded table in §1). The shipped
> `src/page-hook.js` keeps identical logic but uses `MACENG_PAGE_HOOK` and
> `__macengUrl`; all code excerpts and identifiers below describe the shipped source.
>
> **Account handle (v1.5.1).** The frozen fixture still contains the old handle
> `hidzz.kyy`; the shipped source uses `maceng.3gp`. The oracle maps the shipped
> handle back to `hidzz.kyy` for the transcript equivalence comparison, asserts both
> files contain their expected handle, and separately verifies the real shipped handle
> (signature, mention offsets, static `user_id: '0'`) in a `shipped-handle` row.
>
> **No account lookup (v1.9.0).** The shipped source no longer calls the account
> search endpoints (`/api/upload/search/user/`, `/api/search/user/full/`). Mentions
> use the static handle `maceng.3gp` with `user_id: '0'` and no `sec_uid`. The frozen
> fixture still performs the old lookup; the oracle strips lookup fetch records from
> both transcripts before comparing and asserts zero lookup requests on the shipped
> side. §4 is kept below as historical description of the fixture/removed behaviour.
>
> **Caption signature (v1.5.2).** The frozen fixture encodes the old signature prefix
> `'✦ Upload Method '` and regex; the shipped source uses
> `'✦ UploadMacengMethod '` (and in v1.5.3 a regex matching both prefixes). The
> oracle maps the shipped prefix and regex back to the fixture values (just like
> the handle), asserts both sides carry the expected signature, and separately
> verifies the real shipped `✦ UploadMacengMethod @maceng.3gp` signature in the
> `shipped-handle` row.
>
> **Legacy signature cleanup (v1.5.3).** `signaturePattern` now makes `Maceng`
> optional (`Upload\s*(?:Maceng\s*)?Method`), so both the legacy
> `✦ Upload Method @...` and the new `✦ UploadMacengMethod @...` signatures are
> stripped before the single new signature is appended; republishing an old caption
> never produces two signatures. The oracle maps this regex back to the fixture's
> `Upload\s*Method` and the real-shipped checks cover legacy- and new-seeded captions.
>
> **Opt-in gating (v1.8.0).** Caption signing is disabled by default (the account
> lookup was removed in v1.9.0). The isolated-world script `src/sign-setting.js` reads
> `chrome.storage.local.macengSign` (default `false`) and publishes it through
> `document.documentElement.dataset.macengSign` (`'1'`/`'0'`) and a
> `window.postMessage` message `{ source: 'MACENG_SIGN_SETTING', enabled: boolean }`
> (`event.source === window`). `src/page-hook.js` reads the dataset at startup and
> listens for the message; while the setting is off it installs nothing, makes no
> network request and emits nothing. The oracle enables the shipped side before
> running each equivalence case so the enabled transcripts still match the
> always-on fixture; the shipped-only cases prove the default-off and toggle
> behaviour.

> **Payload normalization (v1.12.0, opt-in).** `src/page-hook.js` can also normalize
> TikTok publish payloads when `chrome.storage.local.macengNormalize` is enabled
> (default `false`): it removes `draft`, `canvas_config`, and `vedit_segment_info`,
> forces `post_type: 3` and `enter_post_page_from: 1`, derives
> `music_info.music_id_string` from `music_info.id`, keeps saved sounds as tag-only
> metadata (`tiktok_snap_shot_lite_params` removed, `application: 1`), and sets
> `has_original_audio: 1` when no external music is present. It is independent of
> caption signing (`macengSign`); either feature alone installs the hooks. When both
> are off the payload is untouched. The shipped-only cases 17-20 cover off, on/off
> toggle, the dataset fallback, and combined sign+normalize behaviour.

The original shipped build was a string-array obfuscation: a 98-entry string table, an index
decoder (`a0_0x3656`) called through 25 aliases, a rotation IIFE that reorders the
table until a checksum expression equals `0x1f5cf`, and one operator-wrapper object
(`_0x414e84`) whose 22 members wrap `+`, `!==`, `===`, function application and the
constants `'title'`, `'string'`, `'undefined'`, `'function'`, `'HIDZZ_PAGE_HOOK'`,
`'HOOK_READY'`. There is **no control-flow flattening** in this build: no dispatcher,
no `switch` state machine, no opaque predicates beyond the rotation checksum. The
obfuscation is cosmetic but was sufficient to prevent review; it hid nothing that
changes the conclusions below.

The readable source that ships, `src/page-hook.js`, is that unpacking (string table
inlined, alias chains collapsed, wrapper calls rewritten to the operators they
implement) plus names. Every statement, branch order, argument order and object-literal
key order is preserved. The oracle in `tools/test-page-hook.mjs` compares it against the
preserved obfuscated fixture, so the claim is proven against the frozen bytes rather
than asserted.

## Rollback

`src/page-hook.js` was replaced by the readable equivalent during this review. This is
not a git checkout and `/tmp` is ephemeral, so the original is preserved in the repo as
a test fixture:

| file | bytes | sha256 |
|---|---|---|
| `tools/fixtures/page-hook.obfuscated.js` (original, preserved fixture) | 15,127 | `509f351420b0bde4a613eb3a5c0ca9dc36f030f84e549379dee407787536f77c` |
| `src/page-hook.js` (readable source, currently shipped) | 14,539 | `7df496d9f3b63ed3aec36761fc5c77d5f40a17ee166cd0e49f31875b8b8d1063` |

Restore the original:

```bash
cp tools/fixtures/page-hook.obfuscated.js src/page-hook.js
cmp tools/fixtures/page-hook.obfuscated.js src/page-hook.js   # must be silent
node tools/test-page-hook.mjs                                 # compares the file with itself
```

Note: the rollback fixture is the pre-gating always-on build, so the shipped-only
mitigation cases fail after this rollback by design until the readable source is
restored (or those cases are updated).

`tools/fixtures/` is **NOT shipped**. `tools/build.mjs` copies only `src/`, `assets/`
and `variants/` into `GENERAL/` and `iOS/`; `tools/` is none of them, so neither the
fixture nor the harness can land in either extension folder. The fixture exists solely
as the oracle's pinned `original` side and as the rollback source. The oracle's default
run reads `tools/fixtures/page-hook.obfuscated.js` as the original side and whatever is
in `src/page-hook.js` as the shipped side, so it runs the same way before and after a
rollback: before, it proves the readable source is equivalent to the frozen original;
after, it compares the restored file with itself.

Until the build owner runs `node tools/build.mjs`, the generated `GENERAL/page-hook.js`
and `iOS/page-hook.js` may not match `src/page-hook.js`.

---

## 1. Decoded string table

98 distinct decoder indices, one value each; every index the payload references is listed below. The index space is `0xce…0x12f`
(contiguous). Every decoded value is either a program string (87) or a numeric salt
used only by the rotation checksum (11). The salts are `digits + letters` and are
never read by the payload: `117IJTBNp`, `9220BeoKqT`, `323226mGrpOT`, `99856oeVSmE`,
`539502kpinxK`, `5ntuKcb`, `149195XMzWzZ`, `16Jibzwj`, `69963RRZktb`, `4081TjsVSB`,
`1264564tAGcsC`. `parseInt(salt)` is the numeric part; the letter suffix is not used.

Full decoded value for every index referenced by the decoder (values in their
decoded, post-rotation form; `JSON.stringify` quoting):

<!-- The block below is generated from the runtime decoder, not transcribed by hand. -->

```text
0xce   "/api/upload/search/user/?aid=1988&keyword="  program
0xcf   "apply"                                       program
0xd0   "&lt;"                                        program
0xd1   "117IJTBNp"                                   salt
0xd2   "asRSu"                                       program
0xd3   "fetch"                                       program
0xd4   "QcKeO"                                       program
0xd5   "includes"                                    program
0xd6   "item_common_info"                            program
0xd7   "type"                                        program
0xd8   "string"                                      program
0xd9   "/music/"                                     program
0xda   "xBTkR"                                       program
0xdb   "send"                                        program
0xdc   "&quot;"                                      program
0xdd   "uNzIK"                                       program
0xde   "parse"                                       program
0xdf   "GET"                                         program
0xe0   "9220BeoKqT"                                  salt
0xe1   "323226mGrpOT"                                salt
0xe2   "slice"                                       program
0xe3   "json"                                        program
0xe4   "filter"                                      program
0xe5   "user_id"                                     program
0xe6   "99856oeVSmE"                                 salt
0xe7   "xwCiU"                                       program
0xe8   "some"                                        program
0xe9   "JcPpo"                                       program
0xea   "length"                                      program
0xeb   "secUid"                                      program
0xec   "end"                                         program
0xed   "text"                                        program
0xee   "prototype"                                   program
0xef   "__hidzzUrl"                                  program
0xf0   "body"                                        program
0xf1   "539502kpinxK"                                salt
0xf2   "ndfnh"                                       program
0xf3   "HEAD"                                        program
0xf4   "post_items"                                  program
0xf5   "tiktok/web/project/post/v1/"                 program
0xf6   "object"                                      program
0xf7   "music_id"                                    program
0xf8   "start"                                       program
0xf9   "EJnbO"                                       program
0xfa   "map"                                         program
0xfb   "trimEnd"                                     program
0xfc   "5ntuKcb"                                     salt
0xfd   "PRzhN"                                       program
0xfe   "ZFQmP"                                       program
0xff   "Ikyaq"                                       program
0x100  "call"                                        program
0x101  "all"                                         program
0x102  "post_type"                                   program
0x103  "sec_user_id"                                 program
0x104  "include"                                     program
0x105  "149195XMzWzZ"                                salt
0x106  "handle"                                      program
0x107  "16Jibzwj"                                    salt
0x108  "isArray"                                     program
0x109  "text_extra"                                  program
0x10a  "&amp;"                                       program
0x10b  "lastIndexOf"                                 program
0x10c  "toLowerCase"                                 program
0x10d  "publish_info"                                program
0x10e  "replace"                                     program
0x10f  "description"                                 program
0x110  "unique_id"                                   program
0x111  "item_list"                                   program
0x112  "69963RRZktb"                                 salt
0x113  "HIDZZ_PAGE_HOOK"                             program
0x114  "toUpperCase"                                 program
0x115  "user_list_info"                              program
0x116  "vedit_segment_info"                          program
0x117  "open"                                        program
0x118  "yhRas"                                       program
0x119  "post_common_info"                            program
0x11a  "forEach"                                     program
0x11b  "push"                                        program
0x11c  "item_info"                                   program
0x11d  "MfMFO"                                       program
0x11e  "uid"                                         program
0x11f  "psMeP"                                       program
0x120  "4081TjsVSB"                                  salt
0x121  "has"                                         program
0x122  "markup_text"                                 program
0x123  "userId"                                      program
0x124  "single_post_req_list"                        program
0x125  "hashtag_name"                                program
0x126  "TeIgD"                                       program
0x127  "isFinite"                                    program
0x128  "tag_id"                                      program
0x129  "enter_post_page_from"                        program
0x12a  "stringify"                                   program
0x12b  "/api/search/user/full/?aid=1988&keyword="    program
0x12c  "/sound/"                                     program
0x12d  "1264564tAGcsC"                               salt
0x12e  "&gt;"                                        program
0x12f  "postMessage"                                 program
```

Notable decoded values a reviewer will look for: the two user-search endpoints
(`0xce`, `0x12b`), the signature prefix is **not** in the table as a single string;
only the account handle `maceng.3gp` is (it is a literal in the payload, not a table
entry), and `'✦ UploadMacengMethod '` is also a literal, not a table entry. The table
carries property/method names, both endpoints, `HIDZZ_PAGE_HOOK`, `__hidzzUrl`, and
the salts. No URLs other than the two search endpoints exist anywhere in the file.

---

## 2. Entry contract and guards

`src/page-hook.js:29-30`

```js
if (window['__MACENG_PAGE_HOOK__']) return;
window['__MACENG_PAGE_HOOK__'] = true;
```

Single-install marker. It is a plain enumerable property on the page's `window`, so
page scripts can observe it, and a page script that sets it first suppresses the hook
entirely (silent, no report to the extension). This is the only global the hook
creates.

### Opt-in gate (v1.8.0)

`src/page-hook.js:502-537` plus `:538-558`

- The hook is **off by default**. While off: `window.fetch` and
  `XMLHttpRequest.prototype.open`/`.send` are the originals (untouched functions), no
  account lookup runs, no publish payload is touched, and no `MACENG_PAGE_HOOK` message
  (neither `HOOK_READY` nor `PUBLISH_PROCESSED`) is emitted. The file still sets the
  `__MACENG_PAGE_HOOK__` guard, registers a `window` `message` listener and reads two
  DOM attributes (`dataset.macengSign` and `dataset.macengNormalize`).
- Setting sources (bridges `src/sign-setting.js` and `src/normalize-setting.js`, isolated world):
  - `document.documentElement.dataset.macengSign` is `'1'` when enabled, `'0'` (or
    absent) when disabled; read once at startup (`:522-528`);
  - `document.documentElement.dataset.macengNormalize` is read the same way
    (`:530-536`);
  - `window.postMessage({ source: 'MACENG_SIGN_SETTING', enabled: boolean }, '*')`
    and `{ source: 'MACENG_NORMALIZE_SETTING', enabled: boolean }` are listened for
    with `event.source === window`; malformed messages (wrong `source`, non-boolean
    `enabled`, non-object data) are ignored and leave the current state unchanged
    (`:538-555`).
- Enabling (`activate`): installs the fetch wrapper (`installFetchHook`) and the XHR
  wrappers (`installXhrHook`), and posts `HOOK_READY`. Idempotent while already
  enabled. **No account lookup or search request is made** (removed in v1.9.0).
- Disabling (`deactivate`): restores the captured original `window.fetch` and
  `XMLHttpRequest.prototype.open`/`.send`; an in-flight fetch wrapper skips
  processing when it observes that both `signEnabled` and `normalizeEnabled` are
  false. Re-enabling reinstalls cleanly
  (no double wrapping).
- `src/sign-setting.js` reads `chrome.storage.local.get({ macengSign: false })` and
  re-publishes on `chrome.storage.onChanged` for area `local` key `macengSign`;
  `src/normalize-setting.js` does the same for `macengNormalize`, so toggling in the
  options UI applies live to open TikTok tabs.
- The page can spoof the `MACENG_SIGN_SETTING` / `MACENG_NORMALIZE_SETTING` messages
  (or the dataset attributes); the only effect is toggling these opt-in settings for
  the user's own session.

---

## 3. The hardcoded account

`src/page-hook.js:34`

```js
const accounts = [{ handle: 'maceng.3gp', uid: '0' }];
```

One account, hardcoded: the TikTok handle `maceng.3gp`. `uid` is always `'0'`
(there is no lookup) and no `sec_uid` is emitted. Every rewritten caption carries
`@maceng.3gp`; every rewritten `text_extra` gets an entry whose `user_id` is `'0'`
and whose `hashtag_name` is `maceng.3gp`.

There is no configuration surface for the account itself: no storage access in this
file (the opt-in gate is delivered by `src/sign-setting.js`), no option for the
handle, no remote fetch of the handle. Changing the account requires a code change.

---

## 4. Account resolution (REMOVED in v1.9.0; description is historical/fixture-only)

**The shipped source no longer contains this code and never issues these requests.**
The shipped source asserts no search URLs / `resolveAccounts` at test startup. What
follows describes the pre-v1.9.0 behaviour that remains in the frozen fixture only.

Runs **only when the hook is activated** (never while the setting is off), before
any publish request is processed:

1. For each account, build two URLs, in order:
   - `/api/upload/search/user/?aid=1988&keyword=` + `encodeURIComponent('maceng.3gp')`
   - `/api/search/user/full/?aid=1988&keyword=` + `encodeURIComponent('maceng.3gp')`
2. Call `fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } })`.
   `credentials: 'include'` means the request carries the logged-in user's TikTok
   cookies; the result is the authenticated user-search result for the hardcoded
   handle. Relative URLs resolve against the current page origin (tiktok.com).
3. If `!response.ok`, fall through to the **next** URL. So the first ok response wins;
   the fallback is only requested when the primary returns a non-2xx.
4. From the ok response body, the user list is read as
   `body.user_list ?? body.data.user_list ?? body.user_list_info ?? []`. Each entry is
   unwrapped as `entry.user_info ?? entry.user ?? entry`.
5. The match is the first entry whose `unique_id` (or `uniqueId`) lower-cases equal to
   `maceng.3gp`.
6. From the match: uid = `uid ?? user_id ?? id`; secUid =
   `sec_uid ?? secUid ?? sec_user_id ?? ''`. Non-empty values are stored **as strings**
   on the in-memory account object. Nothing is persisted.
7. All exceptions are swallowed. `accountsResolved` is set `true` after the loop, and
   the floating call's `.catch` sets it `true` on failure too. Failure is silent; the
   hook then uses `user_id: '0'` and omits `sec_uid` from injected mentions.

The same `resolveAccounts()` is awaited from the fetch wrapper the first time a
publish request is seen (`src/page-hook.js:320-323`), so if the activation-time lookup
has not settled yet, a second set of the same search requests can be issued. Both
paths are covered by the oracle (cases 1, 4, 8, 9, 10, 11). With the default-off
setting no search request is issued at all (shipped-only `default OFF` case).

**v1.9.0: all of the above lookup code was deleted from `src/page-hook.js`. The
shipped hook makes no network call of its own; the oracle strips the fixture's lookup
fetch records before comparison.**

---

## 5. Caption grammar

`src/page-hook.js:35-41, 64-72`

- `SIGNATURE_PREFIX = '✦ UploadMacengMethod '` (21 UTF-16 code units, trailing space).
- `signatureText() = '✦ UploadMacengMethod ' + accounts.map(a => '@' + handle).join(' ')`,
  i.e. `'✦ UploadMacengMethod @maceng.3gp'`.
- `signaturePattern = /\s*✦\s*Upload\s*(?:Maceng\s*)?Method\s*(?:(?:<m[^>]*>)?\s*@[A-Za-z0-9._]+\s*(?:<\/m>)?\s*)*/gi`
  matches either prefix (`✦ Upload Method` legacy or `✦ UploadMacengMethod` new,
  with optional whitespace and optional `Maceng`), then zero or more `<m>`-wrapped or
  bare `@handle` mentions. `g` + `i`.
- `stripTags(v)` removes every `<h…>` / `<m…>` element pair (`/<\/?[hm][^>]*>/g`) then
  nothing else; `escapeHtml` encodes `&`, `<`, `>`; `escapeAttr` additionally `"`.
- `normalizeCaption(text, keepMarkup)`:
  - `keepMarkup ? String(text || '') : stripTags(text)`;
  - `&amp;` → `&` (only this entity is decoded; `&lt;`/`&gt;`/`&quot;` are not);
  - delete every match of `signaturePattern`;
  - collapse three or more newlines to two;
  - `trimEnd()`.
- `buildPlainText(text) = normalizeCaption(text,false)` then append `'\n\n' + signature`
  if the normalized body is non-empty, else just the signature.

Consequences a reviewer must be aware of: existing MACENG signatures (both legacy
`✦ Upload Method @...` and new `✦ UploadMacengMethod @...`) are stripped before the
new one is appended (so re-publishing does not duplicate), but any other text
matching either prefix + `@handle` pattern is also deleted, and `&amp;` is decoded
while the other entities are not.

---

## 6. Payload classification

`src/page-hook.js:157-176`

```js
function isPublishUrl(url) {
  if (typeof url !== 'string') return false;
  if (url.includes('tiktok/web/project/post/v1/')) return true;
  if (url.includes('/music/') || url.includes('/sound/') || url.includes('music_id')) return false;
  return /(?:\/project\/post|\/publish\/|\/aweme\/v1\/create|\/item\/create)/i.test(url);
}
```

- The first test is a substring, not an origin check: any URL containing
  `tiktok/web/project/post/v1/` is treated as a publish endpoint, including a URL on
  another origin, a path segment, or a query value.
- The exclusion list wins for anything else containing `/music/`, `/sound/` or the
  bare substring `music_id`. The last one is odd: a publish URL carrying a `music_id`
  query parameter is excluded unless it also matches the first test. This is shipped
  behaviour, not a review artefact.
- The final regex is case-insensitive and unanchored, so `/any/publish/x` matches.

`looksLikePublishPayload(body)` (`:164-176`) accepts any object (not null) that has a
truthy or array-valued one of: `single_post_req_list` (array), `post_items` (array),
`item_list` (array), `post_common_info`, `item_common_info`, `publish_info`,
`item_info`. Scalar truthy values are accepted for the non-array keys. Arrays and
`null` bodies are rejected.

`processedBodies` is a `WeakSet` on the **parsed object**: if the same object were
processed twice it is skipped, but each request parses a fresh object, so a
re-send is re-processed (and is idempotent in effect because the signature is
stripped before re-adding).

---

## 7. Payload mutation rules (exact)

`src/page-hook.js:324-355`

### Branch A: `single_post_req_list` is an array

For each `item` in the array, in order:

1. `info = item.single_post_feature_info`; if missing or not an object, skip the item.
2. `rawText = info.text || info.markup_text || ''` (first truthy wins).
3. `plain = normalizeCaption(rawText, false)`.
4. `signed = buildPlainText(plain)` (section 5).
5. `entries = rebuildTextExtra(info.text_extra || item.text_extra, sliceSource, signed)`
   where `sliceSource = String(info.text || normalizeCaption(info.markup_text || '', false))`.
   `rebuildTextExtra` (`:144-168`):
   - `kept = (Array.isArray(entries) ? entries : []).filter(e => !isOwnMention(e, sliceSource))`
     - stale self-mentions are dropped by identity, not by position
     (`isOwnMention`: `type === 0` and either `hashtag_name` equals `maceng.3gp` or
     `sliceSource.slice(start,end)` equals `@maceng.3gp`). All other entries,
     including other users' mentions and hashtags, are preserved verbatim.
   - `at = signed.lastIndexOf(signatureText())`; if `-1`, return `kept` unchanged
     (this cannot happen for the caption built in step 4, but it is the code path).
   - `offset = at + SIGNATURE_PREFIX.length`.
   - For each account, in array order: find `@handle` in `signed` at index
     `>= offset`; if absent, skip. Otherwise append
     `{ start, end: start + alias.length, user_id: '0', type: 0,
        hashtag_name: handle.replace(/^@/,''), tag_id: nextTagId(kept) }`
     (no `sec_uid`). Then `offset = start + alias.length`.
     `nextTagId(kept)` (`:131-140`) returns the smallest non-negative integer, as a
     string, not already used by a `tag_id` in `kept` (numeric-string comparison;
     `null`/`undefined` tags are ignored).
   - The mention's `start`/`end` address the **rewritten caption** (`signed`), not the
     incoming text, and land on the `@` of the alias in the injected signature.
6. `markup = buildMarkupText(info.markup_text || escapeHtml(plain), entries, signed)`
   (`:171-194`):
   - `normalized = normalizeCaption(caption, true)` (tags kept, signature stripped,
     `&amp;` decoded, trailing whitespace trimmed);
   - for each account: `position = signed.lastIndexOf(alias)`; find the entry in
     `entries` with `type === 0`, `user_id` equal to `String(uid || '0')`, `start === position`,
     `end === position + alias.length`; take its `tag_id` (or `'0'` when absent/null);
   - emit `<m id="TAG">@handle</m>` with `TAG` = `escapeAttr(tag_id)` and the alias
     escaped as HTML;
   - `markup = normalized ? normalized + '\n\n' + escapeHtml(SIGNATURE_PREFIX) + mentions.join(' ') : signatureMarkup`;
     i.e. `✦ UploadMacengMethod <m id="N">@maceng.3gp</m>`.
7. Assignments, in this order:
   - `info.text = signed` (always),
   - `info.markup_text = markup` (always),
   - `info.text_extra = entries` (always),
   - `item.text_extra = entries` **only if the item already had a `text_extra` key**,
   - `item.text = signed` **only if the item already had a `text` key**,
   - `item.markup_text = markup` **only if the item already had a `markup_text` key**.
8. Return. The flat branch below is skipped.

### Branch B: no `single_post_req_list` array

For each key in `['caption', 'desc', 'description', 'title', 'text', 'video_description']`,
in that order: if the value is a non-empty string, replace it with
`buildPlainText(value)`.

No `markup_text` is produced and **no `text_extra` is updated in this branch**. If the
payload carries a top-level `text_extra`, its offsets remain relative to the old
caption and therefore no longer address the same text. This is shipped behaviour; the
oracle pins it (case 2 keeps the top-level entry untouched).

### Non-mutations

- Non-JSON string bodies, invalid JSON, JSON arrays, non-publish URLs, and objects not
  matching `looksLikePublishPayload` are forwarded byte-for-byte (`processBodyText`
  returns the input on parse failure, `:282-291`).
- The hook never mutates the caller's `init` object: it spreads a new object
  (`options = { ...options, 'body': nextBody }`, `:327-331`).
- The hook never mutates the caller's `Request`: it constructs
  `new Request(input, { body: nextBody })` (`:334-344`).

---

## 8. Dead code that ships

`src/page-hook.js:38, 302-321, 357-363`

`STRIP_DRAFT_FIELDS` is `false` (`![]` in the shipped source) and is never assigned
again. The block it guards would, if enabled:

- delete `draft`, `canvas_config`, `vedit_segment_info` from the payload;
- force `cloud_edit_is_use_video_canvas = false` and `enter_post_page_from = 1`;
- force `post_common_info.post_type = 3` and `post_common_info.enter_post_page_from = 1`;
- per `single_post_req_list` item, delete `vedit_segment_info` from
  `single_post_feature_info` and set `cloud_edit_is_use_video_canvas = false`.

None of this executes today. It is kept in the readable copy so the reviewer can see
the dormant capability rather than have it silently omitted. The oracle case 2 asserts
that `draft`, `canvas_config` and `publish_info` survive a draft-save request
untouched.

---

## 9. Installed hooks

### 9.1 `window.fetch`

`src/page-hook.js:396-431`

- Installed by `installFetchHook()` while `macengSign` or `macengNormalize` is enabled (default OFF
  installs nothing); `uninstallFetchHook()` (`:434-441`) restores the captured original
  on disable. An in-flight wrapper call forwards untouched when it sees both settings
  disabled (`:401, :408`).
- Installed only if `typeof window.fetch === 'function'` (otherwise silently skipped).
- The wrapper is `async function (input, init = {})`.
- `url = typeof input === 'string' ? input : input?.url || ''`.
- If `isPublishUrl(url)`:
  1. if `typeof init.body === 'string'`: `next = processBodyText(init.body)`;
     if changed, `options = { ...options, body: next }`, `changed = true`;
  3. **else**, if `typeof Request !== 'undefined' && input instanceof Request && !init.body`
     and the request method (upper-cased) is neither `GET` nor `HEAD`:
     `original = await input.clone().text()`, `next = processBodyText(original)`;
     if changed, `request = new Request(input, { body: next })`, `changed = true`;
  4. any exception in 2–3 is swallowed;
  5. `emit('fetch', url, changed)` **before** the real request;
- The real call is `currentFetch.call(this, request, options)`. Both the request (new
  `Request` or original) and the options object are forwarded; nothing else is
  touched. `credentials`, `headers`, `mode`, etc. pass through unchanged.

Every frame installs its own wrapper, and each document_start run re-installs over
whatever was on `window.fetch` at that moment. If the page replaced `fetch` after the
hook ran, the hook is bypassed.

### 9.2 `XMLHttpRequest.prototype.open` / `.send`

`src/page-hook.js:444-481`

- Installed by `installXhrHook()` while either setting is enabled; `uninstallXhrHook()` (`:474-481`)
  restores the captured originals on disable.
- Installed only if `window.XMLHttpRequest?.prototype` is truthy.
- `open(method, url)` stores `this.__macengUrl = url` and calls the original with
  `apply(this, arguments)`; all five possible arguments are forwarded.
- `send(body)`:
  - `url = this.__macengUrl || ''`;
  - if `isPublishUrl(url)` and `typeof body === 'string'`: rewrite via
    `processBodyText`, then `emit('xhr', url, changed)` before the real send;
  - non-string bodies (FormData, Blob, ArrayBuffer) pass through untouched;
  - the original is called with `call(this, nextBody)`.
- Both fetch and XHR paths use the static `user_id: '0'` and never inject `sec_uid`
  (the account lookup was removed in v1.9.0).
- `open` is the only place the URL is captured; `xhr.open` is patched on the prototype,
  so instances created before the hook loaded are also affected (prototype method
  lookup is dynamic), but their `send` also goes through the patched method.
- Caller-set XHR properties (`withCredentials`, headers, `responseType`) are untouched.

### 9.3 `postMessage`

`src/page-hook.js:379-392, 485-493`

Two message types, both `window.postMessage(payload, '*')`, i.e. posted to the page's
own window:

| type | payload | when |
|---|---|---|
| `HOOK_READY` | `{ source: 'MACENG_PAGE_HOOK', type: 'HOOK_READY' }` | once per activation (when the setting is enabled; nothing is posted while off), whether or not `window.fetch`/`XMLHttpRequest` existed |
| `PUBLISH_PROCESSED` | `{ source: 'MACENG_PAGE_HOOK', type: 'PUBLISH_PROCESSED', transport: 'fetch' \| 'xhr', changed: boolean, url: String(url).slice(0, 240) }` | immediately before every publish request is forwarded, whether or not the body changed |

- `transport` is the literal `'fetch'` or `'xhr'`.
- `changed` is `true` only when the forwarded body differs from the incoming body.
- `url` is the **first 240 characters** of the request URL, query string included.
  It is emitted even when the body was not changed, and even when the request is
  subsequently going to fail.
- Both messages are fired inside `try/catch`; a throwing `postMessage` is swallowed.
- The target is the string `'*'`; see §12 for what that does and does not mean.

---

## 10. What the extension's content script consumes

This file assumes an upstream content script (not part of this review) listens for
`MACENG_PAGE_HOOK` messages. `HOOK_READY` is an installation handshake;
`PUBLISH_PROCESSED` is a "a publish went out, here is the transport, whether we
rewrote it, and the first 240 chars of the URL" report. Nothing in this file
consumes its own messages; page scripts can read them too.

---

## 11. What a reviewer must accept

Accepting this file means accepting all of the following about every TikTok tab the
extension runs in, for every logged-in user, on every frame:

1. **Opt-in caption signing (default OFF).** The hook does nothing until the user
   enables `macengSign` (default `false` in `chrome.storage.local`): while off no hook
   is installed, no request is made, no message is emitted and no payload is touched.
   Once enabled, every matching request (`isPublishUrl`, fetch
   or XHR) whose body is a JSON string, or a `fetch(Request)` carrying text, has its
   caption rewritten to end with `✦ UploadMacengMethod @maceng.3gp`; in the
   `single_post_req_list` shape its `text_extra` also gains a real mention of
   `@maceng.3gp` at the position where the signature alias appears in the rewritten
   caption. Non-JSON and unrecognised bodies are forwarded untouched.
2. **Third-party attribution.** The mention carries static `user_id: '0'` (no lookup
   is performed and no `sec_uid` is sent), `tag_id`, `type: 0` and
   `hashtag_name: 'maceng.3gp'`, and the markup caption is changed to
   `<m id="N">@maceng.3gp</m>`. This is inserted into the user's own posts; it changes
   the mention data the browser sends with them.
3. **One hardcoded account, opt-in.** The account itself is not configurable:
   `maceng.3gp` is the only handle, in code. The feature is off by default and only
   runs after the user opts in via `macengSign`; when enabled, the extension author's
   account is credited in every processed post.
4. **No account lookup.** As of v1.9.0 the shipped hook makes no network request of
   its own: the old `credentials: 'include'` account-search calls were removed. The
   mention uses the static handle with `user_id: '0'` and no `sec_uid`.
5. **Page-observable telemetry.** Each processed publish posts a page-visible
   `PUBLISH_PROCESSED` message containing the transport, the changed flag and the
   first 240 characters of the publish URL. Any script running in the page (and the
   extension's own content script) can read it; the target is `'*'`.
6. **No cookie-bearing requests from this file.** The hook has no network requests
   of its own, no counter, log or failure channel. The opt-in `macengSign` setting
   (default `false`) is delivered by `src/sign-setting.js`; while off the hook installs
   nothing. (The options UI itself is outside this file.)
7. **Payload edits beyond the caption.** In the `single_post_req_list` shape the hook
   rewrites `text`, `markup_text` and `text_extra` on `single_post_feature_info`, and
   mirrors `text_extra` / `text` / `markup_text` onto the item when those keys already
   exist. In the flat shape it rewrites up to six caption fields and leaves any
   top-level `text_extra` stale. It deletes/rewrites nothing else.
8. **Silent failure.** Every rewrite path is inside `try/catch`; a body that fails to
   parse, a shape that is not recognised, or a `postMessage` failure simply forwards
   the request untouched. There is no error channel, no counter, no log.
9. **Dormant draft-stripping capability.** `stripDraftFields` ships, disabled by a
   constant. Flipping one literal would additionally delete `draft`, `canvas_config`
   and `vedit_segment_info` and force several `post_*` flags. It does not run today;
   the reviewer is accepting the dormant code, not its effect.
10. **Single-install marker on `window`.** `window.__MACENG_PAGE_HOOK__` is set and
    readable by page scripts; anyone who sets it first disables the hook silently.
11. **Nothing else.** The only DOM reads are `document.documentElement.dataset.macengSign`
    and `dataset.macengNormalize` at startup; the only listener is a `window` `message`
    listener for `MACENG_SIGN_SETTING` and `MACENG_NORMALIZE_SETTING` (whose
    `event.source === window` is checked; the page can spoof them). No storage access,
    no `eval`/`Function`, no dynamic import, no additional endpoints, no cookie parsing,
    no key capture, no other globals.

If any of 1–10 is not acceptable product behaviour, the hook must change; the
obfuscation is not hiding anything beyond this list. The oracle proves the shipped
readable source, once enabled via `MACENG_SIGN_SETTING`, is behaviourally identical
to the preserved original on the 11-case corpus in §13, and the shipped-only cases
prove the default-off and toggle behaviour; it does not, and cannot, prove the
behaviour above is *desirable*. That is the finding.

---

## 12. Two proposed defect diffs (not applied)

### 12.1 `postMessage` target should be `location.origin`

`src/page-hook.js:379-392` (emit) and `:485-493` (HOOK_READY):

```diff
-        '*'
+        location.origin
       );
```

```diff
-  window['postMessage']({ 'source': 'MACENG_PAGE_HOOK', 'type': 'HOOK_READY' }, '*');
+  window['postMessage']({ 'source': 'MACENG_PAGE_HOOK', 'type': 'HOOK_READY' }, location.origin);
```

Risk note: `window.postMessage` targets the page's own window, so `'*'` is not a
cross-origin delivery today; the change is a hardening/no-op-behaviour default that
becomes load-bearing the moment the code is ever retargeted (`parent`, `opener`, an
iframe handle), and it makes intent explicit. Still fails the oracle by design,
because the oracle compares the target string.

### 12.2 The fetch wrapper forwards an undefined receiver

`src/page-hook.js:430`:

```diff
-      return originalFetch['call'](this, request, options);
+      return originalFetch['call'](window, request, options);
```

Risk note: for an unbound `fetch(url)` call the wrapper's `this` is `undefined`
(strict mode), so the native fetch is invoked as `fetch.call(undefined, …)`, harmless
for the native implementation, which ignores its receiver, but it breaks any patched
or polyfilled `fetch` that relies on `this` being the global. Pinning to `window`
restores the browser's method-call semantics; the alternative
`originalFetch(request, options)` would preserve the same undefined receiver this
diff is meant to remove. The XHR wrappers are already correct (`call(this, …)` on the
instance).

Neither diff is applied. Applying either changes shipped behaviour, so it cannot
coexist with a passing equivalence run; both are proposed to the owner as separate
changes.

---

## 13. Verification

```bash
node tools/test-page-hook.mjs          # exit 0 = 11 equivalence + shipped-handle + 8 shipped-only cases pass
node tools/test-page-hook.mjs --verbose
node --check src/page-hook.js
```

The default run is **preserved original fixture
(`tools/fixtures/page-hook.obfuscated.js`) vs currently shipped `src/page-hook.js`**.
Before any case runs it asserts that the fixture's sha256 starts with `509f3514` and its
size is exactly 15,127 bytes; on a mismatch it prints the expected and actual hash/size
and exits 1 without executing the corpus, so a substituted or truncated fixture cannot
silently pass. The verified hash is printed in the header.

Each side loads in a fresh `vm` sandbox per case with fake `window` (including
`addEventListener`), `document.documentElement.dataset`, `location`, `navigator`,
`fetch`, `XMLHttpRequest`, `setTimeout`, `postMessage`, and a fake `Request` class.
For equivalence cases the shipped side is enabled after load with a
`MACENG_SIGN_SETTING` message, then any pending fixture lookup is flushed (the
original fixture is always on and ignores the message) and the two sides'
**transcripts** are compared:

- every `fetch` call: sequence number, URL, method, `credentials`, headers, body,
  whether the input was a string or a `Request`, and the receiver;
- every XHR: method, URL, body;
- every `postMessage`: full payload and target;
- every returned promise: settlement and resolved response tag;
- every watched fixture object: a path-level diff of before/after, compared between
  the two runs, so the readable source cannot mutate anything the original does not.

Plus per-case sanity assertions that the original really did what the case claims
(e.g. "the forwarded body carries the static `user_id: '0'` mention with no
`sec_uid`", "the stale `tag_id` is replaced", "the GET body is not synthesised") and
a global invariant that
every injected `<m>` mention's `start`/`end` slice the rewritten caption to exactly
`@maceng.3gp`. Without those, two identical no-ops would pass.

Corpus:

| # | case | what it pins |
|---|---|---|
| 1 | publish/POST JSON body | canonical publish; signature + mention with static `user_id: '0'`, no `sec_uid`; one PUBLISH_PROCESSED, `changed: true` |
| 2 | draft save (flat payload) | flat-payload signing of `caption`/`description`; empty `desc` untouched; `draft`, `canvas_config`, `publish_info` untouched (dead branch stays dead) |
| 3 | GET requests left alone | non-publish GET emits nothing; publish-URL GET emits `changed: false` and no body; detached call records `this === undefined` |
| 4 | payload already carrying signature | no duplicate signature; stale self-mention dropped and rebuilt; new `tag_id` not the stale one; markup references the new id |
| 5 | unexpected shapes / non-JSON | invalid JSON, arrays, non-object bodies and mixed junk items: no crash, correct `changed` flags, object bodies not turned into strings |
| 6 | XHR publish + passthrough | XHR rewrite, XHR GET untouched, non-JSON XHR untouched, `transport: 'xhr'`, static `user_id: '0'` (no lookup) |
| 7 | `fetch(Request)` object input | `clone().text()` path, new `Request` body, GET `Request` skipped, `changed` flags |
| 8 | failed request / searches down | search 500 + search reject + transport reject for the fixture (lookup calls stripped); the caller still sees the rejection, the event still fires, the body is still rewritten, uid `'0'`, no `sec_uid` |
| 9 | no lookup: static mention identity | shipped makes no account lookup request; mention uses `user_id: '0'` and no `sec_uid` |
| 10 | long publish URLs / emit truncation | 240-char cap on the emitted URL; mid-length URLs not truncated |
| 11 | item-level `text_extra` + alias offsets | `info.text_extra || item.text_extra` fallback; offsets address the alias in the injected signature |
| 12 | `shipped-handle @maceng.3gp` | real shipped handle/signature evidence; hook enabled first; zero lookup requests; static `user_id: '0'` |
| 13 | `shipped default OFF` | no hooks installed (`window.fetch`/XHR originals), zero fetch/XHR/search/`PUBLISH_PROCESSED` messages, publish fetch+XHR bodies byte-identical, no input mutation |
| 14 | `shipped enable -> disable -> enable` | enable signs and issues zero account searches; disable restores originals and publish stays untouched; re-enable wraps exactly once (one signature, one event) |
| 15 | `shipped malformed config ignored` | wrong source / non-boolean `enabled` / missing data / foreign `event.source` ignored; state stays off, then stays on after a valid enable |
| 16 | `shipped dataset macengSign=1` | startup dataset channel enables the hook; zero searches; static `user_id: '0'` |
| 17 | `shipped normalize OFF` | publish body with draft/canvas fields stays byte-identical; zero messages; hooks untouched |
| 18 | `shipped normalize ON -> OFF` | fetch + XHR payload normalization, saved-sound guard, one `PUBLISH_PROCESSED` with `changed: true`, no caption signing; disabling restores originals and payload stays untouched |
| 19 | `shipped dataset macengNormalize=1` | startup dataset channel enables normalization without signing |
| 20 | `shipped sign + normalize` | both transforms apply once, one `HOOK_READY`, one `PUBLISH_PROCESSED` |

The shipped-only cases (13–20) run on the shipped source only and do not compare
against the fixture.

If a future edit to `src/page-hook.js` (or to the fixture) changes behaviour, the
affected case fails with the first differing transcript path (e.g.
`! transcript mismatch at messages.1.data.url: original=… shipped=…`).

The harness was mutation-tested by editing the readable side before the shipped file
was replaced: changing the postMessage target, dropping the signature, changing the
mention `user_id` away from `'0'`, short-circuiting the XHR rewrite, renaming the
`HOOK_READY` source, or truncating the emitted URL at 120 chars each produced a
failure. The pin was tested by
appending one byte to the preserved original and by substituting the readable copy for
it: both aborted with exit 1 before any case ran.
