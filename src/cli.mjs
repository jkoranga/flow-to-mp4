import fs from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { checkFlowSession, openLoginSession } from './flow/browser.mjs';
import { runFlowToYouTubePipeline } from './pipeline.mjs';
import { getValidAccessToken } from './youtube/oauth.mjs';
import { parseMetadataBundle } from './youtube/metadata.mjs';
import { uploadVideoToYouTube } from './youtube/uploader.mjs';

const [, , command, ...rest] = process.argv;

function loadEnvIfPresent() {
  return fs
    .readFile('.env', 'utf8')
    .then((raw) => {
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
    })
    .catch(() => {});
}

await loadEnvIfPresent();

if (command === 'login') {
  await openLoginSession();
} else if (command === 'status') {
  const session = await checkFlowSession();
  console.log(JSON.stringify(session, null, 2));
} else if (command === 'pipeline') {
  const { values } = parseArgs({
    args: rest,
    options: {
      prompt: { type: 'string', short: 'p' },
      aspect: { type: 'string', default: '16:9' },
      metadata: { type: 'string', short: 'm' },
      title: { type: 'string', short: 't' },
      description: { type: 'string', short: 'd', default: '' },
      tags: { type: 'string', default: '' },
      mode: { type: 'string', default: 'private' },
      'no-upload': { type: 'boolean', default: false },
    },
  });

  if (!values.prompt) {
    console.error('Usage: npm run pipeline -- --prompt "..." [--title "..."] [--metadata meta.json] [--aspect 9:16|16:9]');
    process.exit(1);
  }

  let metadata;
  if (values.metadata) {
    const raw = await fs.readFile(values.metadata, 'utf8');
    metadata = parseMetadataBundle(raw);
    metadata = {
      title: metadata.snippet.title,
      description: metadata.snippet.description,
      tags: metadata.snippet.tags,
      mode: metadata.status.privacyStatus,
      audience: metadata.status.selfDeclaredMadeForKids ? 'kids' : 'general',
      containsSyntheticMedia: metadata.status.containsSyntheticMedia,
    };
  } else {
    metadata = {
      title: values.title || values.prompt.slice(0, 90),
      description: values.description,
      tags: values.tags,
      mode: values.mode,
      containsSyntheticMedia: true,
    };
  }

  const result = await runFlowToYouTubePipeline({
    prompt: values.prompt,
    aspectRatio: values.aspect,
    metadata,
    autoUpload: !values['no-upload'],
    onProgress: (ev) => console.log(`[${ev.stage}] ${ev.message}`),
  });

  console.log('\nPipeline complete:\n', JSON.stringify(result, null, 2));
} else if (command === 'upload') {
  const { values } = parseArgs({
    args: rest,
    options: {
      file: { type: 'string', short: 'f' },
      metadata: { type: 'string', short: 'm' },
      title: { type: 'string', short: 't' },
      description: { type: 'string', short: 'd', default: '' },
      mode: { type: 'string', default: 'private' },
    },
  });

  if (!values.file) {
    console.error('Usage: npm run upload -- --file output/video.mp4 [--metadata meta.json | --title "..."]');
    process.exit(1);
  }

  let metadata;
  if (values.metadata) {
    const raw = await fs.readFile(values.metadata, 'utf8');
    const parsed = JSON.parse(raw);
    metadata = parsed;
  } else {
    metadata = {
      title: values.title || 'Google Flow Video',
      description: values.description,
      mode: values.mode,
      containsSyntheticMedia: true,
    };
  }

  const { accessToken, channel } = await getValidAccessToken();
  const result = await uploadVideoToYouTube({
    filePath: values.file,
    metadata,
    accessToken,
    channelId: channel.id,
    onProgress: (ev) => console.log(`[${ev.stage}] ${ev.message}`),
  });
  console.log('\nUpload complete:\n', JSON.stringify(result, null, 2));
} else {
  console.log('Commands: login | status | pipeline | upload');
}
