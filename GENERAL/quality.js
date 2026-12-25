if (typeof chrome === 'undefined' && typeof browser !== 'undefined') { try { globalThis.chrome = browser; } catch (e) {} }
/* MACENG: reads the public TikTok video page (__UNIVERSAL_DATA_FOR_REHYDRATION__)
   and lists the renditions TikTok serves for an already-posted video, so the
   Options page can compare them with the file that was handed to TikTok Studio.
   Pure parsing; the network fetch lives in options.js and uses the existing
   *.tiktok.com host permission. Nothing here logs in or uploads anything. */
(() => {
  'use strict';
  if (globalThis.MacengQuality) return;

  const ISLAND_RE = /<script[^>]*id=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i;

  // Returns the itemStruct for the video page, or null when the page has no
  // usable item (removed video, login wall, or a different page shape).
  function parsePage(html) {
    const m = ISLAND_RE.exec(String(html || ''));
    if (!m) return null;
    let data;
    try { data = JSON.parse(m[1]); } catch (_) { return null; }
    const scope = data && data.__DEFAULT_SCOPE__;
    if (!scope) return null;
    const detail = scope['webapp.video-detail'];
    const item = detail && detail.itemInfo && detail.itemInfo.itemStruct;
    if (!item || !item.video) return null;
    return item;
  }

  function gearOf(g) {
    const addr = (g && g.PlayAddr) || {};
    return {
      gear: g && g.GearName ? String(g.GearName) : '',
      quality: g && g.QualityType != null ? Number(g.QualityType) : null,
      width: Number(addr.Width) || 0,
      height: Number(addr.Height) || 0,
      bitrate: Number(g && g.Bitrate) || 0,
      fps: Number(g && g.BitrateFPS) || 0,
      size: Number(addr.DataSize) || 0,
    };
  }

  // Normalized description of what TikTok serves, including every gear in
  // bitrateInfo. Gears are ordered by pixel count, highest first.
  function summarize(item) {
    const v = (item && item.video) || {};
    const gears = (Array.isArray(v.bitrateInfo) ? v.bitrateInfo : []).map(gearOf)
      .sort((a, b) => (b.width * b.height) - (a.width * a.height) || b.bitrate - a.bitrate);
    return {
      id: String((item && item.id) || v.id || ''),
      author: String((item && item.author && item.author.uniqueId) || ''),
      width: Number(v.width) || 0,
      height: Number(v.height) || 0,
      definition: String(v.definition || ''),
      videoQuality: String(v.videoQuality || ''),
      codecType: String(v.codecType || ''),
      bitrate: Number(v.bitrate) || 0,
      gears,
    };
  }

  function bestGear(summary) {
    return summary && summary.gears && summary.gears.length ? summary.gears[0] : null;
  }

  globalThis.MacengQuality = { parsePage, summarize, bestGear };
})();
