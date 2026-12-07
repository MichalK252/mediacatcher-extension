/* global chrome, MediaCatcherUtils */
(function () {
  'use strict';

  if (window.__mediaCatcherInitialized) return;
  window.__mediaCatcherInitialized = true;

  const {
    classifyMedia,
    normalizeUrl,
    pickBestSrcFromSrcset,
    extractCssUrls,
    mergeMediaItems
  } = MediaCatcherUtils;

  const MIN_HOVER_DIMENSION = 140;
  let hoverOverlayEnabled = true;
  let hoverHost = null;
  let hoverButton = null;
  let currentTargetMedia = null;
  let hideTimer = null;

  // Load initial hover setting
  if (chrome?.storage?.local) {
    chrome.storage.local.get({ hoverOverlayEnabled: true }, (res) => {
      hoverOverlayEnabled = Boolean(res.hoverOverlayEnabled);
      if (!hoverOverlayEnabled) removeHoverOverlay();
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes.hoverOverlayEnabled) {
        hoverOverlayEnabled = Boolean(changes.hoverOverlayEnabled.newValue);
        if (!hoverOverlayEnabled) removeHoverOverlay();
      }
    });
  }

  /**
   * Collects all elements across main DOM and open Shadow DOM trees iteratively.
   */
  function collectElementsWithShadow(root) {
    const result = [];
    const stack = [root];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node) continue;
      const children = node.querySelectorAll ? node.querySelectorAll('*') : [];
      for (let i = 0; i < children.length; i++) {
        const el = children[i];
        result.push(el);
        if (el.shadowRoot) {
          stack.push(el.shadowRoot);
        }
      }
    }
    return result;
  }

  function addCandidate(list, rawUrl, hintType, meta = {}) {
    const cleanUrl = normalizeUrl(rawUrl, document.baseURI, { allowData: true });
    if (!cleanUrl) return;
    const classified = classifyMedia(cleanUrl, meta.mimeType || '', hintType);
    if (!classified) return;

    list.push({
      url: cleanUrl,
      type: classified,
      mimeType: meta.mimeType || '',
      width: meta.width || 0,
      height: meta.height || 0,
      sizeBytes: 0,
      title: meta.title || '',
      poster: meta.poster || '',
      source: 'dom',
      timestamp: Date.now()
    });
  }

  /**
   * Scans the current document (and open Shadow DOMs) for images and videos.
   */
  function scanPageMedia() {
    const rawItems = [];
    let hasDrmProtectedVideo = false;
    let hasBlobVideo = false;
    const pageTitle = document.title || '';

    // 1. Meta tags (OpenGraph / Twitter cards)
    const metaSelectors = [
      { sel: 'meta[property="og:image"], meta[property="og:image:url"], meta[name="twitter:image"]', type: 'image' },
      { sel: 'meta[property="og:video"], meta[property="og:video:url"], meta[property="og:video:secure_url"]', type: 'video' }
    ];
    for (const { sel, type } of metaSelectors) {
      document.querySelectorAll(sel).forEach((meta) => {
        const content = meta.getAttribute('content');
        if (content) addCandidate(rawItems, content, type, { title: pageTitle });
      });
    }

    // 2. Walk DOM + open Shadow DOM
    const allElements = collectElementsWithShadow(document);
    for (const el of allElements) {
      const tag = el.tagName;
      if (!tag) continue;

      if (tag === 'IMG') {
        const width = el.naturalWidth || el.clientWidth || 0;
        const height = el.naturalHeight || el.clientHeight || 0;
        const title = el.getAttribute('alt') || el.getAttribute('title') || '';

        const bestSrcset = pickBestSrcFromSrcset(
          el.getAttribute('srcset') || el.getAttribute('data-srcset') || '',
          document.baseURI
        );
        if (bestSrcset) {
          addCandidate(rawItems, bestSrcset, 'image', { width, height, title });
        }

        const candidates = [
          el.currentSrc,
          el.getAttribute('src'),
          el.getAttribute('data-src'),
          el.getAttribute('data-original'),
          el.getAttribute('data-lazy-src')
        ];
        for (const c of candidates) {
          if (c) addCandidate(rawItems, c, 'image', { width, height, title });
        }
      } else if (tag === 'PICTURE') {
        const sources = el.querySelectorAll('source');
        sources.forEach((srcEl) => {
          const best = pickBestSrcFromSrcset(srcEl.getAttribute('srcset') || '', document.baseURI);
          if (best) {
            addCandidate(rawItems, best, 'image', {
              mimeType: srcEl.getAttribute('type') || ''
            });
          }
        });
      } else if (tag === 'VIDEO') {
        if (el.mediaKeys) {
          hasDrmProtectedVideo = true;
        }
        const width = el.videoWidth || el.clientWidth || 0;
        const height = el.videoHeight || el.clientHeight || 0;
        const title = el.getAttribute('title') || el.getAttribute('aria-label') || pageTitle;
        const posterRaw = el.getAttribute('poster');
        const posterUrl = posterRaw ? normalizeUrl(posterRaw, document.baseURI) : '';

        if (posterUrl) {
          addCandidate(rawItems, posterUrl, 'image', { width, height, title: title ? `${title} (miniatura)` : 'Miniatura wideo' });
        }

        const videoSrcCandidates = [el.currentSrc, el.getAttribute('src')];
        for (const vSrc of videoSrcCandidates) {
          if (!vSrc) continue;
          if (vSrc.startsWith('blob:') || vSrc.startsWith('mediastream:')) {
            hasBlobVideo = true;
          } else {
            addCandidate(rawItems, vSrc, 'video', { width, height, title, poster: posterUrl || '' });
          }
        }

        el.querySelectorAll('source').forEach((srcEl) => {
          const s = srcEl.getAttribute('src');
          if (!s) return;
          if (s.startsWith('blob:') || s.startsWith('mediastream:')) {
            hasBlobVideo = true;
          } else {
            addCandidate(rawItems, s, 'video', {
              width,
              height,
              title,
              poster: posterUrl || '',
              mimeType: srcEl.getAttribute('type') || ''
            });
          }
        });
      } else if (tag === 'A') {
        const href = el.getAttribute('href');
        if (href) {
          // Only accept links whose URL explicitly points to a media extension
          const normalized = normalizeUrl(href, document.baseURI);
          if (normalized && classifyMedia(normalized, '', '')) {
            addCandidate(rawItems, normalized, '', {
              title: (el.textContent || '').trim().slice(0, 60) || el.getAttribute('title') || ''
            });
          }
        }
      } else {
        // Check inline or computed background-image for non-trivial visible elements
        const inlineBg = el.style && el.style.backgroundImage;
        if (inlineBg && inlineBg !== 'none') {
          const rect = el.getBoundingClientRect();
          const urls = extractCssUrls(inlineBg, document.baseURI);
          for (const u of urls) {
            addCandidate(rawItems, u, 'image', {
              width: Math.round(rect.width),
              height: Math.round(rect.height)
            });
          }
        } else if (tag === 'DIV' || tag === 'SECTION' || tag === 'FIGURE' || tag === 'SPAN' || tag === 'HEADER') {
          const style = window.getComputedStyle(el);
          if (style && style.backgroundImage && style.backgroundImage !== 'none' && style.backgroundImage.includes('url(')) {
            const rect = el.getBoundingClientRect();
            if (rect.width >= 48 && rect.height >= 48) {
              const urls = extractCssUrls(style.backgroundImage, document.baseURI);
              for (const u of urls) {
                addCandidate(rawItems, u, 'image', {
                  width: Math.round(rect.width),
                  height: Math.round(rect.height)
                });
              }
            }
          }
        }
      }
    }

    return {
      items: mergeMediaItems(rawItems),
      hasDrmProtectedVideo,
      hasBlobVideo
    };
  }

  // ---- Hover Quick-Download Overlay (Shadow DOM isolated) ----

  function ensureHoverOverlay() {
    if (hoverHost) return;
    hoverHost = document.createElement('div');
    hoverHost.id = 'mediacatcher-hover-host';
    hoverHost.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;top:0;left:0;display:none;';

    const shadow = hoverHost.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .mc-btn {
          pointer-events: auto;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 7px 12px;
          border-radius: 8px;
          border: 1px solid rgba(255,255,255,0.16);
          background: rgba(20, 21, 24, 0.9);
          backdrop-filter: blur(8px);
          color: #f3f4f6;
          font-family: -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif;
          font-size: 12.5px;
          font-weight: 600;
          line-height: 1;
          cursor: pointer;
          box-shadow: 0 6px 18px rgba(0, 0, 0, 0.32);
          transition: transform 0.12s ease, background 0.12s ease;
        }
        .mc-btn:hover {
          background: #2563eb;
          border-color: rgba(255,255,255,0.28);
          transform: translateY(-1px);
        }
        .mc-btn.done {
          background: #059669;
        }
        .mc-btn.warn {
          background: #d97706;
        }
        svg {
          width: 14px;
          height: 14px;
          flex-shrink: 0;
        }
      </style>
      <button type="button" class="mc-btn" title="Pobierz przez MediaCatcher">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
          <polyline points="7 10 12 15 17 10"/>
          <line x1="12" y1="15" x2="12" y2="3"/>
        </svg>
        <span class="mc-label">Pobierz</span>
      </button>
    `;

    hoverButton = shadow.querySelector('.mc-btn');
    const label = shadow.querySelector('.mc-label');

    hoverButton.addEventListener('mouseenter', () => {
      clearTimeout(hideTimer);
    });
    hoverButton.addEventListener('mouseleave', () => {
      scheduleHide();
    });
    hoverButton.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!currentTargetMedia) return;

      chrome.runtime.sendMessage(
        {
          type: 'DOWNLOAD_MEDIA',
          url: currentTargetMedia.url,
          title: currentTargetMedia.title
        },
        (resp) => {
          if (chrome.runtime.lastError || !resp || !resp.ok) {
            hoverButton.classList.add('warn');
            label.textContent = 'Użyj ikony';
          } else {
            hoverButton.classList.add('done');
            label.textContent = 'Pobrano!';
          }
          setTimeout(() => {
            if (hoverButton) {
              hoverButton.classList.remove('done', 'warn');
              label.textContent = 'Pobierz';
            }
          }, 1600);
        }
      );
    });

    (document.body || document.documentElement).appendChild(hoverHost);
  }

  function removeHoverOverlay() {
    if (hoverHost && hoverHost.parentNode) {
      hoverHost.parentNode.removeChild(hoverHost);
    }
    hoverHost = null;
    hoverButton = null;
    currentTargetMedia = null;
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (hoverHost) hoverHost.style.display = 'none';
      currentTargetMedia = null;
    }, 260);
  }

  function resolveElementMedia(el) {
    if (!el || !el.tagName) return null;
    const tag = el.tagName;
    if (tag === 'IMG') {
      const best =
        pickBestSrcFromSrcset(el.getAttribute('srcset') || '', document.baseURI) ||
        el.currentSrc ||
        el.getAttribute('src');
      const url = normalizeUrl(best, document.baseURI, { allowData: true });
      if (!url) return null;
      return { url, title: el.getAttribute('alt') || document.title || 'image' };
    }
    if (tag === 'VIDEO') {
      if (el.mediaKeys) return null;
      const candidates = [el.currentSrc, el.getAttribute('src')];
      el.querySelectorAll('source').forEach((s) => candidates.push(s.getAttribute('src')));
      for (const c of candidates) {
        const url = normalizeUrl(c, document.baseURI);
        if (url && classifyMedia(url, '', 'video') === 'video') {
          return { url, title: el.getAttribute('title') || document.title || 'video' };
        }
      }
    }
    return null;
  }

  document.addEventListener(
    'mouseover',
    (e) => {
      if (!hoverOverlayEnabled) return;
      const target = e.target;
      if (!target || (target.tagName !== 'IMG' && target.tagName !== 'VIDEO')) return;

      const rect = target.getBoundingClientRect();
      if (rect.width < MIN_HOVER_DIMENSION || rect.height < MIN_HOVER_DIMENSION) return;

      const resolved = resolveElementMedia(target);
      if (!resolved) return;

      clearTimeout(hideTimer);
      ensureHoverOverlay();
      currentTargetMedia = resolved;

      const top = Math.max(8, rect.top + 10);
      const rightEdge = Math.min(window.innerWidth - 10, rect.right - 10);
      hoverHost.style.top = `${top}px`;
      hoverHost.style.left = `${Math.max(8, rightEdge - 92)}px`;
      hoverHost.style.display = 'block';
    },
    { passive: true }
  );

  document.addEventListener(
    'mouseout',
    (e) => {
      if (!hoverOverlayEnabled) return;
      const target = e.target;
      if (target && (target.tagName === 'IMG' || target.tagName === 'VIDEO')) {
        scheduleHide();
      }
    },
    { passive: true }
  );

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'SCAN_DOM_MEDIA') {
      try {
        const result = scanPageMedia();
        sendResponse({ ok: true, ...result });
      } catch (err) {
        sendResponse({ ok: false, error: err.message, items: [] });
      }
      return false;
    }

    return false;
  });
})();
