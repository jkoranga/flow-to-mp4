import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { checkFlowSession } from '../src/flow/browser.mjs';
import { generateFlowVideo } from '../src/flow/generator.mjs';
import { runFlowToYouTubePipeline } from '../src/pipeline.mjs';
import { getValidAccessToken, loadTokenRecord } from '../src/youtube/oauth.mjs';
import { uploadVideoToYouTube } from '../src/youtube/uploader.mjs';

const server = new McpServer({
  name: 'flow-to-mp4',
  version: '1.0.0',
});

server.tool(
  'check_flow_session',
  'Check whether Google Flow (flow.google.com) is signed in inside the local Chrome profile.',
  {},
  async () => {
    const status = await checkFlowSession();
    return { content: [{ type: 'text', text: JSON.stringify(status, null, 2) }] };
  }
);

server.tool(
  'saved_youtube_channel',
  'Return the currently connected YouTube channel for automatic uploads.',
  {},
  async () => {
    const record = await loadTokenRecord();
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ connected: Boolean(record?.channel), channel: record?.channel || null }, null, 2),
        },
      ],
    };
  }
);

server.tool(
  'generate_flow_video',
  'Generate a video in Google Flow using a text prompt and download the MP4 locally with SHA-256 hash.',
  {
    prompt: z.string().min(1),
    aspectRatio: z.enum(['16:9', '9:16']).default('16:9'),
  },
  async ({ prompt, aspectRatio }) => {
    const result = await generateFlowVideo({ prompt, aspectRatio });
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  'upload_video_with_metadata',
  'Upload a local MP4 file to the connected YouTube channel with full metadata and duplicate protection.',
  {
    filePath: z.string().min(1),
    title: z.string().min(1).max(100),
    description: z.string().default(''),
    tags: z.array(z.string()).default([]),
    hashtags: z.string().default(''),
    mode: z.enum(['private', 'unlisted', 'public', 'scheduled']).default('private'),
    publishAt: z.string().datetime().optional(),
    audience: z.enum(['general', 'kids']).default('general'),
    containsSyntheticMedia: z.boolean().default(true),
  },
  async (args) => {
    const { accessToken, channel } = await getValidAccessToken();
    const result = await uploadVideoToYouTube({
      filePath: args.filePath,
      metadata: args,
      accessToken,
      channelId: channel.id,
    });
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  'generate_and_upload_flow_video',
  'End-to-end pipeline: generate a video in Google Flow from a prompt and automatically upload it to YouTube with metadata.',
  {
    prompt: z.string().min(1),
    aspectRatio: z.enum(['16:9', '9:16']).default('16:9'),
    title: z.string().min(1).max(100),
    description: z.string().default(''),
    tags: z.array(z.string()).default([]),
    hashtags: z.string().default(''),
    mode: z.enum(['private', 'unlisted', 'public', 'scheduled']).default('private'),
    publishAt: z.string().datetime().optional(),
    audience: z.enum(['general', 'kids']).default('general'),
    containsSyntheticMedia: z.boolean().default(true),
  },
  async ({ prompt, aspectRatio, ...metadata }) => {
    const result = await runFlowToYouTubePipeline({
      prompt,
      aspectRatio,
      metadata,
      autoUpload: true,
    });
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
