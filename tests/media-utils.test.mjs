import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const utils = require('../src/shared/media-utils.js');

const ROOT = path.resolve(import.meta.dirname, '..');

test('manifest.json is valid MV3 with required icons and files', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.background?.service_worker);
  assert.ok(fs.existsSync(path.join(ROOT, manifest.background.service_worker)));
  assert.ok(fs.existsSync(path.join(ROOT, manifest.action.default_popup)));

  for (const iconPath of Object.values(manifest.icons)) {
    assert.ok(fs.existsSync(path.join(ROOT, iconPath)), `Missing icon: ${iconPath}`);
  }
  for (const cs of manifest.content_scripts) {
    for (const jsFile of cs.js) {
      assert.ok(fs.existsSync(path.join(ROOT, jsFile)), `Missing content script: ${jsFile}`);
    }
  }
});

test('normalizeUrl resolves relative paths and rejects unsafe schemes', () => {
  assert.equal(
    utils.normalizeUrl('/media/clip.mp4', 'https://example.com/blog/post'),
    'https://example.com/media/clip.mp4'
  );
  assert.equal(utils.normalizeUrl('javascript:alert(1)', 'https://example.com'), null);
  assert.equal(utils.normalizeUrl('blob:https://example.com/123', 'https://example.com'), null);
  assert.equal(
    utils.normalizeUrl('data:image/png;base64,AAAA', 'https://example.com', { allowData: true }),
    'data:image/png;base64,AAAA'
  );
  assert.equal(
    utils.normalizeUrl('data:text/html,<script>', 'https://example.com', { allowData: true }),
    null
  );
});

test('classifyMedia identifies videos, images, and skips HLS/DASH manifests', () => {
  assert.equal(utils.classifyMedia('https://cdn.example.com/vid.mp4?token=1'), 'video');
  assert.equal(utils.classifyMedia('https://cdn.example.com/stream', 'video/webm; codecs=vp9'), 'video');
  assert.equal(utils.classifyMedia('https://cdn.example.com/photo.webp'), 'image');
  assert.equal(utils.classifyMedia('https://cdn.example.com/image?id=42', 'image/jpeg'), 'image');
  assert.equal(utils.classifyMedia('https://cdn.example.com/master.m3u8', 'application/vnd.apple.mpegurl'), null);
  assert.equal(utils.classifyMedia('https://cdn.example.com/manifest.mpd', 'application/dash+xml'), null);
});

test('pickBestSrcFromSrcset chooses highest resolution candidate', () => {
  const srcset = '/img/small.jpg 400w, /img/medium.jpg 800w, /img/large.jpg 1920w';
  assert.equal(
    utils.pickBestSrcFromSrcset(srcset, 'https://example.com/gallery'),
    'https://example.com/img/large.jpg'
  );

  const dprSrcset = 'photo@1x.png 1x, photo@3x.png 3x, photo@2x.png 2x';
  assert.equal(
    utils.pickBestSrcFromSrcset(dprSrcset, 'https://example.com/gallery/'),
    'https://example.com/gallery/photo@3x.png'
  );
});

test('extractCssUrls parses background-image urls cleanly', () => {
  const urls = utils.extractCssUrls(
    'linear-gradient(#000, #fff), url("/bg/hero.jpg"), url(\'https://cdn.site.org/a.webp\')',
    'https://example.com'
  );
  assert.deepEqual(urls, [
    'https://example.com/bg/hero.jpg',
    'https://cdn.site.org/a.webp'
  ]);
});

test('sanitizeFilename removes illegal characters and preserves/infers extension', () => {
  assert.equal(
    utils.sanitizeFilename('https://example.com/path/My Video:1?.mp4', 'video/mp4'),
    'My_Video_1.mp4'
  );
  assert.equal(
    utils.sanitizeFilename('https://example.com/download?id=99', 'image/webp', 'Wakacje 2026', 2),
    'download_2.webp'
  );
});

test('mergeMediaItems deduplicates by URL and preserves richest metadata', () => {
  const merged = utils.mergeMediaItems([
    { url: 'https://example.com/a.mp4', type: 'video', source: 'dom', width: 1280, height: 720, sizeBytes: 0 },
    { url: 'https://example.com/a.mp4', type: 'video', source: 'network', width: 0, height: 0, sizeBytes: 5242880, mimeType: 'video/mp4' }
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].source, 'both');
  assert.equal(merged[0].width, 1280);
  assert.equal(merged[0].sizeBytes, 5242880);
  assert.equal(merged[0].mimeType, 'video/mp4');
});
