/* global chrome, MediaCatcherUtils */
(function () {
  'use strict';

  const {
    getExtensionFromUrl,
    formatBytes,
    mergeMediaItems,
    sanitizeFilename
  } = MediaCatcherUtils;

  const state = {
    tabId: null,
    tabUrl: '',
    allItems: [],
    filteredItems: [],
    selectedUrls: new Set(),
    activeFilter: 'all',
    searchQuery: '',
    hasDrmProtectedVideo: false,
    hasBlobVideo: false,
    settings: {
      hoverOverlayEnabled: true,
      minImageSize: 64,
      downloadSubfolder: 'MediaCatcher'
    }
  };

  const els = {
    pageHost: document.getElementById('pageHost'),
    rescanBtn: document.getElementById('rescanBtn'),
    clearBtn: document.getElementById('clearBtn'),
    settingsBtn: document.getElementById('settingsBtn'),
    settingsPanel: document.getElementById('settingsPanel'),
    hoverToggle: document.getElementById('hoverToggle'),
    minSizeSelect: document.getElementById('minSizeSelect'),
    subfolderInput: document.getElementById('subfolderInput'),
    tabs: Array.from(document.querySelectorAll('.tab')),
    countAll: document.getElementById('countAll'),
    countVideo: document.getElementById('countVideo'),
    countImage: document.getElementById('countImage'),
    searchInput: document.getElementById('searchInput'),
    selectAllCheckbox: document.getElementById('selectAllCheckbox'),
    noticeBanner: document.getElementById('noticeBanner'),
    mediaList: document.getElementById('mediaList'),
    statusText: document.getElementById('statusText'),
    downloadSelectedBtn: document.getElementById('downloadSelectedBtn')
  };

  function setStatus(text) {
    els.statusText.textContent = text;
  }

  function loadSettings() {
    return new Promise((resolve) => {
      chrome.storage.local.get(state.settings, (stored) => {
        state.settings = { ...state.settings, ...stored };
        els.hoverToggle.checked = Boolean(state.settings.hoverOverlayEnabled);
        els.minSizeSelect.value = String(state.settings.minImageSize);
        els.subfolderInput.value = state.settings.downloadSubfolder || '';
        resolve();
      });
    });
  }

  function saveSetting(patch) {
    state.settings = { ...state.settings, ...patch };
    chrome.storage.local.set(patch);
  }

  function isWebTab(url) {
    return typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'));
  }

  async function scanDomWithFallback(tabId) {
    try {
      const response = await chrome.tabs.sendMessage(tabId, { type: 'SCAN_DOM_MEDIA' });
      if (response && response.ok) return response;
    } catch {
      // Content script might not be injected yet (e.g. tab open before extension install)
      try {
        await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          files: ['src/shared/media-utils.js', 'src/content/content.js']
        });
        const response = await chrome.tabs.sendMessage(tabId, { type: 'SCAN_DOM_MEDIA' });
        if (response && response.ok) return response;
      } catch (err) {
        console.warn('[MediaCatcher] DOM scan unavailable on this tab:', err);
      }
    }
    return { items: [], hasDrmProtectedVideo: false, hasBlobVideo: false };
  }

  async function refreshMedia() {
    if (!state.tabId || !isWebTab(state.tabUrl)) {
      els.mediaList.innerHTML = `
        <div class="empty-state">
          <p>Otwórz stronę internetową (http/https), aby wykryć zdjęcia i wideo.</p>
        </div>
      `;
      setStatus('Strona systemowa / nieobsługiwana');
      return;
    }

    setStatus('Skanowanie DOM i ruchu sieciowego...');

    const [networkResp, domResp] = await Promise.all([
      chrome.runtime.sendMessage({ type: 'GET_NETWORK_MEDIA', tabId: state.tabId }).catch(() => ({ items: [] })),
      scanDomWithFallback(state.tabId)
    ]);

    const networkItems = Array.isArray(networkResp?.items) ? networkResp.items : [];
    const domItems = Array.isArray(domResp?.items) ? domResp.items : [];

    state.hasDrmProtectedVideo = Boolean(domResp?.hasDrmProtectedVideo);
    state.hasBlobVideo = Boolean(domResp?.hasBlobVideo);

    const merged = mergeMediaItems([...networkItems, ...domItems]);
    // Sort videos first, then larger sizes / newer items
    merged.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'video' ? -1 : 1;
      const areaA = (a.width || 0) * (a.height || 0);
      const areaB = (b.width || 0) * (b.height || 0);
      if (areaB !== areaA) return areaB - areaA;
      return (b.sizeBytes || 0) - (a.sizeBytes || 0);
    });

    state.allItems = merged;
    chrome.runtime.sendMessage({ type: 'UPDATE_BADGE', tabId: state.tabId, count: merged.length }).catch(() => {});

    updateNotices();
    applyFiltersAndRender();
    setStatus(`Wykryto ${merged.length} multimediów`);
  }

  function updateNotices() {
    const messages = [];
    if (state.hasDrmProtectedVideo) {
      messages.push('Wykryto wideo chronione DRM (EME) — nie może zostać pobrane.');
    }
    const hasVideo = state.allItems.some((i) => i.type === 'video');
    if (state.hasBlobVideo && !hasVideo) {
      messages.push('Strona używa strumienia blob:. Uruchom odtwarzanie wideo i kliknij "Odśwież", jeśli plik MP4/WebM jest ładowany w tle.');
    }
    if (messages.length > 0) {
      els.noticeBanner.textContent = messages.join(' ');
      els.noticeBanner.classList.remove('hidden');
    } else {
      els.noticeBanner.classList.add('hidden');
    }
  }

  function passesMinSize(item) {
    if (item.type === 'video') return true;
    const minPx = Number(state.settings.minImageSize) || 0;
    if (minPx <= 0) return true;
    if (!item.width && !item.height) return true; // Keep network-only images whose pixel size isn't known yet
    return item.width >= minPx || item.height >= minPx;
  }

  function applyFiltersAndRender() {
    const sizeFiltered = state.allItems.filter(passesMinSize);

    const videoCount = sizeFiltered.filter((i) => i.type === 'video').length;
    const imageCount = sizeFiltered.filter((i) => i.type === 'image').length;

    els.countAll.textContent = String(sizeFiltered.length);
    els.countVideo.textContent = String(videoCount);
    els.countImage.textContent = String(imageCount);

    const query = state.searchQuery.trim().toLowerCase();
    state.filteredItems = sizeFiltered.filter((item) => {
      if (state.activeFilter !== 'all' && item.type !== state.activeFilter) return false;
      if (!query) return true;
      const haystack = `${item.title || ''} ${item.url} ${item.mimeType || ''}`.toLowerCase();
      return haystack.includes(query);
    });

    renderList();
    updateSelectionControls();
  }

  function createThumbElement(item) {
    const box = document.createElement('div');
    box.className = 'thumb-box';

    if (item.type === 'image') {
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.src = item.url;
      img.alt = '';
      img.onerror = () => {
        box.innerHTML = '<span class="thumb-fallback">IMG</span>';
      };
      box.appendChild(img);
    } else if (item.poster) {
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.src = item.poster;
      img.alt = '';
      img.onerror = () => {
        box.innerHTML = '<span class="thumb-fallback">VID</span>';
      };
      box.appendChild(img);
    } else {
      const vid = document.createElement('video');
      vid.src = item.url;
      vid.muted = true;
      vid.preload = 'metadata';
      vid.onerror = () => {
        box.innerHTML = '<span class="thumb-fallback">VID</span>';
      };
      box.appendChild(vid);
    }
    return box;
  }

  function renderList() {
    els.mediaList.innerHTML = '';

    if (state.filteredItems.length === 0) {
      els.mediaList.innerHTML = `
        <div class="empty-state">
          <p>Brak pasujących zdjęć ani wideo.</p>
          <p style="font-size:11px;margin-top:6px;">Spróbuj przewinąć stronę, włączyć odtwarzanie wideo lub zmniejszyć filtr rozmiaru w ustawieniach.</p>
        </div>
      `;
      return;
    }

    const fragment = document.createDocumentFragment();

    for (const item of state.filteredItems) {
      const card = document.createElement('div');
      card.className = 'media-card';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = state.selectedUrls.has(item.url);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) state.selectedUrls.add(item.url);
        else state.selectedUrls.delete(item.url);
        updateSelectionControls();
      });

      const thumb = createThumbElement(item);

      const info = document.createElement('div');
      info.className = 'media-info';

      const nameEl = document.createElement('div');
      nameEl.className = 'media-name';
      const displayName = item.title || sanitizeFilename(item.url, item.mimeType);
      nameEl.textContent = displayName;
      nameEl.title = item.url;

      const meta = document.createElement('div');
      meta.className = 'media-meta';

      const typeBadge = document.createElement('span');
      typeBadge.className = `badge ${item.type}`;
      typeBadge.textContent = item.type === 'video' ? 'Wideo' : 'Zdjęcie';
      meta.appendChild(typeBadge);

      const ext = getExtensionFromUrl(item.url);
      if (ext) {
        const extBadge = document.createElement('span');
        extBadge.className = 'badge ext';
        extBadge.textContent = ext.toUpperCase();
        meta.appendChild(extBadge);
      }

      if (item.width > 0 && item.height > 0) {
        const dimSpan = document.createElement('span');
        dimSpan.textContent = `${item.width}×${item.height}`;
        meta.appendChild(dimSpan);
      }

      const sizeLabel = formatBytes(item.sizeBytes);
      if (sizeLabel) {
        const sizeSpan = document.createElement('span');
        sizeSpan.textContent = sizeLabel;
        meta.appendChild(sizeSpan);
      }

      info.appendChild(nameEl);
      info.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'media-actions';

      const copyBtn = document.createElement('button');
      copyBtn.className = 'mini-btn';
      copyBtn.textContent = 'URL';
      copyBtn.title = 'Kopiuj adres URL';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(item.url);
          copyBtn.textContent = 'OK';
          setTimeout(() => { copyBtn.textContent = 'URL'; }, 1000);
        } catch {
          setStatus('Nie udało się skopiować URL');
        }
      });

      const dlBtn = document.createElement('button');
      dlBtn.className = 'mini-btn dl';
      dlBtn.textContent = 'Pobierz';
      dlBtn.addEventListener('click', () => {
        dlBtn.disabled = true;
        dlBtn.textContent = '...';
        chrome.runtime.sendMessage(
          {
            type: 'DOWNLOAD_MEDIA',
            url: item.url,
            mimeType: item.mimeType,
            title: item.title
          },
          (resp) => {
            dlBtn.disabled = false;
            if (resp && resp.ok) {
              dlBtn.classList.add('done');
              dlBtn.textContent = 'Gotowe';
              setStatus('Rozpoczęto pobieranie pliku');
              setTimeout(() => {
                dlBtn.classList.remove('done');
                dlBtn.textContent = 'Pobierz';
              }, 1400);
            } else {
              dlBtn.textContent = 'Błąd';
              setStatus(resp?.error || 'Błąd pobierania');
            }
          }
        );
      });

      actions.appendChild(copyBtn);
      actions.appendChild(dlBtn);

      card.appendChild(checkbox);
      card.appendChild(thumb);
      card.appendChild(info);
      card.appendChild(actions);

      fragment.appendChild(card);
    }

    els.mediaList.appendChild(fragment);
  }

  function updateSelectionControls() {
    const visibleSelected = state.filteredItems.filter((i) => state.selectedUrls.has(i.url));
    els.downloadSelectedBtn.textContent = `Pobierz zaznaczone (${visibleSelected.length})`;
    els.downloadSelectedBtn.disabled = visibleSelected.length === 0;
    els.selectAllCheckbox.checked =
      state.filteredItems.length > 0 && visibleSelected.length === state.filteredItems.length;
  }

  // ---- Event Wiring ----

  els.tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      els.tabs.forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      state.activeFilter = tab.dataset.filter;
      applyFiltersAndRender();
    });
  });

  els.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    applyFiltersAndRender();
  });

  els.selectAllCheckbox.addEventListener('change', (e) => {
    if (e.target.checked) {
      state.filteredItems.forEach((item) => state.selectedUrls.add(item.url));
    } else {
      state.filteredItems.forEach((item) => state.selectedUrls.delete(item.url));
    }
    renderList();
    updateSelectionControls();
  });

  els.rescanBtn.addEventListener('click', () => {
    refreshMedia();
  });

  els.clearBtn.addEventListener('click', async () => {
    if (!state.tabId) return;
    await chrome.runtime.sendMessage({ type: 'CLEAR_TAB_MEDIA', tabId: state.tabId });
    state.selectedUrls.clear();
    await refreshMedia();
    setStatus('Wyczyszczono bufor sieciowy i odświeżono');
  });

  els.settingsBtn.addEventListener('click', () => {
    els.settingsPanel.classList.toggle('hidden');
  });

  els.hoverToggle.addEventListener('change', (e) => {
    saveSetting({ hoverOverlayEnabled: e.target.checked });
  });

  els.minSizeSelect.addEventListener('change', (e) => {
    saveSetting({ minImageSize: Number(e.target.value) });
    applyFiltersAndRender();
  });

  els.subfolderInput.addEventListener('change', (e) => {
    saveSetting({ downloadSubfolder: e.target.value.trim() });
  });

  els.downloadSelectedBtn.addEventListener('click', () => {
    const selected = state.filteredItems.filter((i) => state.selectedUrls.has(i.url));
    if (selected.length === 0) return;

    els.downloadSelectedBtn.disabled = true;
    setStatus(`Pobieranie ${selected.length} plików...`);

    chrome.runtime.sendMessage({ type: 'DOWNLOAD_BATCH', items: selected }, (resp) => {
      if (resp && resp.ok) {
        setStatus(`Rozpoczęto pobieranie ${resp.successCount}/${selected.length} plików`);
      } else {
        setStatus('Wystąpił błąd podczas pobierania zbiorczego');
      }
      updateSelectionControls();
    });
  });

  async function init() {
    await loadSettings();
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (activeTab) {
      state.tabId = activeTab.id;
      state.tabUrl = activeTab.url || '';
      try {
        els.pageHost.textContent = new URL(state.tabUrl).hostname || state.tabUrl;
      } catch {
        els.pageHost.textContent = 'Karta przeglądarki';
      }
    }
    await refreshMedia();
  }

  init();
})();
