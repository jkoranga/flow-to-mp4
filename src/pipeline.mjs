import { generateFlowVideo } from './flow/generator.mjs';
import { getValidAccessToken } from './youtube/oauth.mjs';
import { uploadVideoToYouTube } from './youtube/uploader.mjs';

export async function runFlowToYouTubePipeline({
  prompt,
  aspectRatio = '16:9',
  metadata,
  autoUpload = true,
  outputDir,
  headless = false,
  onProgress,
}) {
  const generated = await generateFlowVideo({
    prompt,
    aspectRatio,
    outputDir,
    headless,
    onProgress,
  });

  if (!autoUpload) {
    return { generated, uploaded: null };
  }

  onProgress?.({ stage: 'authenticating', message: 'Refreshing YouTube channel credentials...' });
  const { accessToken, channel } = await getValidAccessToken();

  const uploaded = await uploadVideoToYouTube({
    filePath: generated.filePath,
    metadata,
    episodeId: generated.episodeId,
    accessToken,
    channelId: channel.id,
    onProgress,
  });

  return { generated, uploaded };
}
