const PLATFORM_NAMES = { instagram: 'Instagram', facebook: 'Facebook', threads: 'Threads', web: 'Web' };
const CURRENT_HEADINGS = { story: 'Story aberto', post: 'Vídeo na tela', reel: 'Reel aberto' };

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const items = (await chrome.runtime.sendMessage({ type: 'list', tabId: tab.id })) ?? [];
const current = await chrome.tabs.sendMessage(tab.id, { type: 'current-video' }, { frameId: 0 }).catch(() => null);

function formatSize(bytes) {
  if (!bytes) return null;
  return bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e3)} KB`;
}

function titleFor(item) {
  if (item.platform === 'instagram' || item.platform === 'threads') {
    return item.username ? `@${item.username}` : `Vídeo do ${PLATFORM_NAMES[item.platform]}`;
  }
  if (item.platform === 'facebook') return item.username ?? 'Vídeo do Facebook';
  return new URL(item.url).pathname.split('/').pop() || item.title || new URL(item.url).hostname;
}

function detailFor(item) {
  const resolution = item.width && item.height ? `${item.width}×${item.height}` : item.quality;
  const where = item.platform === 'web' ? new URL(item.url).hostname : PLATFORM_NAMES[item.platform];
  return [where, resolution, formatSize(item.size)].filter(Boolean).join(' · ');
}

function renderRow(item) {
  const row = document.querySelector('#row').content.firstElementChild.cloneNode(true);
  const thumb = row.querySelector('.thumb');
  if (item.thumb) thumb.src = item.thumb;
  thumb.addEventListener('error', () => thumb.removeAttribute('src'));
  row.querySelector('.title').textContent = titleFor(item);
  row.querySelector('.detail').textContent = detailFor(item);
  row.title = item.url;

  const button = row.querySelector('.download');
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = '...';
    const result = await chrome.runtime.sendMessage({ type: 'download', item });
    button.textContent = result?.error ? 'Erro' : 'Salvo';
    if (result?.error) button.title = result.error;
  });
  return row;
}

if (current) {
  document.querySelector('#current').hidden = false;
  document.querySelector('#current-heading').textContent = CURRENT_HEADINGS[current.kind];
  if (current.item) document.querySelector('#current-list').append(renderRow(current.item));
  else Object.assign(document.querySelector('#current-error'), { hidden: false, textContent: current.error });
}

const newestFirst = [...items].reverse();
document.querySelector('#count').textContent = items.length ? `(${items.length})` : '';
document.querySelector('#list').append(...newestFirst.map(renderRow));
document.querySelector('#empty').hidden = items.length > 0;
