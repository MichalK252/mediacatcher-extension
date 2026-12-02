/**
 * Shared media classification, URL normalization, srcset parsing,
 * and filename sanitization utilities for MediaCatcher.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.MediaCatcherUtils = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VIDEO_EXTENSIONS = new Set([
    'mp4', 'webm', 'mov', 'm4v', 'ogv', 'ogg', 'avi', 'mkv', 'flv', '3gp', 'ts'
  ]);

  const IMAGE_EXTENSIONS = new Set([
    'jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'svg', 'bmp', 'ico', 'jfif', 'tiff', 'tif'
  ]);

  const STREAM_MANIFEST_EXTENSIONS = new Set(['m3u8', 'mpd']);

  const VIDEO_MIME_PREFIXES = ['video/'];
  const IMAGE_MIME_PREFIXES = ['image/'];

  const MIME_TO_EXT = {
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'video/x-m4v': 'm4v',
    'video/ogg': 'ogv',
    'video/x-msvideo': 'avi',
    'video/x-matroska': 'mkv',
    'video/mp2t': 'ts',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
    'image/svg+xml': 'svg',
    'image/bmp': 'bmp',
    'image/x-icon': 'ico',
    'image/vnd.microsoft.icon': 'ico',
    'image/tiff': 'tiff'
  };

  /**
   * Normalizes a potentially relative URL against a base URL.
   * Rejects javascript:, about:, chrome:, and malformed URLs.
   * Allows http:, https:, and optionally data: (for small inline/canvas exports).
   */
  function normalizeUrl(rawUrl, baseUrl, options = {}) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;

    if (
      trimmed.startsWith('javascript:') ||
      trimmed.startsWith('about:') ||
      trimmed.startsWith('mailto:') ||
      trimmed.startsWith('tel:')
    ) {
      return null;
    }

    if (trimmed.startsWith('blob:') || trimmed.startsWith('mediastream:')) {
      return options.allowBlob ? trimmed : null;
    }

    if (trimmed.startsWith('data:')) {
      if (!options.allowData) return null;
      if (/^data:(image|video)\//i.test(trimmed)) return trimmed;
      return null;
    }

    try {
      const resolved = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
        return null;
      }
      return resolved.href;
    } catch {
      return null;
    }
  }

  /**
   * Extracts lowercase file extension from a URL path (ignoring query/hash).
   */
  function getExtensionFromUrl(url) {
    if (!url || typeof url !== 'string') return '';
    if (url.startsWith('data:')) {
      const match = /^data:([^;,]+)/i.exec(url);
      if (match) {
        return MIME_TO_EXT[match[1].toLowerCase()] || '';
      }
      return '';
    }
    try {
      const parsed = new URL(url);
      const pathname = parsed.pathname || '';
      const lastSegment = pathname.split('/').pop() || '';
      const dotIdx = lastSegment.lastIndexOf('.');
      if (dotIdx <= 0 || dotIdx === lastSegment.length - 1) return '';
      const ext = lastSegment.slice(dotIdx + 1).toLowerCase();
      if (/^[a-z0-9]{1,8}$/.test(ext)) {
        return ext;
      }
      return '';
    } catch {
      return '';
    }
  }

  /**
   * Normalizes a Content-Type header string (strips charset/parameters).
   */
  function normalizeMimeType(contentType) {
    if (!contentType || typeof contentType !== 'string') return '';
    return contentType.split(';')[0].trim().toLowerCase();
  }

  /**
   * Classifies a resource as 'video', 'image', or null based on MIME type,
   * URL extension, and optional DOM tag hint.
   */
  function classifyMedia(url, mimeType = '', hintType = '') {
    if (!url || typeof url !== 'string') return null;

    if (url.startsWith('blob:') || url.startsWith('mediastream:')) {
      return null;
    }

    const mime = normalizeMimeType(mimeType);
    const ext = getExtensionFromUrl(url);

    // Exclude streaming manifests (HLS/DASH) and encrypted segments from direct download classification
    if (STREAM_MANIFEST_EXTENSIONS.has(ext)) {
      return null;
    }
    if (
      mime === 'application/vnd.apple.mpegurl' ||
      mime === 'application/x-mpegurl' ||
      mime === 'application/dash+xml'
    ) {
      return null;
    }

    if (mime) {
      if (VIDEO_MIME_PREFIXES.some((p) => mime.startsWith(p))) return 'video';
      if (IMAGE_MIME_PREFIXES.some((p) => mime.startsWith(p))) return 'image';
    }

    if (VIDEO_EXTENSIONS.has(ext)) return 'video';
    if (IMAGE_EXTENSIONS.has(ext)) return 'image';

    if (hintType === 'video' || hintType === 'image') {
      // Only trust hint for http(s) URLs that don't obviously look like HTML/JS/CSS
      if (ext === 'html' || ext === 'htm' || ext === 'js' || ext === 'css' || ext === 'json') {
        return null;
      }
      return hintType;
    }

    return null;
  }

  /**
   * Parses an HTML srcset attribute and returns the highest-resolution candidate URL.
   */
  function pickBestSrcFromSrcset(srcset, baseUrl) {
    if (!srcset || typeof srcset !== 'string') return null;

    const candidates = [];
    // Split on commas that separate srcset descriptors (handles URLs with commas in query/path safely enough for standard srcsets)
    const parts = srcset.split(/,\s+(?=\S)/);

    for (const part of parts) {
      const tokens = part.trim().split(/\s+/);
      if (!tokens[0]) continue;
      const resolved = normalizeUrl(tokens[0], baseUrl, { allowData: true });
      if (!resolved) continue;

      let score = 1;
      const descriptor = tokens[1] || '';
      if (/^\d+w$/i.test(descriptor)) {
        score = parseInt(descriptor, 10);
      } else if (/^[\d.]+x$/i.test(descriptor)) {
        score = parseFloat(descriptor) * 1000;
      }
      candidates.push({ url: resolved, score });
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0].url;
  }

  /**
   * Extracts URLs from CSS background-image value (e.g., `url("a.jpg"), url('b.png')`).
   */
  function extractCssUrls(cssValue, baseUrl) {
    if (!cssValue || cssValue === 'none' || typeof cssValue !== 'string') return [];
    const urls = [];
    const regex = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
    let match;
    while ((match = regex.exec(cssValue)) !== null) {
      const normalized = normalizeUrl(match[2], baseUrl, { allowData: true });
      if (normalized) urls.push(normalized);
    }
    return urls;
  }

  /**
   * Builds a safe filename for chrome.downloads.download.
   */
  function sanitizeFilename(url, mimeType = '', fallbackTitle = '', index = 0) {
    const mime = normalizeMimeType(mimeType);
    let ext = getExtensionFromUrl(url) || MIME_TO_EXT[mime] || '';

    let baseName = '';
    if (url && !url.startsWith('data:')) {
      try {
        const parsed = new URL(url);
        const lastPart = decodeURIComponent(parsed.pathname.split('/').pop() || '');
        if (lastPart) {
          const dotIdx = lastPart.lastIndexOf('.');
          baseName = dotIdx > 0 ? lastPart.slice(0, dotIdx) : lastPart;
        }
      } catch {
        // ignore
      }
    }

    if (!baseName || baseName.length < 2) {
      baseName = fallbackTitle || 'media';
    }

    // Remove illegal Windows/macOS/Linux filename characters
    baseName = baseName
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^[._]+|[._]+$/g, '')
      .slice(0, 80);

    if (!baseName) {
      baseName = 'media';
    }

    if (!ext) {
      ext = mime.startsWith('video/') ? 'mp4' : 'jpg';
    }

    const suffix = index > 0 ? `_${index}` : '';
    return `${baseName}${suffix}.${ext}`;
  }

  /**
   * Formats bytes into human-readable string.
   */
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    const units = ['B', 'KB', 'MB', 'GB'];
    let value = bytes;
    let unitIdx = 0;
    while (value >= 1024 && unitIdx < units.length - 1) {
      value /= 1024;
      unitIdx++;
    }
    return `${value >= 10 || unitIdx === 0 ? Math.round(value) : value.toFixed(1)} ${units[unitIdx]}`;
  }

  /**
   * Deduplicates media items by URL, merging richer metadata (dimensions, size, mime).
   */
  function mergeMediaItems(items) {
    const map = new Map();
    for (const item of items) {
      if (!item || !item.url) continue;
      const existing = map.get(item.url);
      if (!existing) {
        map.set(item.url, { ...item });
        continue;
      }
      map.set(item.url, {
        ...existing,
        type: existing.type === 'video' || item.type === 'video' ? 'video' : (existing.type || item.type),
        mimeType: existing.mimeType || item.mimeType || '',
        width: Math.max(existing.width || 0, item.width || 0),
        height: Math.max(existing.height || 0, item.height || 0),
        sizeBytes: Math.max(existing.sizeBytes || 0, item.sizeBytes || 0),
        title: existing.title || item.title || '',
        poster: existing.poster || item.poster || '',
        source: existing.source === 'network' || item.source === 'network'
          ? (existing.source !== item.source ? 'both' : 'network')
          : existing.source,
        timestamp: Math.max(existing.timestamp || 0, item.timestamp || 0)
      });
    }
    return Array.from(map.values());
  }

  return {
    VIDEO_EXTENSIONS,
    IMAGE_EXTENSIONS,
    MIME_TO_EXT,
    normalizeUrl,
    getExtensionFromUrl,
    normalizeMimeType,
    classifyMedia,
    pickBestSrcFromSrcset,
    extractCssUrls,
    sanitizeFilename,
    formatBytes,
    mergeMediaItems
  };
});
