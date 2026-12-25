import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

export const FLOW_URL = 'https://flow.google.com';

export function getProfileDir() {
  const configured = process.env.FLOW_PROFILE_DIR?.trim();
  if (configured) {
    return configured.startsWith('~')
      ? path.join(os.homedir(), configured.slice(1))
      : path.resolve(configured);
  }
  return path.join(os.homedir(), '.flow-to-mp4', 'chrome-profile');
}

export function getOutputDir() {
  const configured = process.env.FLOW_OUTPUT_DIR?.trim();
  return configured ? path.resolve(configured) : path.resolve(process.cwd(), 'output');
}

export async function launchFlowContext({ headless = false } = {}) {
  const profileDir = getProfileDir();
  await fs.mkdir(profileDir, { recursive: true });

  const channel = process.env.FLOW_CHROME_CHANNEL?.trim() || 'chrome';
  const launchOptions = {
    headless,
    acceptDownloads: true,
    viewport: { width: 1366, height: 900 },
    args: [
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
    ],
  };

  try {
    return await chromium.launchPersistentContext(profileDir, {
      ...launchOptions,
      channel,
    });
  } catch {
    // Fallback to bundled Chromium if system Chrome is unavailable
    return await chromium.launchPersistentContext(profileDir, launchOptions);
  }
}

export async function openLoginSession() {
  const context = await launchFlowContext({ headless: false });
  const page = context.pages()[0] || (await context.newPage());
  await page.goto(FLOW_URL, { waitUntil: 'domcontentloaded' });

  console.log('\n[flow-to-mp4] Chrome opened at https://flow.google.com');
  console.log('[flow-to-mp4] Sign in to your Google account and open or create a Flow project.');
  console.log('[flow-to-mp4] Close the Chrome window or press Ctrl+C when done.\n');

  await new Promise((resolve) => {
    context.on('close', resolve);
  });
}

export async function checkFlowSession() {
  const context = await launchFlowContext({ headless: true });
  try {
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(FLOW_URL, { waitUntil: 'networkidle', timeout: 30000 });
    const url = page.url();
    const signedIn = !url.includes('accounts.google.com');
    const title = await page.title();
    return {
      signedIn,
      url,
      title,
      profileDir: getProfileDir(),
    };
  } finally {
    await context.close();
  }
}
