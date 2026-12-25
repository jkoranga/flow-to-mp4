import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { FLOW_URL, getOutputDir, launchFlowContext } from './browser.mjs';

export async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export function episodeIdFromHash(sha256) {
  return `ep-${String(sha256).slice(0, 16).toLowerCase()}`;
}

async function pickPromptInput(page) {
  const selectors = [
    'textarea[placeholder*="Describe"]',
    'textarea[placeholder*="prompt" i]',
    'textarea[aria-label*="prompt" i]',
    '[contenteditable="true"][role="textbox"]',
    'textarea',
  ];
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    if (await locator.count()) {
      await locator.waitFor({ state: 'visible', timeout: 10000 });
      return locator;
    }
  }
  throw new Error('Could not find Google Flow prompt input. Make sure you are signed in and inside a Flow project.');
}

async function clickAspectRatioIfRequested(page, aspectRatio) {
  if (!aspectRatio) return;
  const label = aspectRatio === '9:16' ? /9:16|portrait|vertical/i : /16:9|landscape|horizontal/i;
  const button = page.getByRole('button', { name: label }).first();
  if (await button.count()) {
    await button.click().catch(() => {});
  }
}

async function clickGenerateButton(page) {
  const candidates = [
    page.getByRole('button', { name: /generate|create|send/i }).first(),
    page.locator('button[aria-label*="Generate" i]').first(),
    page.locator('button[type="submit"]').first(),
  ];
  for (const btn of candidates) {
    if (await btn.count()) {
      await btn.click();
      return;
    }
  }
  await page.keyboard.press('Enter');
}

async function waitForGeneratedVideoDownload(page, outputDir, filenamePrefix, timeoutMs, onProgress) {
  const deadline = Date.now() + timeoutMs;
  onProgress?.({ stage: 'generating', message: 'Waiting for Google Flow to finish rendering video...' });

  while (Date.now() < deadline) {
    // Check if a download button or video element appeared
    const downloadBtn = page.getByRole('button', { name: /download/i }).first();
    if ((await downloadBtn.count()) && (await downloadBtn.isVisible().catch(() => false))) {
      onProgress?.({ stage: 'downloading', message: 'Downloading rendered MP4 from Google Flow...' });
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 60000 }),
        downloadBtn.click(),
      ]);
      const suggested = download.suggestedFilename() || `${filenamePrefix}.mp4`;
      const targetPath = path.join(outputDir, `${filenamePrefix}-${suggested.replace(/[^a-zA-Z0-9._-]/g, '_')}`);
      await download.saveAs(targetPath);
      return targetPath;
    }

    // Fallback: check for direct <video src="..."> element
    const videoEl = page.locator('video[src]').first();
    if (await videoEl.count()) {
      const src = await videoEl.getAttribute('src');
      if (src && (src.startsWith('http://') || src.startsWith('https://'))) {
        onProgress?.({ stage: 'downloading', message: 'Fetching rendered video stream...' });
        const response = await page.request.get(src);
        if (response.ok()) {
          const buffer = await response.body();
          const targetPath = path.join(outputDir, `${filenamePrefix}.mp4`);
          await fs.writeFile(targetPath, buffer);
          return targetPath;
        }
      }
    }

    await page.waitForTimeout(3000);
  }

  throw new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for Google Flow video output.`);
}

export async function generateFlowVideo({
  prompt,
  aspectRatio = '16:9',
  outputDir = getOutputDir(),
  filenamePrefix = `flow-${Date.now()}`,
  timeoutMs = 5 * 60 * 1000,
  headless = false,
  onProgress,
}) {
  if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
    throw new Error('A non-empty video prompt is required.');
  }

  await fs.mkdir(outputDir, { recursive: true });
  onProgress?.({ stage: 'launching', message: 'Opening Google Flow in Chrome...' });

  const context = await launchFlowContext({ headless });
  try {
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(FLOW_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });

    if (page.url().includes('accounts.google.com')) {
      throw new Error('Not signed in to Google Flow. Run `npm run login` first and sign in manually.');
    }

    onProgress?.({ stage: 'prompting', message: 'Submitting prompt to Google Flow...' });
    const input = await pickPromptInput(page);
    await input.click();
    await input.fill(prompt.trim());

    await clickAspectRatioIfRequested(page, aspectRatio);
    await clickGenerateButton(page);

    const filePath = await waitForGeneratedVideoDownload(page, outputDir, filenamePrefix, timeoutMs, onProgress);
    const stat = await fs.stat(filePath);
    const sha256 = await sha256File(filePath);
    const episodeId = episodeIdFromHash(sha256);

    onProgress?.({ stage: 'ready', message: `Video ready: ${path.basename(filePath)} (${episodeId})` });

    return {
      filePath,
      fileName: path.basename(filePath),
      sizeBytes: stat.size,
      sha256,
      episodeId,
      prompt: prompt.trim(),
      aspectRatio,
      generatedAt: new Date().toISOString(),
    };
  } finally {
    await context.close();
  }
}
