import fs from 'node:fs/promises';
import { sha256File, episodeIdFromHash } from '../flow/generator.mjs';
import {
  findDuplicateReceipt,
  getDefaultManifestPath,
  readManifest,
  recordUploadReceipt,
} from './manifest.mjs';
import { buildYouTubeVideoResource } from './metadata.mjs';

const UPLOAD_URL = 'https://www.googleapis.com/upload/youtube/v3/videos';
const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MiB chunks

export async function uploadVideoToYouTube({
  filePath,
  metadata,
  episodeId,
  accessToken,
  channelId,
  manifestPath = getDefaultManifestPath(),
  allowDuplicate = false,
  onProgress,
  fetchImpl = fetch,
}) {
  if (!accessToken) {
    throw new Error('YouTube accessToken is required for upload.');
  }

  const stat = await fs.stat(filePath);
  const sha256 = await sha256File(filePath);
  const resolvedEpisodeId = episodeId || episodeIdFromHash(sha256);
  const resource = buildYouTubeVideoResource(metadata);

  if (!allowDuplicate) {
    const manifest = await readManifest(manifestPath);
    const duplicate = findDuplicateReceipt(manifest, {
      episodeId: resolvedEpisodeId,
      sha256,
      title: resource.snippet.title,
    });
    if (duplicate) {
      const err = new Error(
        `Duplicate upload blocked: already uploaded as "${duplicate.title}" (${duplicate.videoId}).`
      );
      err.status = 409;
      err.duplicate = duplicate;
      throw err;
    }
  }

  onProgress?.({ stage: 'initiating', percent: 0, message: 'Starting YouTube resumable upload session...' });

  const initRes = await fetchImpl(`${UPLOAD_URL}?uploadType=resumable&part=snippet,status`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(stat.size),
      'X-Upload-Content-Type': 'video/mp4',
    },
    body: JSON.stringify(resource),
  });

  if (!initRes.ok) {
    throw new Error(`Failed to initiate YouTube upload (${initRes.status}): ${await initRes.text()}`);
  }

  const sessionUrl = initRes.headers.get('location');
  if (!sessionUrl) {
    throw new Error('YouTube resumable upload did not return a Location header.');
  }

  const fileHandle = await fs.open(filePath, 'r');
  let uploadedBytes = 0;
  let finalResponse = null;

  try {
    const buffer = Buffer.allocUnsafe(CHUNK_SIZE);
    while (uploadedBytes < stat.size) {
      const bytesToRead = Math.min(CHUNK_SIZE, stat.size - uploadedBytes);
      const { bytesRead } = await fileHandle.read(buffer, 0, bytesToRead, uploadedBytes);
      if (bytesRead === 0) break;

      const chunk = buffer.subarray(0, bytesRead);
      const start = uploadedBytes;
      const end = uploadedBytes + bytesRead - 1;

      const putRes = await fetchImpl(sessionUrl, {
        method: 'PUT',
        headers: {
          'Content-Length': String(bytesRead),
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Content-Type': 'video/mp4',
        },
        body: chunk,
      });

      uploadedBytes += bytesRead;
      const percent = Math.round((uploadedBytes / stat.size) * 100);
      onProgress?.({ stage: 'uploading', percent, message: `Uploading to YouTube (${percent}%)...` });

      if (putRes.status === 200 || putRes.status === 201) {
        finalResponse = await putRes.json();
        break;
      }
      if (putRes.status !== 308) {
        throw new Error(`YouTube chunk upload failed (${putRes.status}): ${await putRes.text()}`);
      }
    }
  } finally {
    await fileHandle.close();
  }

  if (!finalResponse?.id) {
    throw new Error('YouTube upload finished without returning a video ID.');
  }

  const videoId = finalResponse.id;
  const visibility = finalResponse.status?.privacyStatus || resource.status.privacyStatus;
  const receipt = {
    episodeId: resolvedEpisodeId,
    sha256,
    title: resource.snippet.title,
    channelId: channelId || finalResponse.snippet?.channelId || 'unknown',
    visibility,
    audience: resource.status.selfDeclaredMadeForKids ? 'kids' : 'general',
    containsSyntheticMedia: resource.status.containsSyntheticMedia,
    uploadedAt: new Date().toISOString(),
    videoId,
    watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
    studioUrl: `https://studio.youtube.com/video/${videoId}/edit`,
  };

  await recordUploadReceipt({
    receipt,
    videoFilePath: filePath,
    manifestPath,
  });

  onProgress?.({ stage: 'done', percent: 100, message: `Uploaded! Video ID: ${videoId}` });

  return {
    videoId,
    watchUrl: receipt.watchUrl,
    studioUrl: receipt.studioUrl,
    visibility,
    receipt,
  };
}
