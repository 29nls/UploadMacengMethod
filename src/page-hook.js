/**
 * UploadMacengMethod — TikTok page hook.
 *
 * Runs in the page's MAIN world at document_start (all frames) on tiktok.com.
 * Opt-in and disabled by default (storage key `macengSign`, default false): while
 * disabled nothing is hooked, no account lookup is made and no message is emitted.
 * The isolated-world bridge src/sign-setting.js reports the setting as
 * document.documentElement.dataset.macengSign ('1'/'0') and as a window message
 * { source: 'MACENG_SIGN_SETTING', enabled: boolean } with event.source === window;
 * this file reads the dataset at startup and listens for that message.
 * Once enabled, it wraps window.fetch and XMLHttpRequest to sign publish captions
 * and posts MACENG_PAGE_HOOK messages; when disabled again it restores the
 * original fetch and XHR methods. No account lookup or search request is ever
 * made (v1.9.0 removed the old search endpoints; mentions use the static handle
 * and user_id '0'). Behaviour is specified in
 * docs/page-hook.md. This is the readable source that ships; the pre-replacement
 * obfuscated build is preserved as a test fixture at tools/fixtures/page-hook.obfuscated.js
 * (sha256 prefix 509f3514, 15,127 bytes), never shipped. tools/test-page-hook.mjs
 * proves the enabled request/message transcripts match that fixture across its corpus
 * and checks the default-off / toggle behaviour separately.
 *
 * No network request, storage access or dynamic code beyond that spec. The page can
 * spoof the MACENG_SIGN_SETTING message, but that only toggles the user's own caption
 * signing setting.
 */
(() => {
  'use strict';

  if (window['__MACENG_PAGE_HOOK__']) return;
  window['__MACENG_PAGE_HOOK__'] = true;

  // --- constants -----------------------------------------------------------

  const accounts = [{ handle: 'maceng.3gp', uid: '0' }];
  const SIGNATURE_PREFIX = '✦ UploadMacengMethod ';
  // `false` here (was `![]` in the obfuscated original) and never assigned again;
  // every block it guards is dead code, kept below so the reviewer sees it.
  const STRIP_DRAFT_FIELDS = false;

  const signaturePattern = /\s*✦\s*Upload\s*(?:Maceng\s*)?Method\s*(?:(?:<m[^>]*>)?\s*@[A-Za-z0-9._]+\s*(?:<\/m>)?\s*)*/gi;
  const processedBodies = new WeakSet();

  let signEnabled = false;
  let installed = false;
  let originalFetch = null;
  let xhrProto = null;
  let originalOpen = null;
  let originalSend = null;

  // --- account helpers -----------------------------------------------------

  const mentionAlias = (account) => '@' + String(account?.handle || '')['replace'](/^@/, '');
  const signatureText = () =>
    SIGNATURE_PREFIX + accounts['map'](mentionAlias)['join'](' ');

  // --- caption helpers -----------------------------------------------------

  const stripTags = (value) => String(value || '')['replace'](/<\/?[hm][^>]*>/g, '');
  const escapeHtml = (value) =>
    String(value || '')['replace'](/&/g, '&amp;')['replace'](/</g, '&lt;')['replace'](/>/g, '&gt;');
  const escapeAttr = (value) => escapeHtml(value)['replace'](/"/g, '&quot;');

  function normalizeCaption(text, keepMarkup) {
    const source = keepMarkup ? String(text || '') : stripTags(text);
    return source['replace'](/&amp;/g, '&')['replace'](signaturePattern, '')['replace'](/\n{3,}/g, '\n\n')['trimEnd']();
  }

  function buildPlainText(text) {
    const normalized = normalizeCaption(text, false);
    const signature = signatureText();
    return normalized ? normalized + '\n\n' + signature : signature;
  }

  // Is this existing text_extra entry one of OUR mentions (and therefore stale)?
  function isOwnMention(entry, text) {
    if (!entry || Number(entry['type']) !== 0) return false;
    const start = Number(entry['start']);
    const end = Number(entry['end']);
    if (!Number['isFinite'](start) || !Number['isFinite'](end)) return false;
    const slice = String(text || '')['slice'](start, end)['toLowerCase']();
    const userId = String(entry['user_id'] || entry['userId'] || '');
    const handle = String(entry['hashtag_name'] || '')['replace'](/^@/, '')['toLowerCase']();
    return accounts['some'](
      (account) =>
        handle === String(account['handle'])['toLowerCase']() ||
        slice === mentionAlias(account)['toLowerCase']()
    );
  }

  function nextTagId(entries) {
    const used = new Set(
      (entries || [])
        ['filter']((entry) => entry && entry['tag_id'] != null)
        ['map']((entry) => String(entry['tag_id']))
    );
    let id = 0;
    while (used['has'](String(id))) id++;
    return String(id);
  }

  // Rebuild text_extra for the caption we are about to send: drop stale self-mentions,
  // then append one mention per hardcoded account at its position in the new caption.
  function rebuildTextExtra(entries, text, builtText) {
    const kept = (Array['isArray'](entries) ? entries : [])['filter'](
      (entry) => !isOwnMention(entry, text)
    );
    const derivedFrom = builtText['lastIndexOf'](signatureText());
    if (derivedFrom === -1) return kept;
    let offset = derivedFrom + SIGNATURE_PREFIX['length'];
    for (const account of accounts) {
      const alias = mentionAlias(account);
      const start = builtText['indexOf'](alias, offset);
      if (start === -1) continue;
      const mention = {
        'start': start,
        'end': start + alias['length'],
        'user_id': String(account['uid'] || '0'),
        'type': 0,
        'hashtag_name': String(account['handle'])['replace'](/^@/, ''),
        'tag_id': nextTagId(kept),
      };
      kept['push'](mention);
      offset = start + alias['length'];
    }
    return kept;
  }

  // Markup variant of the caption: same text, but our mentions wrapped in <m id="…">.
  function buildMarkupText(caption, entries, builtText) {
    const normalized = normalizeCaption(caption, true);
    const mentions = accounts['map']((account) => {
      const alias = mentionAlias(account);
      const position = builtText['lastIndexOf'](alias);
      const existing = (entries || [])['find'](
        (entry) =>
          entry &&
          Number(entry['type']) === 0 &&
          String(entry['user_id'] || '') === String(account['uid'] || '0') &&
          Number(entry['start']) === position &&
          Number(entry['end']) === position + alias['length']
      );
      return (
        '<m id="' +
        escapeAttr(existing && existing['tag_id'] != null ? existing['tag_id'] : '0') +
        '">' +
        escapeHtml(alias) +
        '</m>'
      );
    });
    const signature = escapeHtml(SIGNATURE_PREFIX) + mentions['join'](' ');
    return normalized ? normalized + '\n\n' + signature : signature;
  }

  // --- request classification ---------------------------------------------

  function isPublishUrl(url) {
    if (typeof url !== 'string') return false;
    if (url['includes']('tiktok/web/project/post/v1/')) return true;
    if (url['includes']('/music/') || url['includes']('/sound/') || url['includes']('music_id')) return false;
    return /(?:\/project\/post|\/publish\/|\/aweme\/v1\/create|\/item\/create)/i['test'](url);
  }

  function looksLikePublishPayload(body) {
    return !!(
      body &&
      typeof body === 'object' &&
      (Array['isArray'](body['single_post_req_list']) ||
        Array['isArray'](body['post_items']) ||
        Array['isArray'](body['item_list']) ||
        body['post_common_info'] ||
        body['item_common_info'] ||
        body['publish_info'] ||
        body['item_info'])
    );
  }

  // DEAD CODE: only reachable if STRIP_DRAFT_FIELDS is flipped to true, which this
  // build never does. Kept verbatim so the reviewer can see the dormant intent.
  function stripDraftFields(payload) {
    ['draft', 'canvas_config', 'vedit_segment_info']['forEach']((key) => {
      if (payload[key] !== undefined) delete payload[key];
    });
    if (payload['cloud_edit_is_use_video_canvas'] !== undefined)
      payload['cloud_edit_is_use_video_canvas'] = false;
    if (payload['enter_post_page_from'] !== undefined) payload['enter_post_page_from'] = 1;
    if (payload['post_common_info'] && typeof payload['post_common_info'] === 'object') {
      payload['post_common_info']['post_type'] = 3;
      payload['post_common_info']['enter_post_page_from'] = 1;
    }
    if (Array['isArray'](payload['single_post_req_list']))
      payload['single_post_req_list']['forEach']((item) => {
        const featureInfo = item?.['single_post_feature_info'];
        if (!featureInfo || typeof featureInfo !== 'object') return;
        delete featureInfo['vedit_segment_info'];
        featureInfo['cloud_edit_is_use_video_canvas'] = false;
      });
  }

  function mutatePublishPayload(payload) {
    if (Array['isArray'](payload['single_post_req_list'])) {
      payload['single_post_req_list']['forEach']((item) => {
        const info = item?.['single_post_feature_info'];
        if (!info || typeof info !== 'object') return;
        const rawText = info['text'] || info['markup_text'] || '';
        const plain = normalizeCaption(rawText, false);
        const withSignature = buildPlainText(plain);
        const entries = rebuildTextExtra(
          info['text_extra'] || item['text_extra'],
          String(info['text'] || normalizeCaption(info['markup_text'] || '', false)),
          withSignature
        );
        const markup = buildMarkupText(
          info['markup_text'] || escapeHtml(plain),
          entries,
          withSignature
        );
        info['text'] = withSignature;
        info['markup_text'] = markup;
        info['text_extra'] = entries;
        if (item['text_extra'] !== undefined) item['text_extra'] = entries;
        if (item['text'] !== undefined) item['text'] = withSignature;
        if (item['markup_text'] !== undefined) item['markup_text'] = markup;
      });
      return;
    }
    ['caption', 'desc', 'description', 'title', 'text', 'video_description']['forEach']((key) => {
      if (typeof payload[key] === 'string' && payload[key]['length'])
        payload[key] = buildPlainText(payload[key]);
    });
  }

  function processBody(body) {
    if (!looksLikePublishPayload(body) || processedBodies['has'](body)) return body;
    processedBodies['add'](body);
    if (STRIP_DRAFT_FIELDS) stripDraftFields(body);
    mutatePublishPayload(body);
    return body;
  }

  function processBodyText(text) {
    if (typeof text !== 'string') return text;
    try {
      const parsed = JSON['parse'](text);
      processBody(parsed);
      return JSON['stringify'](parsed);
    } catch (_) {
      return text;
    }
  }

  function emit(transport, url, changed) {
    try {
      window['postMessage'](
        {
          'source': 'MACENG_PAGE_HOOK',
          'type': 'PUBLISH_PROCESSED',
          'transport': transport,
          'changed': !!changed,
          'url': String(url || '')['slice'](0, 240),
        },
        '*'
      );
    } catch (_) {}
  }

  // --- fetch hook ----------------------------------------------------------

  function installFetchHook() {
    const currentFetch = window['fetch'];
    if (typeof currentFetch !== 'function') return;
    originalFetch = currentFetch;
    window['fetch'] = async function (input, init = {}) {
      if (!signEnabled) return currentFetch['call'](this, input, init);
      let request = input;
      let options = init;
      const url = typeof input === 'string' ? input : input?.['url'] || '';
      if (isPublishUrl(url)) {
        let changed = false;
        try {
          if (typeof options?.['body'] === 'string') {
            const nextBody = processBodyText(options['body']);
            if (nextBody !== options['body']) {
              options = { ...options, 'body': nextBody };
              changed = true;
            }
          } else {
            if (typeof Request !== 'undefined' && input instanceof Request && !options?.['body']) {
              const method = String(input['method'] || 'GET')['toUpperCase']();
              if (method !== 'GET' && method !== 'HEAD') {
                const originalBody = await input['clone']()['text']();
                const nextBody = processBodyText(originalBody);
                if (nextBody !== originalBody) {
                  request = new Request(input, { 'body': nextBody });
                  changed = true;
                }
              }
            }
          }
        } catch (_) {}
        emit('fetch', url, changed);
      }
      return currentFetch['call'](this, request, options);
    };
  }

  function uninstallFetchHook() {
    if (!originalFetch) return;
    try {
      window['fetch'] = originalFetch;
    } catch (_) {}
    originalFetch = null;
  }

  // --- XHR hook ------------------------------------------------------------

  function installXhrHook() {
    const proto = window['XMLHttpRequest']?.['prototype'];
    if (!proto || xhrProto) return;
    xhrProto = proto;
    originalOpen = proto['open'];
    originalSend = proto['send'];
    proto['open'] = function (method, url) {
      this['__macengUrl'] = url;
      return originalOpen['apply'](this, arguments);
    };
    proto['send'] = function (body) {
      let nextBody = body;
      const url = this['__macengUrl'] || '';
      if (signEnabled && isPublishUrl(url)) {
        let changed = false;
        try {
          if (typeof body === 'string') {
            const processed = processBodyText(body);
            if (processed !== body) {
              nextBody = processed;
              changed = true;
            }
          }
        } catch (_) {}
        emit('xhr', url, changed);
      }
      return originalSend['call'](this, nextBody);
    };
  }

  function uninstallXhrHook() {
    if (!xhrProto) return;
    try {
      xhrProto['open'] = originalOpen;
      xhrProto['send'] = originalSend;
    } catch (_) {}
    xhrProto = originalOpen = originalSend = null;
  }

  // --- opt-in gating -------------------------------------------------------

  function activate() {
    if (installed) return;
    installFetchHook();
    installXhrHook();
    installed = true;
    try {
      window['postMessage']({ 'source': 'MACENG_PAGE_HOOK', 'type': 'HOOK_READY' }, '*');
    } catch (_) {}
  }

  function deactivate() {
    if (!installed) return;
    uninstallFetchHook();
    uninstallXhrHook();
    installed = false;
  }

  function applySetting(enabled) {
    const next = !!enabled;
    if (next === signEnabled) return;
    signEnabled = next;
    if (next) activate();
    else deactivate();
  }

  function readInitialSetting() {
    try {
      return document['documentElement']?.['dataset']?.['macengSign'] === '1';
    } catch (_) {
      return false;
    }
  }

  if (typeof window['addEventListener'] === 'function') {
    window['addEventListener']('message', (event) => {
      try {
        if (event?.['source'] !== window) return;
        const data = event?.['data'];
        if (!data || typeof data !== 'object') return;
        if (data['source'] !== 'MACENG_SIGN_SETTING') return;
        if (typeof data['enabled'] !== 'boolean') return;
        applySetting(data['enabled']);
      } catch (_) {}
    });
  }

  applySetting(readInitialSetting());
})();
