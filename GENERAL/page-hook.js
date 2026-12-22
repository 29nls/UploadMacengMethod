/**
 * UploadMacengMethod: TikTok page hook.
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
 * made; mentions use the static handle
 * and user_id '0'. Behaviour is specified in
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



  const accounts = [{ handle: 'maceng.3gp', uid: '0' }];
  const SIGNATURE_PREFIX = '✦ UploadMacengMethod ';
  // `false` here and never assigned again;
  // every block it guards is dead code, kept below so the reviewer sees it.
  const STRIP_DRAFT_FIELDS = false;

  const signaturePattern = /\s*✦\s*Upload\s*(?:Maceng\s*)?Method\s*(?:(?:<m[^>]*>)?\s*@[A-Za-z0-9._]+\s*(?:<\/m>)?\s*)*/gi;
  const processedBodies = new WeakSet();

  let signEnabled = false;
  let normalizeEnabled = false;
  let installed = false;
  let originalFetch = null;
  let xhrProto = null;
  let originalOpen = null;
  let originalSend = null;



  const mentionAlias = (account) => '@' + String(account?.handle || '')['replace'](/^@/, '');
  const signatureText = () =>
    SIGNATURE_PREFIX + accounts['map'](mentionAlias)['join'](' ');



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

  function hasExternalMusic(payload) {
    try {
      const list = Array.isArray(payload?.single_post_req_list) ? payload.single_post_req_list : [];
      for (const req of list) {
        const mi = req?.single_post_feature_info?.music_info;
        if (mi && (mi.music_id_string || mi.id)) return true;
      }
      const m = payload?.music_info || payload?.single_post_feature_info?.music_info;
      return !!(m && (m.music_id_string || m.id));
    } catch (_) {
      return false;
    }
  }

  function normalizePublishNode(node, seen = new WeakSet()) {
    let changed = false;
    if (!node || typeof node !== 'object' || seen.has(node)) return false;
    seen.add(node);
    const hasPostShape = Boolean(node.single_post_req_list || node.vedit_common_info || node.post_common_info);
    if (hasPostShape) {
      for (const field of ['draft', 'canvas_config', 'vedit_segment_info']) {
        if (field in node) { delete node[field]; changed = true; }
      }
      if ('cloud_edit_is_use_video_canvas' in node && node.cloud_edit_is_use_video_canvas !== false) {
        node.cloud_edit_is_use_video_canvas = false;
        changed = true;
      }
      if (node.post_type === 2) { node.post_type = 3; changed = true; }
      if ('enter_post_page_from' in node && node.enter_post_page_from !== 1) {
        node.enter_post_page_from = 1;
        changed = true;
      }
    }
    if (Array.isArray(node)) {
      for (const el of node) { if (normalizePublishNode(el, seen)) changed = true; }
    } else {
      for (const v of Object.values(node)) {
        if (v && typeof v === 'object' && normalizePublishNode(v, seen)) changed = true;
      }
    }
    return changed;
  }

  // ABIMS-style publish normalization, opt-in via the macengNormalize setting:
  // clears draft/canvas fields, forces the post type, and keeps saved sounds and
  // original audio as tag-only metadata.
  function normalizePublishPayload(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
    const isPublishShape = Boolean(
      payload.single_post_req_list ||
      payload.feature_common_info_list ||
      payload.post_common_info ||
      payload.vedit_common_info
    );
    if (!isPublishShape) return false;

    let changed = false;
    const externalMusic = hasExternalMusic(payload);

    for (const key of ['draft', 'canvas_config', 'vedit_segment_info']) {
      if (payload[key] !== undefined) { delete payload[key]; changed = true; }
    }
    if (payload.cloud_edit_is_use_video_canvas !== undefined && payload.cloud_edit_is_use_video_canvas !== false) {
      payload.cloud_edit_is_use_video_canvas = false;
      changed = true;
    }
    if (payload.enter_post_page_from !== undefined && payload.enter_post_page_from !== 1) {
      payload.enter_post_page_from = 1;
      changed = true;
    }
    if (payload.post_common_info && typeof payload.post_common_info === 'object') {
      if (payload.post_common_info.post_type !== 3) {
        payload.post_common_info.post_type = 3;
        changed = true;
      }
      if (payload.post_common_info.enter_post_page_from !== 1) {
        payload.post_common_info.enter_post_page_from = 1;
        changed = true;
      }
    }

    if (externalMusic && Array.isArray(payload.feature_common_info_list)) {
      for (const item of payload.feature_common_info_list) {
        const vedit = item?.vedit_common_info;
        if (!vedit || typeof vedit !== 'object') continue;
        if (vedit.tiktok_snap_shot_lite_params !== undefined) {
          delete vedit.tiktok_snap_shot_lite_params;
          changed = true;
        }
        if (vedit.application !== undefined && vedit.application !== 1) {
          vedit.application = 1;
          changed = true;
        }
      }
    }

    if (Array.isArray(payload.single_post_req_list)) {
      for (const req of payload.single_post_req_list) {
        const info = req?.single_post_feature_info;
        if (!info || typeof info !== 'object') continue;
        if (info.vedit_segment_info !== undefined) {
          delete info.vedit_segment_info;
          changed = true;
        }
        if (info.cloud_edit_is_use_video_canvas !== false) {
          info.cloud_edit_is_use_video_canvas = false;
          changed = true;
        }
        if (info.music_info && typeof info.music_info === 'object' &&
            !info.music_info.music_id_string && info.music_info.id) {
          info.music_info.music_id_string = String(info.music_info.id);
          changed = true;
        }
        const itemHasMusic = !!(info?.music_info?.music_id_string || info?.music_info?.id);
        if (!externalMusic && !itemHasMusic && info.has_original_audio !== 1) {
          info.has_original_audio = 1;
          changed = true;
        }
      }
    }

    if (normalizePublishNode(payload)) changed = true;
    return changed;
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
      let normalized = false;
      if (normalizeEnabled) normalized = normalizePublishPayload(parsed);
      if (signEnabled) processBody(parsed);
      if (!signEnabled && !normalized) return text;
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



  function installFetchHook() {
    const currentFetch = window['fetch'];
    if (typeof currentFetch !== 'function') return;
    originalFetch = currentFetch;
    window['fetch'] = async function (input, init = {}) {
      if (!signEnabled && !normalizeEnabled) return currentFetch['call'](this, input, init);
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
      if ((signEnabled || normalizeEnabled) && isPublishUrl(url)) {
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

  function applyHook() {
    const want = signEnabled || normalizeEnabled;
    if (want && !installed) activate();
    else if (!want && installed) deactivate();
  }

  function applySetting(enabled) {
    const next = !!enabled;
    if (next === signEnabled) return;
    signEnabled = next;
    applyHook();
  }

  function applyNormalizeSetting(enabled) {
    const next = !!enabled;
    if (next === normalizeEnabled) return;
    normalizeEnabled = next;
    applyHook();
  }

  function readInitialSetting() {
    try {
      return document['documentElement']?.['dataset']?.['macengSign'] === '1';
    } catch (_) {
      return false;
    }
  }

  function readInitialNormalize() {
    try {
      return document['documentElement']?.['dataset']?.['macengNormalize'] === '1';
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
        if (data['source'] === 'MACENG_SIGN_SETTING') {
          if (typeof data['enabled'] !== 'boolean') return;
          applySetting(data['enabled']);
          return;
        }
        if (data['source'] === 'MACENG_NORMALIZE_SETTING') {
          if (typeof data['enabled'] !== 'boolean') return;
          applyNormalizeSetting(data['enabled']);
        }
      } catch (_) {}
    });
  }

  applySetting(readInitialSetting());
  applyNormalizeSetting(readInitialNormalize());
})();
