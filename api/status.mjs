import { getOAuthConfig } from '../src/youtube/oauth.mjs';

export default async function handler(req, res) {
  const oauth = getOAuthConfig();
  res.status(200).json({
    runtime: 'vercel',
    flowAutomationAvailable: false,
    oauthConfigured: oauth.configured,
    youtubeChannel: null,
    receiptsCount: 0,
    note: 'Running on Vercel serverless. Use Local Worker (`npm start`) for Chrome Google Flow automation, or test metadata/upload simulation here.',
  });
}
