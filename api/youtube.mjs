import {
  createPkceAuthUrl,
  exchangeAuthCode,
  getOAuthConfig,
} from '../src/youtube/oauth.mjs';

export default async function handler(req, res) {
  const oauth = getOAuthConfig();
  if (!oauth.configured) {
    res.status(400).json({
      error: 'Server OAuth not configured. Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in Vercel Environment Variables, or use Browser OAuth with a Google Web Client ID.',
    });
    return;
  }

  const url = new URL(req.url || '/', `https://${req.headers.host || 'localhost'}`);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');

  if (!code) {
    const { url: authUrl, state: newState, codeVerifier } = createPkceAuthUrl();
    res.setHeader(
      'Set-Cookie',
      `__Host-yt-pkce=${encodeURIComponent(JSON.stringify({ state: newState, codeVerifier }))}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600`
    );
    res.writeHead(302, { Location: authUrl });
    res.end();
    return;
  }

  const cookieHeader = req.headers.cookie || '';
  const match = cookieHeader.match(/__Host-yt-pkce=([^;]+)/);
  let saved = null;
  try {
    saved = match ? JSON.parse(decodeURIComponent(match[1])) : null;
  } catch {
    saved = null;
  }

  if (!saved || saved.state !== state) {
    res.status(400).json({ error: 'Invalid or expired OAuth state cookie.' });
    return;
  }

  try {
    const record = await exchangeAuthCode({ code, codeVerifier: saved.codeVerifier });
    res.setHeader(
      'Set-Cookie',
      `__Host-yt-channel=${encodeURIComponent(JSON.stringify(record.channel))}; Path=/; Secure; SameSite=Lax; Max-Age=86400`
    );
    res.writeHead(302, { Location: '/?connected=1' });
    res.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
