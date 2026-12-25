import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export function getDefaultManifestPath() {
  return path.join(os.homedir(), '.flow-to-mp4', 'manifest.json');
}

export function normalizeTitleKey(title) {
  return String(title || '')
    .trim()
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ');
}

export async function readManifest(manifestPath = getDefaultManifestPath()) {
  try {
    const raw = await fs.readFile(manifestPath, 'utf8');
    const data = JSON.parse(raw);
    if (data && data.version === 1 && Array.isArray(data.receipts)) {
      return { version: 1, receipts: data.receipts.slice(-500) };
    }
  } catch {
    // Missing or unreadable manifest starts fresh
  }
  return { version: 1, receipts: [] };
}

export async function writeManifest(manifest, manifestPath = getDefaultManifestPath()) {
  await fs.mkdir(path.dirname(manifestPath), { recursive: true });
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
}

export function findDuplicateReceipt(manifest, { episodeId, sha256, title }) {
  const targetTitle = normalizeTitleKey(title);
  const targetHash = String(sha256 || '').toLowerCase();

  return manifest.receipts.find((r) => {
    if (episodeId && r.episodeId === episodeId) return true;
    if (targetHash && String(r.sha256 || '').toLowerCase() === targetHash) return true;
    if (targetTitle && normalizeTitleKey(r.title) === targetTitle) return true;
    return false;
  });
}

export async function recordUploadReceipt({
  receipt,
  videoFilePath,
  manifestPath = getDefaultManifestPath(),
}) {
  const manifest = await readManifest(manifestPath);
  manifest.receipts = [...manifest.receipts.slice(-499), receipt];
  await writeManifest(manifest, manifestPath);

  if (videoFilePath) {
    const receiptFile = path.join(path.dirname(videoFilePath), 'YouTube-Receipt.json');
    await fs.writeFile(receiptFile, JSON.stringify(receipt, null, 2), 'utf8');
  }

  return receipt;
}
