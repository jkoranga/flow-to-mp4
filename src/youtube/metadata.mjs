import { z } from 'zod';

function detectLanguage(...texts) {
  return texts.some((t) => /[\u0900-\u097F]/.test(String(t || ''))) ? 'hi' : 'en';
}

function splitHashtags(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const hashtagLine = /^\s*(?:#[\p{L}\p{M}\p{N}_]+\s*)+$/u;
  const hashtags = lines
    .filter((line) => hashtagLine.test(line))
    .join(' ')
    .trim();
  const description = lines
    .filter((line) => !hashtagLine.test(line))
    .join('\n')
    .trim();
  return { description, hashtags };
}

function normalizeTagList(input) {
  const raw = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(',')
      : [];
  const cleaned = [...new Set(raw.map((t) => String(t).trim()).filter(Boolean))];
  const bounded = [];
  let totalLen = 0;
  for (const tag of cleaned) {
    const nextLen = totalLen + (bounded.length ? 1 : 0) + tag.length;
    if (nextLen > 500) break;
    bounded.push(tag);
    totalLen = nextLen;
  }
  return bounded;
}

function normalizeHashtags(input, inlineHashtags = '') {
  const raw = Array.isArray(input)
    ? input.join(' ')
    : typeof input === 'string'
      ? input
      : '';
  const combined = `${inlineHashtags} ${raw}`
    .split(/[\s,]+/)
    .map((h) => h.trim())
    .filter(Boolean)
    .map((h) => (h.startsWith('#') ? h : `#${h}`));
  return [...new Set(combined)].slice(0, 15).join(' ');
}

export const metadataInputSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(100, 'Title must be <= 100 characters'),
  description: z.string().max(5000).default(''),
  tags: z.union([z.array(z.string()), z.string()]).default([]),
  hashtags: z.union([z.array(z.string()), z.string()]).default(''),
  mode: z.enum(['private', 'unlisted', 'public', 'scheduled']).default('private'),
  publishAt: z.string().datetime().optional(),
  audience: z.enum(['general', 'kids']).default('general'),
  categoryId: z.string().regex(/^\d{1,3}$/).default('22'),
  defaultLanguage: z.string().min(2).max(20).optional(),
  defaultAudioLanguage: z.string().min(2).max(20).optional(),
  containsSyntheticMedia: z.boolean().default(true),
  license: z.enum(['youtube', 'creativeCommon']).default('youtube'),
  embeddable: z.boolean().default(true),
  publicStatsViewable: z.boolean().default(true),
});

export function buildYouTubeVideoResource(rawInput) {
  const input = metadataInputSchema.parse(rawInput);

  if (input.mode === 'scheduled' && !input.publishAt) {
    throw new Error('Scheduled uploads require a valid ISO-8601 publishAt timestamp.');
  }
  if (input.publishAt && input.mode !== 'scheduled' && input.mode !== 'private') {
    throw new Error('Scheduled uploads must use mode "scheduled" or "private".');
  }

  const { description: baseDesc, hashtags: inlineTags } = splitHashtags(input.description);
  const hashtags = normalizeHashtags(input.hashtags, inlineTags);
  const fullDescription = [baseDesc, hashtags].filter(Boolean).join('\n\n').slice(0, 5000);
  const tags = normalizeTagList(input.tags);

  const inferredLang = detectLanguage(input.title, fullDescription);
  const defaultLanguage = input.defaultLanguage || inferredLang;
  const defaultAudioLanguage = input.defaultAudioLanguage || defaultLanguage;

  const privacyStatus = input.mode === 'scheduled' ? 'private' : input.mode;

  const status = {
    privacyStatus,
    selfDeclaredMadeForKids: input.audience === 'kids',
    containsSyntheticMedia: input.containsSyntheticMedia,
    license: input.license,
    embeddable: input.embeddable,
    publicStatsViewable: input.publicStatsViewable,
  };

  if (input.mode === 'scheduled' && input.publishAt) {
    status.publishAt = input.publishAt;
  }

  return {
    snippet: {
      title: input.title,
      description: fullDescription,
      tags,
      categoryId: input.categoryId,
      defaultLanguage,
      defaultAudioLanguage,
    },
    status,
  };
}

export function parseMetadataBundle(raw, variant = 'short') {
  const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!obj || typeof obj !== 'object') {
    throw new Error('Metadata must be a JSON object.');
  }

  if (obj.short || obj.long) {
    const selected = obj[variant] || obj.short || obj.long;
    return buildYouTubeVideoResource({
      ...obj,
      ...selected,
      mode: selected.mode ?? selected.visibility ?? obj.mode ?? obj.visibility ?? 'private',
      audience: selected.audience ?? obj.audience ?? 'general',
    });
  }

  return buildYouTubeVideoResource({
    ...obj,
    mode: obj.mode ?? obj.visibility ?? 'private',
  });
}
