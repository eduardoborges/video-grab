const MAX_ITEMS_PER_TAB = 200;
const DIRECT_VIDEO_TYPE = /^video\/(?:mp4|webm|ogg|quicktime|x-matroska|x-m4v)\b/i;
// page-hook.js covers Instagram, Facebook and Threads. Their CDN requests, like YouTube's,
// are DASH tracks with only audio or only video.
const IGNORED_HOSTS = /(?:^|\.)(?:fbcdn\.net|cdninstagram\.com|googlevideo\.com)$/;
const SEGMENT_PARAMS = ['bytestart', 'byteend', 'range'];
const SEGMENT_PATH = /\.(?:m4s|ts)$/i;

const storageKey = (tabId) => `tab:${tabId}`;

// Every write is read-modify-write on chrome.storage.session, so run them one at a time.
let queue = Promise.resolve();
function serially(task) {
  const run = queue.then(task);
  queue = run.catch((error) => console.error(error));
  return run;
}

async function getItems(tabId) {
  const key = storageKey(tabId);
  return (await chrome.storage.session.get(key))[key] ?? [];
}

async function updateBadge(tabId, count) {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#dd2a7b' });
    await chrome.action.setBadgeText({ tabId, text: count ? String(count) : '' });
  } catch {
    // The tab is already gone.
  }
}

function withoutEmpty(item) {
  return Object.fromEntries(Object.entries(item).filter(([, value]) => value != null));
}

function addItems(tabId, items) {
  return serially(async () => {
    const byKey = new Map((await getItems(tabId)).map((item) => [item.key, item]));
    for (const item of items) {
      const merged = { ...byKey.get(item.key), ...withoutEmpty(item) };
      // Delete first so the newest item ends up last.
      byKey.delete(item.key);
      byKey.set(item.key, merged);
    }
    const all = [...byKey.values()].slice(-MAX_ITEMS_PER_TAB);
    await chrome.storage.session.set({ [storageKey(tabId)]: all });
    await updateBadge(tabId, all.length);
  });
}

function clearTab(tabId) {
  return serially(async () => {
    await chrome.storage.session.remove(storageKey(tabId));
    await updateBadge(tabId, 0);
  });
}

function sanitize(name) {
  return name.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(-180);
}

function filenameFor(item) {
  const path = new URL(item.url).pathname;
  const isImage = item.type === 'image';
  const extension = path.match(/\.(mp4|webm|mov|m4v|ogv|mkv|jpe?g|png|webp|heic)$/i)?.[1].toLowerCase() ?? (isImage ? 'jpg' : 'mp4');
  if (item.platform === 'web') {
    const base = path.split('/').pop().replace(/\.[^.]*$/, '') || 'video';
    return sanitize(`${base}.${extension}`);
  }
  return sanitize(`${item.platform}_${item.username ?? (isImage ? 'foto' : 'video')}_${item.id}.${extension}`);
}

async function download(item) {
  if (!/^https?:\/\//.test(item?.url ?? '')) throw new Error('URL inválida');
  const filename = filenameFor(item);
  // Safari has no downloads API. There the app that ships the extension saves the
  // file (safari/Video Grab Extension/SafariWebExtensionHandler.swift).
  if (!chrome.downloads?.download) {
    const reply = await chrome.runtime.sendNativeMessage('com.eduardoborges.videograb', { type: 'download', url: item.url, filename });
    if (!reply || reply.error) throw new Error(reply?.error ?? 'O app do Safari não respondeu');
    return { file: reply.file };
  }
  const downloadId = await chrome.downloads.download({ url: item.url, filename, conflictAction: 'uniquify' });
  return { downloadId };
}

const handlers = {
  reset: (_message, sender) => (sender.frameId === 0 ? clearTab(sender.tab.id) : undefined),
  add: (message, sender) => addItems(sender.tab.id, message.items),
  list: (message) => serially(() => getItems(message.tabId)),
  download: (message) => download(message.item),
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = handlers[message?.type];
  if (!handler) return false;
  Promise.resolve(handler(message, sender)).then(sendResponse, (error) => sendResponse({ error: error?.message ?? String(error) }));
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(storageKey(tabId)));

function headerValue(headers, name) {
  return headers?.find((header) => header.name.toLowerCase() === name)?.value ?? '';
}

function totalSize(headers) {
  const range = headerValue(headers, 'content-range').match(/\/(\d+)$/);
  const length = range?.[1] ?? headerValue(headers, 'content-length');
  return length ? Number(length) : undefined;
}

// Catches video files that a page loads without a plain <video src>, e.g. through a JS player.
// Apple's docs say Safari ignores the extra options of webRequest events, so in Safari
// this never sees the headers. The try keeps an error here from stopping the rest of the script.
try {
  chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0 || details.statusCode >= 400) return;
    if (!DIRECT_VIDEO_TYPE.test(headerValue(details.responseHeaders, 'content-type'))) return;
    const url = new URL(details.url);
    if (IGNORED_HOSTS.test(url.hostname) || SEGMENT_PATH.test(url.pathname)) return;
    if (SEGMENT_PARAMS.some((param) => url.searchParams.has(param))) return;
    addItems(details.tabId, [
      {
        key: `web:${details.url}`,
        platform: 'web',
        id: details.url,
        url: details.url,
        size: totalSize(details.responseHeaders),
        foundAt: Date.now(),
      },
    ]);
  },
  { urls: ['<all_urls>'], types: ['media', 'xmlhttprequest'] },
  ['responseHeaders'],
);
} catch (error) {
  console.warn('webRequest indisponível:', error);
}
