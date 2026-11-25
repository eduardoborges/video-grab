const FLAG = '__videoGrab';
const isTopFrame = window === window.top;
const isInstagram = /(^|\.)instagram\.com$/.test(location.hostname);
const isFacebook = /(^|\.)facebook\.com$/.test(location.hostname);
const catalog = new Map();
const pendingLookups = new Map();

const isStoryPage = () => location.pathname.startsWith('/stories/');

const isDirectUrl = (value) => typeof value === 'string' && /^https?:\/\//.test(value);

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
    changed.push(merged);
  }
  if (changed.length) send({ type: 'add', items: changed });
}

// Plain <video> tags on any site.
function addVideoElement(video) {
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

if (isTopFrame && (isInstagram || isFacebook)) {
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const { [FLAG]: kind, items, requestId } = event.data ?? {};
    if (kind === 'videos') addItems(items);
    if (kind === 'on-screen') pendingLookups.get(requestId)?.(event.data);
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'current-story') return false;
    findCurrentStory().then(sendResponse);
    return true;
  });

  setupStoryButton();
}

// Only page-hook.js, in the page's own context, can read React props.
function askPageForMediaOnScreen() {
  return new Promise((resolve) => {
    const requestId = crypto.randomUUID();
    const timer = setTimeout(() => finish(null), 1000);
    function finish(answer) {
      clearTimeout(timer);
      pendingLookups.delete(requestId);
      resolve(answer);
    }
    pendingLookups.set(requestId, finish);
    window.postMessage({ [FLAG]: 'find-on-screen', requestId }, location.origin);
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
  const cardId = new URLSearchParams(location.search).get('card_id') ?? location.pathname.match(/^\/stories\/[^/]+\/([^/]+)/)?.[1];
  return cardId && findFacebookCard(decodeURIComponent(cardId));
}

async function findCurrentStory() {
  if (!isStoryPage()) return null;
  const platform = isInstagram ? 'instagram' : 'facebook';
  const onScreen = await askPageForMediaOnScreen();
  const item =
    (onScreen?.mediaId && catalog.get(`${platform}:${onScreen.mediaId}`)) ||
    findFacebookCard(onScreen?.cardId) ||
    findStoryFromUrl();
  if (item) return { item };
  if (onScreen && !onScreen.hasVideo) return { error: 'Este story é foto, não tem vídeo.' };
  return { error: 'Não achei o link deste vídeo. Recarregue a página com o story aberto.' };
}

function visibleArea(element) {
  const rect = element.getBoundingClientRect();
  const width = Math.min(rect.right, innerWidth) - Math.max(rect.left, 0);
  const height = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0);
  return width > 0 && height > 0 ? width * height : 0;
}

// Same rule as page-hook.js: the viewer keeps the next story preloaded in a hidden <video>.
function videoOnScreen() {
  return [...document.querySelectorAll('video')]
    .filter((video) => visibleArea(video) > 0)
    .sort((a, b) => a.paused - b.paused || visibleArea(b) - visibleArea(a))[0];
}

function setupStoryButton() {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    button {
      position: fixed; z-index: 2147483647;
      padding: 12px 18px; border: 0; border-radius: 999px;
      font: 700 15px/1 system-ui, sans-serif; color: #fff; white-space: nowrap;
      background: linear-gradient(135deg, #f58529, #dd2a7b 55%, #515bd4);
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
      cursor: pointer;
    }
    button:hover { filter: brightness(1.12); }
    button[data-state="error"] { background: #b3261e; }
    button[data-state="done"] { background: #1b7f3b; }
  `);
  shadow.adoptedStyleSheets = [sheet];

  const button = document.createElement('button');
  const idleLabel = '⬇ Baixar';
  button.textContent = idleLabel;
  shadow.append(button);

  let resetTimer;
  function flash(state, label) {
    clearTimeout(resetTimer);
    button.dataset.state = state;
    button.textContent = label;
    resetTimer = setTimeout(() => {
      delete button.dataset.state;
      button.textContent = idleLabel;
    }, 3000);
  }

  button.addEventListener('click', async (event) => {
    event.stopPropagation();
    const current = await findCurrentStory();
    if (!current?.item) {
      flash('error', current?.error ?? 'Abra um story primeiro.');
      return;
    }
    const result = await send({ type: 'download', item: current.item });
    if (result?.error) flash('error', `Falhou: ${result.error}`);
    else flash('done', '✓ Download iniciado');
  });

  // Sits beside the story video's top right corner, or inside it when the window is narrow.
  // Photo stories have no <video>, so the button hides there.
  function placeButton() {
    const video = isStoryPage() ? videoOnScreen() : undefined;
    if (!video) {
      host.remove();
      return;
    }
    if (!host.isConnected) document.documentElement.append(host);
    const rect = video.getBoundingClientRect();
    const gap = 12;
    const fitsOutside = innerWidth - rect.right >= button.offsetWidth + gap * 2;
    button.style.left = `${fitsOutside ? rect.right + gap : rect.right - button.offsetWidth - gap}px`;
    button.style.top = `${fitsOutside ? Math.max(rect.top, gap) : rect.top + 64}px`;
  }

  // Both sites are SPAs that swap stories without reloading, so keep checking.
  setInterval(placeButton, 250);
}
