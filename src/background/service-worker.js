/* global chrome, importScripts, MediaCatcherUtils */
importScripts('/src/shared/media-utils.js');

const {
  classifyMedia,
  normalizeUrl,
  normalizeMimeType,
  sanitizeFilename,
  mergeMediaItems
} = MediaCatcherUtils;

const MAX_ITEMS_PER_TAB = 500;
const DEFAULT_SETTINGS = {
  hoverOverlayEnabled: true,
  minImageSize: 64,
  downloadSubfolder: 'MediaCatcher'
};

// In-memory serialized queue per tab to avoid race conditions on concurrent network events
const tabQueues = new Map();
const tabMemoryCache = new Map();

function getStorageKey(tabId) {
  return `tab_media_${tabId}`;
}

function enqueueTabTask(tabId, fn) {
  const prev = tabQueues.get(tabId) || Promise.resolve();
  const next = prev.then(fn).catch((err) => {
    console.warn('[MediaCatcher] Tab queue error:', err);
  });
  tabQueues.set(tabId, next);
  return next;
}

async function getTabMedia(tabId) {
  if (tabMemoryCache.has(tabId)) {
    return tabMemoryCache.get(tabId);
  }
  const key = getStorageKey(tabId);
  const stored = await chrome.storage.session.get(key);
  const items = Array.isArray(stored[key]) ? stored[key] : [];
  tabMemoryCache.set(tabId, items);
  return items;
}

async function setTabMedia(tabId, items) {
  const trimmed = items.slice(-MAX_ITEMS_PER_TAB);
  tabMemoryCache.set(tabId, trimmed);
  const key = getStorageKey(tabId);
  await chrome.storage.session.set({ [key]: trimmed });
  await updateBadgeForTab(tabId, trimmed.length);
}

async function updateBadgeForTab(tabId, count) {
  if (tabId < 0) return;
  try {
    const text = count > 0 ? (count > 99 ? '99+' : String(count)) : '';
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#6366f1' });
  } catch {
    // Tab may already be closed
  }
}

function parseHeaders(responseHeaders = []) {
  let contentType = '';
  let contentLength = 0;
  let contentDisposition = '';

  for (const h of responseHeaders) {
    const name = (h.name || '').toLowerCase();
    const val = h.value || '';
    if (name === 'content-type') {
      contentType = normalizeMimeType(val);
    } else if (name === 'content-length') {
      const parsed = parseInt(val, 10);
      if (Number.isFinite(parsed) && parsed > contentLength) {
        contentLength = parsed;
      }
    } else if (name === 'content-range') {
      // Example: "bytes 0-1048575/5242880"
      const slashIdx = val.lastIndexOf('/');
      if (slashIdx !== -1) {
        const total = parseInt(val.slice(slashIdx + 1), 10);
        if (Number.isFinite(total) && total > contentLength) {
          contentLength = total;
        }
      }
    } else if (name === 'content-disposition') {
      contentDisposition = val;
    }
  }

  return { contentType, contentLength, contentDisposition };
}

function extractFilenameFromDisposition(disposition) {
  if (!disposition) return '';
  const utf8Match = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition);
  if (utf8Match) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      return utf8Match[1].trim();
    }
  }
  const plainMatch = /filename\s*=\s*("?)([^";]+)\1/i.exec(disposition);
  return plainMatch ? plainMatch[2].trim() : '';
}

// Clear per-tab network cache when main frame navigates to a new URL
chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId < 0 || details.type !== 'main_frame') return;
    enqueueTabTask(details.tabId, async () => {
      tabMemoryCache.set(details.tabId, []);
      await chrome.storage.session.remove(getStorageKey(details.tabId));
      await updateBadgeForTab(details.tabId, 0);
    });
  },
  { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] }
);

// Sniff media responses (images and non-DRM progressive videos)
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return;
    if (details.statusCode < 200 || details.statusCode >= 400) return;

    const cleanUrl = normalizeUrl(details.url);
    if (!cleanUrl) return;

    const { contentType, contentLength, contentDisposition } = parseHeaders(details.responseHeaders);
    const hint = details.type === 'image' ? 'image' : (details.type === 'media' ? 'video' : '');
    const mediaType = classifyMedia(cleanUrl, contentType, hint);
    if (!mediaType) return;

    // Ignore tiny 1x1 tracking pixels when Content-Length is known and < 150 bytes for images
    if (mediaType === 'image' && contentLength > 0 && contentLength < 150 && !contentType.includes('svg')) {
      return;
    }

    const titleFromDisposition = extractFilenameFromDisposition(contentDisposition);
    const newItem = {
      url: cleanUrl,
      type: mediaType,
      mimeType: contentType,
      sizeBytes: contentLength,
      width: 0,
      height: 0,
      title: titleFromDisposition,
      source: 'network',
      timestamp: Date.now()
    };

    enqueueTabTask(details.tabId, async () => {
      const current = await getTabMedia(details.tabId);
      const merged = mergeMediaItems([...current, newItem]);
      await setTabMedia(details.tabId, merged);
    });
  },
  { urls: ['http://*/*', 'https://*/*'] },
  ['responseHeaders']
);

chrome.tabs.onRemoved.addListener((tabId) => {
  tabMemoryCache.delete(tabId);
  tabQueues.delete(tabId);
  chrome.storage.session.remove(getStorageKey(tabId)).catch(() => {});
});

// Initialize default settings and context menus on install/update
chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  const toSet = {};
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (existing[k] === undefined) toSet[k] = v;
  }
  if (Object.keys(toSet).length > 0) {
    await chrome.storage.local.set(toSet);
  }

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'mediacatcher-download-image',
      title: 'Pobierz zdjęcie (MediaCatcher)',
      contexts: ['image']
    });
    chrome.contextMenus.create({
      id: 'mediacatcher-download-video',
      title: 'Pobierz wideo (MediaCatcher)',
      contexts: ['video']
    });
  });
});

async function triggerDownload(url, options = {}) {
  const normalized = normalizeUrl(url, null, { allowData: true });
  if (!normalized) {
    throw new Error('Nieobsługiwany lub chroniony URL (np. blob/DRM).');
  }

  const settings = await chrome.storage.local.get(DEFAULT_SETTINGS);
  const subfolder = (settings.downloadSubfolder || '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .trim();

  const baseFilename = sanitizeFilename(
    normalized,
    options.mimeType || '',
    options.title || '',
    options.index || 0
  );

  const finalFilename = subfolder ? `${subfolder}/${baseFilename}` : baseFilename;

  return chrome.downloads.download({
    url: normalized,
    filename: finalFilename,
    conflictAction: 'uniquify',
    saveAs: Boolean(options.saveAs)
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (
    info.menuItemId !== 'mediacatcher-download-image' &&
    info.menuItemId !== 'mediacatcher-download-video'
  ) {
    return;
  }

  const candidateUrl = info.srcUrl;
  if (candidateUrl && !candidateUrl.startsWith('blob:') && !candidateUrl.startsWith('mediastream:')) {
    try {
      await triggerDownload(candidateUrl, {
        title: tab?.title || ''
      });
      return;
    } catch (err) {
      console.warn('[MediaCatcher] Direct contextMenu download failed:', err);
    }
  }

  // Fallback: if the video tag used blob:, check network-captured videos for this tab
  if (tab?.id >= 0) {
    const items = await getTabMedia(tab.id);
    const videos = items.filter((item) => item.type === 'video');
    if (videos.length > 0) {
      const latest = videos[videos.length - 1];
      await triggerDownload(latest.url, { mimeType: latest.mimeType, title: latest.title });
    }
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === 'GET_NETWORK_MEDIA') {
    const tabId = message.tabId;
    enqueueTabTask(tabId, async () => {
      const items = await getTabMedia(tabId);
      sendResponse({ ok: true, items });
    });
    return true;
  }

  if (message.type === 'CLEAR_TAB_MEDIA') {
    const tabId = message.tabId;
    enqueueTabTask(tabId, async () => {
      tabMemoryCache.set(tabId, []);
      await chrome.storage.session.remove(getStorageKey(tabId));
      await updateBadgeForTab(tabId, 0);
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message.type === 'UPDATE_BADGE') {
    const tabId = message.tabId ?? sender?.tab?.id;
    if (typeof tabId === 'number' && tabId >= 0) {
      updateBadgeForTab(tabId, message.count || 0).then(() => sendResponse({ ok: true }));
      return true;
    }
    sendResponse({ ok: false });
    return false;
  }

  if (message.type === 'DOWNLOAD_MEDIA') {
    triggerDownload(message.url, {
      mimeType: message.mimeType,
      title: message.title,
      saveAs: message.saveAs,
      index: message.index || 0
    })
      .then((downloadId) => sendResponse({ ok: true, downloadId }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'DOWNLOAD_BATCH') {
    const items = Array.isArray(message.items) ? message.items : [];
    (async () => {
      let successCount = 0;
      const errors = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        try {
          await triggerDownload(item.url, {
            mimeType: item.mimeType,
            title: item.title,
            index: i + 1
          });
          successCount++;
        } catch (err) {
          errors.push({ url: item.url, error: err.message });
        }
      }
      sendResponse({ ok: true, successCount, errors });
    })();
    return true;
  }

  return false;
});
