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
    previewItem: null,
    settings: {
      hoverOverlayEnabled: true,
      minImageSize: 64,
      downloadSubfolder: 'MediaCatcher',
      viewMode: 'grid',
      theme: 'dark'
    }
  };

  const els = {
    pageHost: document.getElementById('pageHost'),
    viewToggleBtn: document.getElementById('viewToggleBtn'),
    viewIconList: document.getElementById('viewIconList'),
    viewIconGrid: document.getElementById('viewIconGrid'),
    themeToggleBtn: document.getElementById('themeToggleBtn'),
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
    downloadSelectedBtn: document.getElementById('downloadSelectedBtn'),
    previewModal: document.getElementById('previewModal'),
    previewBackdrop: document.getElementById('previewBackdrop'),
    previewCloseBtn: document.getElementById('previewCloseBtn'),
    previewTitle: document.getElementById('previewTitle'),
    previewStage: document.getElementById('previewStage'),
    previewMeta: document.getElementById('previewMeta'),
    previewCopyBtn: document.getElementById('previewCopyBtn'),
    previewDownloadBtn: document.getElementById('previewDownloadBtn')
  };

  function setStatus(text) {
    els.statusText.textContent = text;
  }

  function applyTheme(theme) {
    const resolved = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', resolved);
  }

  function applyViewMode(mode) {
    const isList = mode === 'list';
    els.mediaList.classList.toggle('view-list', isList);
    els.mediaList.classList.toggle('view-grid', !isList);
    els.viewIconList.classList.toggle('hidden', isList);
    els.viewIconGrid.classList.toggle('hidden', !isList);
  }

  function loadSettings() {
    return new Promise((resolve) => {
      chrome.storage.local.get(state.settings, (stored) => {
        state.settings = { ...state.settings, ...stored };
        els.hoverToggle.checked = Boolean(state.settings.hoverOverlayEnabled);
        els.minSizeSelect.value = String(state.settings.minImageSize);
        els.subfolderInput.value = state.settings.downloadSubfolder || '';
        applyTheme(state.settings.theme);
        applyViewMode(state.settings.viewMode);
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
          <p class="empty-title">Otwórz stronę internetową</p>
          <p class="empty-sub">MediaCatcher działa na stronach http/https i nie skanuje kart systemowych przeglądarki.</p>
        </div>
      `;
      setStatus('Karta systemowa');
      return;
    }

    setStatus('Skanowanie strony…');

    const [networkResp, domResp] = await Promise.all([
      chrome.runtime.sendMessage({ type: 'GET_NETWORK_MEDIA', tabId: state.tabId }).catch(() => ({ items: [] })),
      scanDomWithFallback(state.tabId)
    ]);

    const networkItems = Array.isArray(networkResp?.items) ? networkResp.items : [];
    const domItems = Array.isArray(domResp?.items) ? domResp.items : [];

    state.hasDrmProtectedVideo = Boolean(domResp?.hasDrmProtectedVideo);
    state.hasBlobVideo = Boolean(domResp?.hasBlobVideo);

    const merged = mergeMediaItems([...networkItems, ...domItems]);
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
    setStatus(`Wykryto ${merged.length} plików`);
  }

  function updateNotices() {
    const messages = [];
    if (state.hasDrmProtectedVideo) {
      messages.push('Wykryto wideo chronione DRM (EME) — nie może zostać pobrane.');
    }
    const hasVideo = state.allItems.some((i) => i.type === 'video');
    if (state.hasBlobVideo && !hasVideo) {
      messages.push('Strona używa strumienia blob:. Włącz odtwarzanie wideo i kliknij „Odśwież”, jeśli plik MP4/WebM ładuje się w tle.');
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
    if (!item.width && !item.height) return true;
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

  function buildMetaSummary(item) {
    const parts = [];
    const ext = getExtensionFromUrl(item.url);
    if (ext) parts.push(ext.toUpperCase());
    if (item.width > 0 && item.height > 0) parts.push(`${item.width}×${item.height}`);
    const size = formatBytes(item.sizeBytes);
    if (size) parts.push(size);
    if (parts.length === 0) {
      parts.push(item.type === 'video' ? 'Wideo' : 'Zdjęcie');
    }
    return parts.join(' · ');
  }

  function openPreview(item) {
    state.previewItem = item;
    els.previewTitle.textContent = item.title || sanitizeFilename(item.url, item.mimeType);
    els.previewMeta.textContent = buildMetaSummary(item);
    els.previewStage.innerHTML = '';

    if (item.type === 'video') {
      const video = document.createElement('video');
      video.src = item.url;
      video.controls = true;
      video.autoplay = true;
      video.muted = true;
      if (item.poster) video.poster = item.poster;
      els.previewStage.appendChild(video);
    } else {
      const img = document.createElement('img');
      img.src = item.url;
      img.alt = '';
      els.previewStage.appendChild(img);
    }

    els.previewModal.classList.remove('hidden');
  }

  function closePreview() {
    els.previewModal.classList.add('hidden');
    els.previewStage.innerHTML = '';
    state.previewItem = null;
  }

  function createPreviewArea(item, checkbox) {
    const area = document.createElement('div');
    area.className = 'preview-area';
    area.title = 'Kliknij, aby powiększyć';

    const checkWrap = document.createElement('label');
    checkWrap.className = 'card-check-wrap';
    checkWrap.title = 'Zaznacz';
    checkWrap.addEventListener('click', (e) => e.stopPropagation());
    checkWrap.appendChild(checkbox);
    area.appendChild(checkWrap);

    const ext = getExtensionFromUrl(item.url);
    const tagParts = [];
    if (ext) tagParts.push(ext.toUpperCase());
    else tagParts.push(item.type === 'video' ? 'VIDEO' : 'IMG');
    if (item.width > 0 && item.height > 0) tagParts.push(`${item.width}×${item.height}`);

    const formatTag = document.createElement('span');
    formatTag.className = 'format-tag';
    formatTag.textContent = tagParts.join(' · ');
    area.appendChild(formatTag);

    if (item.type === 'image') {
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.src = item.url;
      img.alt = '';
      img.onerror = () => {
        img.remove();
        const fb = document.createElement('div');
        fb.className = 'preview-fallback';
        fb.textContent = ext ? ext.toUpperCase() : 'OBRAZ';
        area.appendChild(fb);
      };
      area.appendChild(img);
    } else {
      if (item.poster) {
        const img = document.createElement('img');
        img.loading = 'lazy';
        img.src = item.poster;
        img.alt = '';
        img.onerror = () => img.remove();
        area.appendChild(img);
      } else {
        const vid = document.createElement('video');
        vid.src = item.url;
        vid.muted = true;
        vid.preload = 'metadata';
        vid.onerror = () => {
          vid.remove();
          const fb = document.createElement('div');
          fb.className = 'preview-fallback';
          fb.textContent = ext ? ext.toUpperCase() : 'WIDEO';
          area.appendChild(fb);
        };
        area.appendChild(vid);
      }

      const playIcon = document.createElement('div');
      playIcon.className = 'play-indicator';
      playIcon.innerHTML = `
        <svg viewBox="0 0 24 24" fill="currentColor">
          <polygon points="6 4 20 12 6 20 6 4"></polygon>
        </svg>
      `;
      area.appendChild(playIcon);
    }

    area.addEventListener('click', () => openPreview(item));
    return area;
  }

  function downloadSingle(item, buttonEl) {
    const originalText = buttonEl.textContent;
    buttonEl.disabled = true;
    buttonEl.textContent = '…';
    chrome.runtime.sendMessage(
      {
        type: 'DOWNLOAD_MEDIA',
        url: item.url,
        mimeType: item.mimeType,
        title: item.title
      },
      (resp) => {
        buttonEl.disabled = false;
        if (resp && resp.ok) {
          buttonEl.classList.add('done');
          buttonEl.textContent = 'Zapisano';
          setStatus('Rozpoczęto pobieranie pliku');
          setTimeout(() => {
            buttonEl.classList.remove('done');
            buttonEl.textContent = originalText;
          }, 1400);
        } else {
          buttonEl.textContent = 'Błąd';
          setStatus(resp?.error || 'Błąd pobierania');
          setTimeout(() => {
            buttonEl.textContent = originalText;
          }, 1400);
        }
      }
    );
  }

  function renderList() {
    els.mediaList.innerHTML = '';

    if (state.filteredItems.length === 0) {
      els.mediaList.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">Brak wyników dla wybranych filtrów</p>
          <p class="empty-sub">Przewiń stronę, uruchom odtwarzanie wideo albo zmniejsz minimalny rozmiar grafik w ustawieniach.</p>
        </div>
      `;
      return;
    }

    const fragment = document.createDocumentFragment();

    for (const item of state.filteredItems) {
      const card = document.createElement('article');
      card.className = 'media-card';
      if (state.selectedUrls.has(item.url)) {
        card.classList.add('selected');
      }

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'ui-checkbox';
      checkbox.checked = state.selectedUrls.has(item.url);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) state.selectedUrls.add(item.url);
        else state.selectedUrls.delete(item.url);
        card.classList.toggle('selected', checkbox.checked);
        updateSelectionControls();
      });

      const previewArea = createPreviewArea(item, checkbox);

      const body = document.createElement('div');
      body.className = 'card-body';

      const nameEl = document.createElement('div');
      nameEl.className = 'media-name';
      nameEl.textContent = item.title || sanitizeFilename(item.url, item.mimeType);
      nameEl.title = item.url;

      const bottom = document.createElement('div');
      bottom.className = 'card-bottom';

      const meta = document.createElement('div');
      meta.className = 'media-meta';
      meta.textContent = buildMetaSummary(item);

      const actions = document.createElement('div');
      actions.className = 'media-actions';

      const copyBtn = document.createElement('button');
      copyBtn.className = 'action-icon-btn';
      copyBtn.title = 'Kopiuj adres URL';
      copyBtn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
        </svg>
      `;
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(item.url);
          setStatus('Skopiowano adres URL');
        } catch {
          setStatus('Nie udało się skopiować URL');
        }
      });

      const dlBtn = document.createElement('button');
      dlBtn.className = 'dl-btn';
      dlBtn.textContent = 'Pobierz';
      dlBtn.addEventListener('click', () => downloadSingle(item, dlBtn));

      actions.appendChild(copyBtn);
      actions.appendChild(dlBtn);

      bottom.appendChild(meta);
      bottom.appendChild(actions);

      body.appendChild(nameEl);
      body.appendChild(bottom);

      card.appendChild(previewArea);
      card.appendChild(body);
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

  els.viewToggleBtn.addEventListener('click', () => {
    const next = state.settings.viewMode === 'grid' ? 'list' : 'grid';
    saveSetting({ viewMode: next });
    applyViewMode(next);
  });

  els.themeToggleBtn.addEventListener('click', () => {
    const next = state.settings.theme === 'dark' ? 'light' : 'dark';
    saveSetting({ theme: next });
    applyTheme(next);
  });

  els.rescanBtn.addEventListener('click', () => refreshMedia());

  els.clearBtn.addEventListener('click', async () => {
    if (!state.tabId) return;
    await chrome.runtime.sendMessage({ type: 'CLEAR_TAB_MEDIA', tabId: state.tabId });
    state.selectedUrls.clear();
    await refreshMedia();
    setStatus('Wyczyszczono bufor i odświeżono');
  });

  els.settingsBtn.addEventListener('click', () => {
    const open = els.settingsPanel.classList.toggle('hidden');
    els.settingsBtn.classList.toggle('active', !open);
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
    setStatus(`Pobieranie ${selected.length} plików…`);

    chrome.runtime.sendMessage({ type: 'DOWNLOAD_BATCH', items: selected }, (resp) => {
      if (resp && resp.ok) {
        setStatus(`Rozpoczęto pobieranie ${resp.successCount}/${selected.length} plików`);
      } else {
        setStatus('Błąd podczas pobierania zbiorczego');
      }
      updateSelectionControls();
    });
  });

  els.previewCloseBtn.addEventListener('click', closePreview);
  els.previewBackdrop.addEventListener('click', closePreview);
  els.previewCopyBtn.addEventListener('click', async () => {
    if (!state.previewItem) return;
    try {
      await navigator.clipboard.writeText(state.previewItem.url);
      setStatus('Skopiowano adres URL');
    } catch {
      setStatus('Nie udało się skopiować URL');
    }
  });
  els.previewDownloadBtn.addEventListener('click', () => {
    if (!state.previewItem) return;
    downloadSingle(state.previewItem, els.previewDownloadBtn);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !els.previewModal.classList.contains('hidden')) {
      closePreview();
    }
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
