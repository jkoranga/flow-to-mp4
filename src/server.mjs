import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFlowSession } from './flow/browser.mjs';
import { runFlowToYouTubePipeline } from './pipeline.mjs';
import { buildYouTubeVideoResource, parseMetadataBundle } from './youtube/metadata.mjs';
import { readManifest } from './youtube/manifest.mjs';
import {
  createPkceAuthUrl,
  disconnectYouTube,
  exchangeAuthCode,
  getOAuthConfig,
  loadTokenRecord,
} from './youtube/oauth.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, '../web');

async function loadEnvIfPresent() {
  try {
    const raw = await fs.readFile(path.resolve(__dirname, '../.env'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq > 0) {
        const k = trimmed.slice(0, eq).trim();
        const v = trimmed.slice(eq + 1).trim();
        if (!(k in process.env)) process.env[k] = v;
      }
    }
  } catch {
    // .env optional
  }
}

await loadEnvIfPresent();

const pendingOAuth = new Map();
const jobs = new Map();

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    try {
      if (req.method === 'GET' && url.pathname === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method === 'GET' && url.pathname === '/') {
        const html = await fs.readFile(path.join(webDir, 'index.html'), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/status') {
        const oauth = getOAuthConfig();
        const tokenRecord = await loadTokenRecord();
        const manifest = await readManifest();
        sendJson(res, 200, {
          runtime: 'local',
          flowAutomationAvailable: true,
          oauthConfigured: oauth.configured,
          clientId: oauth.clientId || '',
          youtubeChannel: tokenRecord?.channel || null,
          receiptsCount: manifest.receipts.length,
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/metadata-preview') {
        const body = await readJsonBody(req);
        try {
          const resource = body.bundle
            ? parseMetadataBundle(body.bundle, body.variant || 'short')
            : buildYouTubeVideoResource(body);
          const tagsJoined = resource.snippet.tags.join(', ');
          sendJson(res, 200, {
            valid: true,
            resource,
            stats: {
              titleLength: resource.snippet.title.length,
              descriptionLength: resource.snippet.description.length,
              tagsLength: tagsJoined.length,
              tagCount: resource.snippet.tags.length,
              detectedLanguage: resource.snippet.defaultLanguage,
            },
          });
        } catch (err) {
          sendJson(res, 400, { valid: false, error: err.message || 'Invalid metadata' });
        }
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/flow/session') {
        const session = await checkFlowSession();
        sendJson(res, 200, session);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/youtube/auth') {
        const { url: authUrl, state, codeVerifier } = createPkceAuthUrl();
        pendingOAuth.set(state, { codeVerifier, createdAt: Date.now() });
        res.writeHead(302, { Location: authUrl });
        res.end();
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/youtube/callback') {
        const code = url.searchParams.get('code');
        const state = url.searchParams.get('state');
        const pending = state ? pendingOAuth.get(state) : null;
        if (!code || !pending) {
          sendJson(res, 400, { error: 'Invalid or expired OAuth state.' });
          return;
        }
        pendingOAuth.delete(state);
        await exchangeAuthCode({ code, codeVerifier: pending.codeVerifier });
        res.writeHead(302, { Location: '/?connected=1' });
        res.end();
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/youtube/disconnect') {
        await disconnectYouTube();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/receipts') {
        const manifest = await readManifest();
        sendJson(res, 200, { receipts: [...manifest.receipts].reverse() });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/jobs') {
        const body = await readJsonBody(req);
        const jobId = crypto.randomUUID();
        const job = {
          id: jobId,
          status: 'running',
          stage: 'queued',
          percent: 0,
          message: 'Starting Google Flow pipeline...',
          createdAt: new Date().toISOString(),
          result: null,
          error: null,
        };
        jobs.set(jobId, job);

        runFlowToYouTubePipeline({
          prompt: body.prompt,
          aspectRatio: body.aspectRatio || '16:9',
          metadata: body.metadata,
          autoUpload: body.autoUpload !== false,
          onProgress: (ev) => {
            job.stage = ev.stage || job.stage;
            if (typeof ev.percent === 'number') job.percent = ev.percent;
            if (ev.message) job.message = ev.message;
          },
        })
          .then((result) => {
            job.status = 'completed';
            job.stage = 'done';
            job.percent = 100;
            job.result = result;
            job.message = result.uploaded
              ? `Uploaded to YouTube: ${result.uploaded.watchUrl}`
              : `Generated MP4: ${result.generated.fileName}`;
          })
          .catch((err) => {
            job.status = 'failed';
            job.error = err.message || String(err);
            job.message = job.error;
          });

        sendJson(res, 202, { jobId });
        return;
      }

      if (req.method === 'GET' && url.pathname.startsWith('/api/jobs/')) {
        const jobId = url.pathname.slice('/api/jobs/'.length);
        const job = jobs.get(jobId);
        if (!job) {
          sendJson(res, 404, { error: 'Job not found' });
          return;
        }
        sendJson(res, 200, job);
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.message || 'Internal Server Error' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3737);
  const server = createServer();
  server.listen(port, () => {
    console.log(`\n[flow-to-mp4] Control Panel running at http://localhost:${port}\n`);
  });
}
