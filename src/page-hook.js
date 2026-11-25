// Runs in the page's own context on Instagram, Facebook and Threads. Their <video>
// tags play blob: URLs (DASH, with audio and video split), so the usable file URLs
// only exist in the JSON these sites download. This script reads that JSON and
// hands every video, and every Instagram or Threads photo, to content.js.
(() => {
  const FLAG = '__videoGrab';
  const MEDIA_HINT = /video_versions|image_versions2|browser_native_(?:hd|sd)_url|playable_url|progressive_url/;
  const API_PATH = /\/(?:api|graphql|ajax)\//;
  // Threads media comes in the same JSON shape as Instagram's.
  const MEDIA_PLATFORM = /(?:^|\.)threads\.(?:com|net)$/.test(location.hostname) ? 'threads' : 'instagram';

  const isHttpsUrl = (value) => typeof value === 'string' && value.startsWith('https://');
  // Threads omits width and height, but all its versions point to the same file.
  const area = (version) => (version.width ?? 0) * (version.height ?? 0);

  function nearest(chain, pick) {
    for (let i = chain.length - 1; i >= 0; i--) {
      const value = pick(chain[i]);
      if (value) return value;
    }
    return undefined;
  }

  // Instagram and Threads media: a video when video_versions has entries, a photo otherwise.
  // A carousel's own node only repeats its first item, so it's skipped; each item comes on its own.
  function instagramItem(node, chain) {
    const isVideo = Array.isArray(node.video_versions) && node.video_versions.length > 0;
    const versions = isVideo ? node.video_versions : node.image_versions2.candidates;
    const best = versions.reduce((a, b) => (area(b) > area(a) ? b : a));
    if (!isHttpsUrl(best?.url)) return null;
    // pk can exceed 2^53 when it comes as a JSON number; the "<pk>_<userId>" id string keeps every digit.
    const fullId = [node.id, node.strong_id__].find((value) => typeof value === 'string');
    const id = fullId?.split('_')[0] ?? node.pk?.toString();
    if (!id) return null;
    return {
      platform: MEDIA_PLATFORM,
      type: isVideo ? 'video' : 'image',
      id,
      url: best.url,
      width: best.width,
      height: best.height,
      thumb: node.image_versions2?.candidates?.[0]?.url,
      username: nearest(chain, (n) => n.user?.username ?? n.owner?.username),
      takenAt: node.taken_at,
    };
  }

  const isInstagramMedia = (node) =>
    (Array.isArray(node.video_versions) && node.video_versions.length > 0) ||
    (node.image_versions2?.candidates?.length > 0 && !Array.isArray(node.carousel_media));

  function facebookUrls(node) {
    const progressive = Array.isArray(node.progressive_urls) ? node.progressive_urls : [];
    const progressiveUrl = (quality) => progressive.find((entry) => entry?.metadata?.quality === quality)?.progressive_url;
    const hd = [node.browser_native_hd_url, node.playable_url_quality_hd, progressiveUrl('HD')].find(isHttpsUrl);
    const sd = [node.browser_native_sd_url, node.playable_url, progressiveUrl('SD')].find(isHttpsUrl);
    return hd || sd ? { hd, sd } : null;
  }

  function facebookItem(chain, { hd, sd }) {
    const owner = nearest(chain, (n) => (typeof n.id === 'string' ? n : null));
    return {
      platform: 'facebook',
      id: owner?.id ?? hd ?? sd,
      url: hd ?? sd,
      quality: hd ? 'HD' : 'SD',
      thumb: nearest(chain, (n) => n.preferred_thumbnail?.image?.uri ?? n.thumbnailImage?.uri),
      username: nearest(chain, (n) => n.owner?.name ?? n.story_bucket_owner?.name),
      // The Facebook story card id sits somewhere above the video, so content.js matches against this list.
      ancestorIds: chain.map((n) => n.id).filter((id) => typeof id === 'string'),
    };
  }

  function collectMedia(root) {
    const found = [];
    const ancestors = [];
    const visit = (value) => {
      if (value === null || typeof value !== 'object') return;
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      ancestors.push(value);
      if (isInstagramMedia(value)) {
        const item = instagramItem(value, ancestors);
        if (item) found.push(item);
      }
      const facebook = facebookUrls(value);
      if (facebook) found.push(facebookItem(ancestors, facebook));
      for (const key in value) visit(value[key]);
      ancestors.pop();
    };
    visit(root);
    return found;
  }

  function parseJsonDocuments(text) {
    const body = text.replace(/^for \(;;\);/, '');
    try {
      return [JSON.parse(body)];
    } catch {
      // Facebook streams some GraphQL answers as one JSON document per line.
      return body.split('\n').flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
    }
  }

  function report(items) {
    if (items.length) window.postMessage({ [FLAG]: 'media', items }, location.origin);
  }

  function inspectText(text) {
    if (typeof text !== 'string' || !MEDIA_HINT.test(text)) return;
    report(parseJsonDocuments(text).flatMap(collectMedia));
  }

  function isApiUrl(url) {
    try {
      return API_PATH.test(new URL(url, location.href).pathname);
    } catch {
      return false;
    }
  }

  const originalFetch = window.fetch;
  window.fetch = function (...args) {
    const pending = originalFetch.apply(this, args);
    pending.then(inspectFetchResponse, () => {});
    return pending;
  };

  function inspectFetchResponse(response) {
    try {
      if (!isApiUrl(response.url)) return;
      if (/^(?:video|audio|image)\//.test(response.headers.get('content-type') ?? '')) return;
      response.clone().text().then(inspectText, () => {});
    } catch {
      // Never let inspection break the page's own request.
    }
  }

  const xhrUrls = new WeakMap();
  const { open, send } = XMLHttpRequest.prototype;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    xhrUrls.set(this, String(url));
    return open.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    if (isApiUrl(xhrUrls.get(this))) this.addEventListener('load', () => inspectXhr(this));
    return send.apply(this, args);
  };

  function inspectXhr(xhr) {
    try {
      if (xhr.responseType === '' || xhr.responseType === 'text') inspectText(xhr.responseText);
      else if (xhr.responseType === 'json' && xhr.response) report(collectMedia(xhr.response));
    } catch {
      // Same rule: never break the page.
    }
  }

  // Meta's video player keeps the media id in its React props as videoFBID.
  function findVideoFBID(props, depth = 0) {
    if (!props || typeof props !== 'object' || depth > 3) return undefined;
    if (props.videoFBID) return String(props.videoFBID);
    for (const key in props) {
      if (key === 'children') continue;
      try {
        const value = props[key];
        if (value && typeof value === 'object' && !(value instanceof Node)) {
          const found = findVideoFBID(value, depth + 1);
          if (found) return found;
        }
      } catch {
        // Some props are getters that throw.
      }
    }
    return undefined;
  }

  function reactVideoFBID(video) {
    const fiberKey = Object.keys(video).find((key) => key.startsWith('__reactFiber$'));
    for (let fiber = video[fiberKey], depth = 0; fiber && depth < 40; fiber = fiber.return, depth++) {
      const mediaId = findVideoFBID(fiber.memoizedProps);
      if (mediaId) return mediaId;
    }
    return undefined;
  }

  // content.js asks about one <video> at a time and tags it with the request id.
  // Instagram and Threads render the <video> with React; Facebook creates it outside
  // React, so there the answer is empty and content.js uses the ids in the markup.
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.[FLAG] !== 'find-media-id') return;
    const { requestId } = event.data;
    const video = document.querySelector(`video[data-video-grab-request="${CSS.escape(requestId)}"]`);
    window.postMessage({ [FLAG]: 'media-id', requestId, mediaId: video ? reactVideoFBID(video) : undefined }, location.origin);
  });

  const scannedScripts = new WeakSet();

  function scanJsonScript(script) {
    if (scannedScripts.has(script) || script.type !== 'application/json') return;
    scannedScripts.add(script);
    inspectText(script.textContent);
  }

  // The first page load ships its data inside <script type="application/json"> tags.
  // Scan only after parsing ends, since a script still being parsed may hold partial text.
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('script[type="application/json"]').forEach(scanJsonScript);
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeName === 'SCRIPT') scanJsonScript(node);
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  });
})();
