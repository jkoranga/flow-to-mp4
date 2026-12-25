import { buildYouTubeVideoResource, parseMetadataBundle } from '../src/youtube/metadata.mjs';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const resource = body.bundle
      ? parseMetadataBundle(body.bundle, body.variant || 'short')
      : buildYouTubeVideoResource(body);

    const tagsJoined = resource.snippet.tags.join(', ');
    res.status(200).json({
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
    res.status(400).json({
      valid: false,
      error: err.message || 'Invalid metadata',
    });
  }
}
