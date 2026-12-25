import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildYouTubeVideoResource, parseMetadataBundle } from '../src/youtube/metadata.mjs';
import { uploadVideoToYouTube } from '../src/youtube/uploader.mjs';

test('buildYouTubeVideoResource normalizes Hindi metadata, hashtags, and synthetic media', () => {
  const resource = buildYouTubeVideoResource({
    title: 'हिमालय की सुबह — AI Video',
    description: 'सुंदर पहाड़ों का दृश्य\n#shorts #himalayas',
    tags: 'ai video, google flow, himalayas',
    hashtags: '#cinematic',
    mode: 'private',
    audience: 'general',
  });

  assert.equal(resource.snippet.defaultLanguage, 'hi');
  assert.equal(resource.snippet.defaultAudioLanguage, 'hi');
  assert.ok(resource.snippet.description.includes('#shorts'));
  assert.ok(resource.snippet.description.includes('#cinematic'));
  assert.deepEqual(resource.snippet.tags, ['ai video', 'google flow', 'himalayas']);
  assert.equal(resource.status.privacyStatus, 'private');
  assert.equal(resource.status.selfDeclaredMadeForKids, false);
  assert.equal(resource.status.containsSyntheticMedia, true);
});

test('parseMetadataBundle selects short or long variant', () => {
  const bundle = {
    tags: ['shared', 'flow'],
    short: {
      title: 'Short Version',
      description: 'Vertical short',
      mode: 'unlisted',
    },
    long: {
      title: 'Long Version',
      description: 'Landscape video',
      mode: 'public',
    },
  };

  const shortRes = parseMetadataBundle(bundle, 'short');
  assert.equal(shortRes.snippet.title, 'Short Version');
  assert.equal(shortRes.status.privacyStatus, 'unlisted');

  const longRes = parseMetadataBundle(bundle, 'long');
  assert.equal(longRes.snippet.title, 'Long Version');
  assert.equal(longRes.status.privacyStatus, 'public');
});

test('uploadVideoToYouTube performs resumable upload, writes receipt, and blocks duplicates', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'flow-to-mp4-test-'));
  const mp4Path = path.join(tmpDir, 'sample.mp4');
  const manifestPath = path.join(tmpDir, 'manifest.json');
  await fs.writeFile(mp4Path, Buffer.from('00000018ftypmp4200000000mp42isom', 'utf8'));

  const mockFetch = async (url, opts) => {
    if (opts.method === 'POST' && url.includes('uploadType=resumable')) {
      return new Response('', {
        status: 200,
        headers: { location: 'https://upload.example.test/session/123' },
      });
    }
    if (opts.method === 'PUT' && url === 'https://upload.example.test/session/123') {
      return new Response(
        JSON.stringify({
          id: 'yt_abc123',
          snippet: { channelId: 'UC_TEST' },
          status: { privacyStatus: 'private' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected fetch: ${opts.method} ${url}`);
  };

  const result = await uploadVideoToYouTube({
    filePath: mp4Path,
    metadata: { title: 'Test Flow Render', description: 'Mock upload', mode: 'private' },
    accessToken: 'mock-token',
    channelId: 'UC_TEST',
    manifestPath,
    fetchImpl: mockFetch,
  });

  assert.equal(result.videoId, 'yt_abc123');
  assert.equal(result.watchUrl, 'https://www.youtube.com/watch?v=yt_abc123');

  const receiptRaw = await fs.readFile(path.join(tmpDir, 'YouTube-Receipt.json'), 'utf8');
  const receipt = JSON.parse(receiptRaw);
  assert.equal(receipt.videoId, 'yt_abc123');
  assert.equal(receipt.channelId, 'UC_TEST');

  // Second upload of same file/title must be blocked with 409
  await assert.rejects(
    () =>
      uploadVideoToYouTube({
        filePath: mp4Path,
        metadata: { title: 'Test Flow Render', description: 'Mock upload', mode: 'private' },
        accessToken: 'mock-token',
        channelId: 'UC_TEST',
        manifestPath,
        fetchImpl: mockFetch,
      }),
    (err) => err.status === 409
  );
});
