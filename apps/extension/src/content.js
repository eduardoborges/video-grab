const FLAG = '__videoGrab';
const isTopFrame = window === window.top;
const isInstagram = /(^|\.)instagram\.com$/.test(location.hostname);
const isFacebook = /(^|\.)facebook\.com$/.test(location.hostname);
const isThreads = /(^|\.)threads\.(com|net)$/.test(location.hostname);
const metaPlatform = isInstagram ? 'instagram' : isFacebook ? 'facebook' : isThreads ? 'threads' : undefined;
const catalog = new Map();
const imagesByFile = new Map();
const pendingLookups = new Map();

const isStoryPage = () => location.pathname.startsWith('/stories/');
const isReelPage = () => !isThreads && /^\/reels?\//.test(location.pathname);
// Pages where one video fills the screen, plus Threads, whose feed plays one at a
// time. The popup shows that video on top.
const watchesScreen = () => isThreads || isStoryPage() || isReelPage();
// What the popup calls it: "story", "post" or "reel".
const screenKind = () => (isStoryPage() ? 'story' : isThreads ? 'post' : 'reel');

const ICON_PATHS = {
  idle: 'M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19.5h14',
  done: 'm5 12.5 4.5 4.5L19 7.5',
  error: 'M12 7v6.5m0 3.5v.01',
};
// Photos and videos at least this big are content; avatars and icons are smaller.
const MIN_MEDIA_SIZE = 150;
// The area each download button saves from: a post, a reel or the story viewer.
const scopes = new WeakMap();

const isDirectUrl = (value) => typeof value === 'string' && /^https?:\/\//.test(value);

function fileName(url) {
  try {
    return new URL(url, location.href).pathname.split('/').pop();
  } catch {
    return '';
  }
}

function send(message) {
  try {
    return chrome.runtime.sendMessage(message).catch(() => undefined);
  } catch {
    // The extension was reloaded and this old copy of the script lost its connection.
    return Promise.resolve(undefined);
  }
}

function withoutEmpty(item) {
  return Object.fromEntries(Object.entries(item).filter(([, value]) => value != null));
}

function mergeItems(previous, next) {
  if (!previous) return next;
  const keepPreviousUrl = previous.quality === 'HD' && next.quality !== 'HD';
  return {
    ...previous,
    ...withoutEmpty(next),
    url: keepPreviousUrl ? previous.url : next.url,
    quality: keepPreviousUrl ? previous.quality : next.quality ?? previous.quality,
    ancestorIds: [...new Set([...(previous.ancestorIds ?? []), ...(next.ancestorIds ?? [])])],
  };
}

function addItems(items) {
  const changed = [];
  for (const item of items) {
    if (!isDirectUrl(item?.url)) continue;
    const key = `${item.platform}:${item.id}`;
    const merged = mergeItems(catalog.get(key), { ...item, key, foundAt: Date.now() });
    catalog.set(key, merged);
    // Photos only reach the download button; the popup lists videos.
    if (merged.type === 'image') imagesByFile.set(fileName(merged.url), merged);
    else changed.push(merged);
  }
  if (changed.length) send({ type: 'add', items: changed });
}

// Plain <video> tags on any site. Threads plays the MP4 straight from src, and
// page-hook.js already lists it with its author, so it would show up twice.
function addVideoElement(video) {
  if (isTopFrame && isThreads) return;
  const sources = [video.currentSrc, video.src, ...Array.from(video.querySelectorAll('source'), (s) => s.src)];
  const urls = [...new Set(sources.filter(isDirectUrl))];
  addItems(urls.map((url) => ({ platform: 'web', id: url, url, thumb: video.poster || undefined, title: document.title })));
}

document.addEventListener(
  'loadstart',
  (event) => {
    if (event.target instanceof HTMLVideoElement) addVideoElement(event.target);
  },
  true,
);
document.addEventListener('DOMContentLoaded', () => document.querySelectorAll('video').forEach(addVideoElement));

if (isTopFrame) send({ type: 'reset' });

if (isTopFrame && metaPlatform) {
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const { [FLAG]: kind, items, requestId, mediaId } = event.data ?? {};
    if (kind === 'media') addItems(items);
    if (kind === 'media-id') pendingLookups.get(requestId)?.(mediaId);
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'current-video') return false;
    findCurrentVideo().then(sendResponse);
    return true;
  });

  setupDownloadButtons();
}

// Only page-hook.js, in the page's own context, can read React props. The request
// id goes on the <video> itself so page-hook.js knows which one to read.
function askPageForMediaId(video) {
  return new Promise((resolve) => {
    const requestId = crypto.randomUUID();
    const timer = setTimeout(() => finish(undefined), 1000);
    function finish(mediaId) {
      clearTimeout(timer);
      pendingLookups.delete(requestId);
      video.removeAttribute('data-video-grab-request');
      resolve(mediaId);
    }
    pendingLookups.set(requestId, finish);
    video.setAttribute('data-video-grab-request', requestId);
    window.postMessage({ [FLAG]: 'find-media-id', requestId }, location.origin);
  });
}

function findFacebookCard(cardId) {
  if (!cardId) return undefined;
  return [...catalog.values()].find((item) => item.platform === 'facebook' && item.ancestorIds?.includes(cardId));
}

// Fallback for when the page markup changes: story URLs often carry the media id
// (Instagram) or the story card id (Facebook).
function findStoryFromUrl() {
  if (isInstagram) {
    const mediaId = location.pathname.match(/^\/stories\/(?!highlights\/)[^/]+\/(\d+)/)?.[1];
    return mediaId && catalog.get(`instagram:${mediaId}`);
  }
  if (isFacebook) {
    const cardId = new URLSearchParams(location.search).get('card_id') ?? location.pathname.match(/^\/stories\/[^/]+\/([^/]+)/)?.[1];
    return cardId && findFacebookCard(decodeURIComponent(cardId));
  }
  return undefined;
}

// Instagram and Threads keep the media id in the player's React props. Facebook
// reels put it in data-video-id; a Facebook story card has a data-id that also
// shows up in the JSON above the video.
async function findVideoItem(video) {
  const mediaId = await askPageForMediaId(video);
  const reelId = isFacebook ? video.closest('[data-video-id]')?.dataset.videoId : undefined;
  return (
    (mediaId && catalog.get(`${metaPlatform}:${mediaId}`)) ||
    (reelId && catalog.get(`facebook:${reelId}`)) ||
    findFacebookCard(video.closest('[data-id]')?.dataset.id) ||
    (isStoryPage() ? findStoryFromUrl() : undefined)
  );
}

function largestSource(img) {
  const candidates = img.srcset
    .split(',')
    .map((entry) => entry.trim().split(/\s+/))
    .filter(([url]) => url)
    .map(([url, size]) => ({ url: new URL(url, location.href).href, width: parseFloat(size) || 0 }));
  return candidates.sort((a, b) => b.width - a.width)[0]?.url ?? img.currentSrc ?? img.src;
}

// Every size of an Instagram or Threads photo shares one file name, which leads
// to the JSON entry with the largest size. Anything else gets the largest size
// the <img> itself offers.
function findImageItem(img) {
  const url = largestSource(img);
  const file = fileName(url);
  return imagesByFile.get(file) ?? { platform: metaPlatform, type: 'image', id: file.replace(/\.\w+$/, ''), url };
}

async function findCurrentVideo() {
  if (!watchesScreen()) return null;
  const kind = screenKind();
  const video = bestMedia(document.querySelectorAll('video'));
  if (!video) return kind === 'story' ? { kind, error: 'This story is a photo. Download it with the button on the story.' } : null;
  const item = await findVideoItem(video);
  if (item) return { kind, item };
  return { kind, error: `Couldn't find this video's link. Reload the page with the ${kind} open.` };
}

async function downloadMedia(media) {
  const item = media instanceof HTMLVideoElement ? await findVideoItem(media) : media && findImageItem(media);
  if (!item) return { error: "Couldn't find this video's link. Reload the page and try again." };
  const result = await send({ type: 'download', item });
  return result?.error ? { error: `Falhou: ${result.error}` } : {};
}

function visibleArea(element) {
  const rect = element.getBoundingClientRect();
  const width = Math.min(rect.right, innerWidth) - Math.max(rect.left, 0);
  const height = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0);
  return width > 0 && height > 0 ? width * height : 0;
}

// Like visibleArea, but also cut by the boxes that clip their content: a carousel
// keeps its other slides right beside the one on screen.
function clippedArea(element) {
  let { left, top, right, bottom } = element.getBoundingClientRect();
  for (let box = element.parentElement; box && box !== document.body; box = box.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(box);
    if (overflowX === 'visible' && overflowY === 'visible') continue;
    const clip = box.getBoundingClientRect();
    left = Math.max(left, clip.left);
    top = Math.max(top, clip.top);
    right = Math.min(right, clip.right);
    bottom = Math.min(bottom, clip.bottom);
  }
  const width = Math.min(right, innerWidth) - Math.max(left, 0);
  const height = Math.min(bottom, innerHeight) - Math.max(top, 0);
  return width > 0 && height > 0 ? width * height : 0;
}

const isPlaying = (media) => media instanceof HTMLVideoElement && !media.paused;

// Picks what's on screen, preferring a playing video over a bigger still one.
// The story viewer also keeps the next video loaded in a hidden <video>.
function bestMedia(elements) {
  return [...elements]
    .map((media) => ({ media, area: clippedArea(media) }))
    .filter(({ area }) => area > 0)
    .sort((a, b) => isPlaying(b.media) - isPlaying(a.media) || b.area - a.area)[0]?.media;
}

function sharedArea(a, b) {
  const ra = a.getBoundingClientRect();
  const rb = b.getBoundingClientRect();
  const width = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
  const height = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
  return width > 0 && height > 0 ? width * height : 0;
}

// What a bar button saves: everything mostly on screen in its area. A Threads
// carousel shows several items side by side and saves them all; an Instagram one
// shows a single slide. An image lying over a video is that video's cover and is skipped.
function mediaToSave(elements) {
  const videos = elements.filter((media) => media instanceof HTMLVideoElement);
  const content = elements.filter((media) => {
    if (media instanceof HTMLVideoElement) return true;
    const { width, height } = media.getBoundingClientRect();
    return !videos.some((video) => sharedArea(media, video) > width * height * 0.5);
  });
  const mostlyShown = content.filter((media) => {
    const { width, height } = media.getBoundingClientRect();
    return clippedArea(media) >= width * height * 0.5;
  });
  return mostlyShown.length ? mostlyShown : [bestMedia(content)].filter(Boolean);
}

function mediaIn(root) {
  return [...root.querySelectorAll('video, img')].filter((media) => {
    const { width, height } = media.getBoundingClientRect();
    return width >= MIN_MEDIA_SIZE && height >= MIN_MEDIA_SIZE;
  });
}

function commonParent(elements) {
  let parent = elements[0]?.parentElement;
  while (parent && !elements.every((element) => parent.contains(element))) parent = parent.parentElement;
  return parent;
}

// The icons the sites draw on their like, comment and share buttons: an <svg>
// from 18 to 32 px inside a button. Icons parked off the side of the screen
// belong to hidden menus.
function iconButtons() {
  const icons = new Map();
  for (const svg of document.querySelectorAll('svg')) {
    const button = svg.closest('[role="button"], button');
    if (!button || icons.has(button) || button.closest('[data-video-grab-button]')) continue;
    const rect = svg.getBoundingClientRect();
    if (rect.width >= 18 && rect.width <= 32 && rect.left >= 0 && rect.right <= innerWidth) icons.set(button, rect);
  }
  return [...icons].map(([button, rect]) => ({ button, rect }));
}

// The lower middle value, so one wide gap among two steps doesn't pass for the usual spacing.
const median = (numbers) => [...numbers].sort((a, b) => a - b)[Math.floor((numbers.length - 1) / 2)];

// Icons lined up on a row (Threads and Instagram posts) or a column (reels), in
// groups with even spacing. A wider gap starts a new group: Instagram keeps Save
// away from like, comment and share. Some posts only have like and comment, so
// two icons are enough.
function iconGroups(icons, direction) {
  const isRow = direction === 'row';
  const across = ({ rect }) => (isRow ? rect.top + rect.height / 2 : rect.left + rect.width / 2);
  const along = ({ rect }) => (isRow ? rect.left : rect.top);
  const lines = [];
  for (const icon of [...icons].sort((a, b) => across(a) - across(b))) {
    const line = lines.at(-1);
    if (line && across(icon) - across(line[0]) <= 3) line.push(icon);
    else lines.push([icon]);
  }
  const groups = [];
  for (const line of lines.filter((line) => line.length >= 2)) {
    line.sort((a, b) => along(a) - along(b));
    const steps = line.slice(1).map((icon, i) => along(icon) - along(line[i]));
    const usual = median(steps);
    let group = [line[0]];
    steps.forEach((step, i) => {
      if (step > usual * 1.5 || step > 120) {
        groups.push(group);
        group = [];
      }
      group.push(line[i + 1]);
    });
    groups.push(group);
  }
  return groups.filter((group) => group.length >= 2).map((icons) => ({ icons, direction }));
}

function gapBetween(a, b) {
  const x = Math.max(a.left - b.right, b.left - a.right, 0);
  const y = Math.max(a.top - b.bottom, b.top - a.bottom, 0);
  return Math.hypot(x, y);
}

// A bar belongs to the media it sits next to, in the closest box that holds both,
// as long as that box holds no other bar and isn't a whole feed. That keeps out
// the site's menus and the bars of text-only posts. A fixed layer with no media,
// like Instagram's messages popup, floats over the feed and only looks near it.
function mediaScope(row, otherRows, media) {
  for (let box = row.parentElement; box && box !== document.body; box = box.parentElement) {
    if (otherRows.some((other) => box.contains(other))) return undefined;
    const inside = media.filter((element) => box.contains(element));
    if (!inside.length && getComputedStyle(box).position === 'fixed') return undefined;
    if (!inside.length) continue;
    const rowRect = row.getBoundingClientRect();
    const isNear = inside.some((element) => gapBetween(rowRect, element.getBoundingClientRect()) <= 200);
    return isNear && box.getBoundingClientRect().height <= innerHeight * 2 ? box : undefined;
  }
  return undefined;
}

// The download button goes after the last icon of a row (after share), and in a
// column before the last icon, which opens more options.
// A group whose box holds another bar is not a bar: in the Instagram post modal,
// like and the comment box's emoji icon line up as a column around the real row.
function actionBars(media) {
  const icons = iconButtons();
  const found = [...iconGroups(icons, 'row'), ...iconGroups(icons, 'column')].map((group) => ({
    ...group,
    row: commonParent(group.icons.map(({ button }) => button)),
  }));
  const groups = found.filter(({ row }) => !found.some((other) => other.row !== row && row?.contains(other.row)));
  const rows = groups.map(({ row }) => row);
  return groups.flatMap(({ icons, direction }, i) => {
    const row = rows[i];
    if (!row?.getBoundingClientRect().height) return [];
    const scope = mediaScope(row, rows.filter((other) => other !== row && !row.contains(other)), media);
    if (!scope) return [];
    const anchor = icons.at(direction === 'row' ? -1 : -2).button;
    const template = [...row.children].find((child) => child.contains(anchor));
    if (!template) return [];
    // Instagram puts each count next to its icon, so the button goes after the count.
    let after = template;
    while (after.nextElementSibling && !after.nextElementSibling.querySelector('svg')) after = after.nextElementSibling;
    return [{ row, template, after, scope }];
  });
}

// The Instagram story viewer has only two icons, like and share, along the
// bottom of the story, and its top has pause, mute and more options in a row.
function instagramStoryBars(media) {
  const story = media.filter((element) => visibleArea(element) > 0).sort((a, b) => visibleArea(b) - visibleArea(a))[0];
  if (!story) return [];
  const rect = story.getBoundingClientRect();
  const buttons = iconButtons()
    .filter(({ rect: r }) => r.top >= rect.bottom - 100 && r.bottom <= rect.bottom && r.left >= rect.left && r.right <= rect.right)
    .map(({ button }) => button);
  const row = buttons.length >= 2 && commonParent(buttons);
  const last = row?.lastElementChild;
  return last ? [{ row, template: last, after: last, scope: commonParent([row, story]) }] : [];
}

function setIcon(svg, state) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICON_PATHS[state]);
  for (const [name, value] of Object.entries({ fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) {
    path.setAttribute(name, value);
  }
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.replaceChildren(path);
}

function setupDownloadButtons() {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    button {
      position: fixed; z-index: 2147483647;
      display: flex; align-items: center; justify-content: center;
      width: 28px; height: 28px; padding: 0; border: 0; border-radius: 999px;
      color: #fff; background: rgba(0, 0, 0, 0.45); backdrop-filter: blur(8px);
      opacity: 0.7; cursor: pointer;
      transition: opacity 0.15s, background-color 0.15s;
    }
    button:hover { opacity: 1; background: rgba(0, 0, 0, 0.7); }
    [hidden] { display: none !important; }
    svg { width: 15px; height: 15px; }
    p {
      position: fixed; z-index: 2147483647; margin: 0; max-width: 280px;
      padding: 7px 10px; border-radius: 8px;
      font: 500 12px/1.3 system-ui, sans-serif; color: #fff; background: rgba(0, 0, 0, 0.8);
      pointer-events: none;
    }
  `);
  shadow.adoptedStyleSheets = [sheet];

  const floating = document.createElement('button');
  const floatingIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  setIcon(floatingIcon, 'idle');
  floating.append(floatingIcon);
  floating.title = floating.ariaLabel = 'Download';
  floating.hidden = true;
  const note = document.createElement('p');
  note.hidden = true;
  shadow.append(floating, note);

  let noteTimer;
  function showNote(anchor, text) {
    clearTimeout(noteTimer);
    if (!host.isConnected) document.documentElement.append(host);
    note.textContent = text;
    note.hidden = false;
    const rect = anchor.getBoundingClientRect();
    note.style.left = `${Math.max(rect.right - note.offsetWidth, 8)}px`;
    note.style.top = `${Math.max(rect.top - note.offsetHeight - 8, 8)}px`;
    noteTimer = setTimeout(() => (note.hidden = true), 4000);
  }

  // Shows ✓ or ! on the icon for a moment, and the error text next to the button.
  async function runDownload(button, svgs, mediaList) {
    const results = await Promise.all(mediaList.map(downloadMedia));
    const error = mediaList.length ? results.find((result) => result.error)?.error : "Couldn't find a photo or video here.";
    for (const svg of svgs) setIcon(svg, error ? 'error' : 'done');
    if (error) showNote(button, error);
    setTimeout(() => svgs.forEach((svg) => setIcon(svg, 'idle')), 2500);
  }

  // The site's own handlers react to the press (Threads opens the post, the story
  // viewer skips ahead), so the clicks stop here.
  function keepClicksHere(element, onClick) {
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend']) {
      element.addEventListener(type, (event) => event.stopPropagation());
    }
    element.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick();
    });
  }

  // A copy of one of the site's own buttons, so it takes the same size, color and
  // hover. Only the icons stay; counts, labels and ids go. Instagram draws two
  // icons per button and swaps them on hover, so every icon keeps its place.
  function nativeButton(template, scope) {
    if (!template.querySelector('svg')) return undefined;
    const copy = template.cloneNode(true);
    const svgs = [...copy.querySelectorAll('svg')];
    const holdsIcon = (node) => svgs.some((svg) => svg.contains(node) || node.contains(svg));
    const walker = document.createTreeWalker(copy);
    const extras = [];
    while (walker.nextNode()) if (!holdsIcon(walker.currentNode)) extras.push(walker.currentNode);
    for (const node of extras) node.remove();
    for (const element of [copy, ...copy.querySelectorAll('*')]) {
      for (const { name } of [...element.attributes]) {
        if (/^(id|href|title|aria-.*|data-.*)$/.test(name)) element.removeAttribute(name);
      }
    }
    for (const svg of svgs) setIcon(svg, 'idle');
    const button = copy.querySelector('[role="button"], button') ?? copy;
    button.title = button.ariaLabel = 'Download';
    copy.dataset.videoGrabButton = '';
    scopes.set(copy, scope);
    // The media is picked on click: carousels and the story viewer swap it under the same bar.
    keepClicksHere(copy, () => runDownload(button, svgs, mediaToSave(mediaIn(scope))));
    return copy;
  }

  let floatingMedia;
  keepClicksHere(floating, () => runDownload(floating, [floatingIcon], floatingMedia ? [floatingMedia] : []));

  // Sits beside the media's top right corner, or inside it, below the story's
  // header, when the window is narrow.
  function placeFloating(media) {
    floatingMedia = media;
    floating.hidden = !media;
    if (!media) return;
    if (!host.isConnected) document.documentElement.append(host);
    const rect = media.getBoundingClientRect();
    const gap = 12;
    const fitsOutside = innerWidth - rect.right >= floating.offsetWidth + gap * 2;
    floating.style.left = `${fitsOutside ? rect.right + gap : rect.right - floating.offsetWidth - gap}px`;
    floating.style.top = `${fitsOutside ? Math.max(rect.top, gap) : rect.top + 64}px`;
  }

  // Adds a button to every action bar next to media. A button whose area lost its
  // media hides: the story viewer keeps its bar from one story to the next. The
  // floating button only steps in on a story or reel whose bar wasn't found.
  // On Facebook only reels get a bar button: its feed draws like, comment and share
  // as wide text buttons, and its header and video controls would pass for bars.
  function refresh() {
    if (document.hidden) return;
    const media = mediaIn(document);
    const bars = isInstagram && isStoryPage() ? instagramStoryBars(media) : !isFacebook || isReelPage() ? actionBars(media) : [];
    for (const { row, template, after, scope } of bars) {
      if (row.querySelector('[data-video-grab-button]')) continue;
      const button = nativeButton(template, scope);
      if (button) after.after(button);
    }
    let barOnScreen = false;
    for (const button of document.querySelectorAll('[data-video-grab-button]')) {
      const scope = scopes.get(button);
      const hasMedia = !!scope?.isConnected && media.some((element) => scope.contains(element));
      // The site's own classes set display, so the hidden attribute wouldn't stick.
      button.style.display = hasMedia ? '' : 'none';
      if (hasMedia && visibleArea(button) > 0) barOnScreen = true;
    }
    const needsFloating = (isStoryPage() || isReelPage()) && !barOnScreen;
    placeFloating(needsFloating ? bestMedia(media) : undefined);
  }

  // The three sites are SPAs that swap content without reloading, so keep checking.
  // The floating button also has to follow its media while the page scrolls.
  // It starts after load: React hydrates the server's HTML first, and a node added
  // before that makes it throw the page away and render it again.
  addEventListener('load', () => setInterval(refresh, 300), { once: true });
  addEventListener('scroll', () => placeFloating(floatingMedia), { capture: true, passive: true });
}
