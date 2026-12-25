import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const CHANNELS_ENDPOINT = 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true';
const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
];

export function getTokenStorePath() {
  return path.join(os.homedir(), '.flow-to-mp4', 'youtube-tokens.enc.json');
}

function getEncryptionKey() {
  const hex = process.env.YOUTUBE_ENCRYPTION_KEY?.trim() || '';
  if (/^[a-f0-9]{64}$/i.test(hex)) {
    return Buffer.from(hex, 'hex');
  }
  // Derive a deterministic local key if env var isn't set (warns on production use)
  return crypto.createHash('sha256').update(`${os.hostname()}:${os.userInfo().username}:flow-to-mp4`).digest();
}

function sealJson(data) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('flow-to-mp4-youtube'));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
  return {
    iv: iv.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
    data: encrypted.toString('base64url'),
  };
}

function openJson(payload) {
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64url'));
  decipher.setAAD(Buffer.from('flow-to-mp4-youtube'));
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.data, 'base64url')),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString('utf8'));
}

export function getOAuthConfig() {
  const clientId = process.env.YOUTUBE_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim() || '';
  const redirectUri =
    process.env.YOUTUBE_REDIRECT_URI?.trim() ||
    `http://localhost:${process.env.PORT || 3737}/api/youtube/callback`;
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    redirectUri,
  };
}

export function createPkceAuthUrl() {
  const { configured, clientId, redirectUri } = getOAuthConfig();
  if (!configured) {
    throw new Error('YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET must be set in .env');
  }
  const state = crypto.randomBytes(24).toString('base64url');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return {
    url: `${AUTH_ENDPOINT}?${params.toString()}`,
    state,
    codeVerifier,
  };
}

export async function exchangeAuthCode({ code, codeVerifier, fetchImpl = fetch }) {
  const { clientId, clientSecret, redirectUri } = getOAuthConfig();
  const res = await fetchImpl(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    }),
  });
  if (!res.ok) {
    throw new Error(`OAuth token exchange failed (${res.status}): ${await res.text()}`);
  }
  const tokens = await res.json();
  const channel = await fetchChannelInfo(tokens.access_token, fetchImpl);
  const record = {
    refreshToken: tokens.refresh_token,
    accessToken: tokens.access_token,
    expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000,
    channel,
    updatedAt: new Date().toISOString(),
  };
  await saveTokenRecord(record);
  return record;
}

export async function fetchChannelInfo(accessToken, fetchImpl = fetch) {
  const res = await fetchImpl(CHANNELS_ENDPOINT, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch YouTube channel (${res.status})`);
  }
  const data = await res.json();
  const item = data.items?.[0];
  if (!item) {
    throw new Error('No YouTube channel found on this Google account.');
  }
  return {
    id: item.id,
    title: item.snippet?.title || 'YouTube Channel',
    thumbnail: item.snippet?.thumbnails?.default?.url || '',
  };
}

export async function saveTokenRecord(record, storePath = getTokenStorePath()) {
  await fs.mkdir(path.dirname(storePath), { recursive: true });
  await fs.writeFile(storePath, JSON.stringify(sealJson(record), null, 2), 'utf8');
}

export async function loadTokenRecord(storePath = getTokenStorePath()) {
  try {
    const raw = await fs.readFile(storePath, 'utf8');
    return openJson(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function getValidAccessToken({ fetchImpl = fetch, storePath = getTokenStorePath() } = {}) {
  const record = await loadTokenRecord(storePath);
  if (!record || !record.refreshToken) {
    throw new Error('No connected YouTube channel. Connect via the Web UI (/api/youtube/auth) first.');
  }

  if (record.accessToken && record.expiresAt && record.expiresAt - Date.now() > 60_000) {
    return { accessToken: record.accessToken, channel: record.channel };
  }

  const { clientId, clientSecret } = getOAuthConfig();
  const res = await fetchImpl(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: record.refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  if (!res.ok) {
    throw new Error(`Failed to refresh YouTube token (${res.status}): ${await res.text()}`);
  }

  const refreshed = await res.json();
  const updated = {
    ...record,
    accessToken: refreshed.access_token,
    expiresAt: Date.now() + (refreshed.expires_in || 3600) * 1000,
    updatedAt: new Date().toISOString(),
  };
  await saveTokenRecord(updated, storePath);
  return { accessToken: updated.accessToken, channel: updated.channel };
}

export async function disconnectYouTube(storePath = getTokenStorePath()) {
  await fs.rm(storePath, { force: true });
}
