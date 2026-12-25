import { getOAuthConfig } from '../src/youtube/oauth.mjs';

export default async function handler(req, res) {
  const oauth = getOAuthConfig();
  res.status(200).json({
    runtime: 'vercel',
    flowAutomationAvailable: false,
    oauthConfigured: oauth.configured,
    clientId: oauth.clientId || '',
    youtubeChannel: null,
    receiptsCount: 0,
    note: 'Running on Vercel. Connect your YouTube channel via Google OAuth (Client ID) to upload MP4s directly with metadata, or run `npm start` locally for Chrome Google Flow automation.',
  });
}
