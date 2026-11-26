import { toPublicMediaUrl } from '../../storage';
import { toIconJson } from '../../utils/image';
import { BREATHING_LENGTH_MINUTES } from '../practice/practice.constants';
import { CategoryMap, PracticeDoc, toBreathingPattern } from '../practice/practice.serializer';

// Studio JSON (not the app card): includes drafts, admin-only counters and
// file details. Breathing icons live in `imageUrl` (SCHEMA.md), exposed as
// `iconUrl` here.

const placement = (p: PracticeDoc) => (p.isFeatured ? 'featured' : p.isRecommended ? 'recommended' : null);

const categoryOf = (p: PracticeDoc, categories: CategoryMap) => {
  const c = p.meditation?.categoryId ? categories.get(p.meditation.categoryId.toString()) : undefined;
  return c ? { id: c._id.toString(), name: c.name, slug: c.slug } : null;
};

// One row in the Meditation / Breathing tables.
export const toStudioRow = (p: PracticeDoc, categories: CategoryMap) => {
  const base = {
    id: p._id.toString(),
    type: p.type,
    title: p.title,
    status: p.status,
    isFeatured: p.isFeatured,
    isRecommended: p.isRecommended,
    placement: placement(p),
    playCount: p.playCount,
    updatedAt: p.updatedAt,
  };

  return p.type === 'meditation'
    ? {
        ...base,
        narratorName: p.meditation?.narratorName ?? null,
        category: categoryOf(p, categories),
        durationSeconds: p.meditation?.durationSeconds ?? null,
        coverUrl: toPublicMediaUrl(p.imageUrl),
      }
    : {
        ...base,
        subtitle: p.breathing?.subtitle ?? null,
        pattern: p.breathing ? toBreathingPattern(p.breathing) : null,
        sessionLengthsMinutes: [...BREATHING_LENGTH_MINUTES],
        iconUrl: toPublicMediaUrl(p.imageUrl),
      };
};

// Edit screen: every editable field plus Created / Updated / Plays and the
// audio file details with a short-lived preview URL.
export const toStudioDetail = (p: PracticeDoc, categories: CategoryMap, audioPreviewUrl: string | null) => ({
  id: p._id.toString(),
  type: p.type,
  title: p.title,
  description: p.description,
  status: p.status,
  isFeatured: p.isFeatured,
  isRecommended: p.isRecommended,
  placement: placement(p),
  playCount: p.playCount,
  publishedAt: p.publishedAt,
  createdAt: p.createdAt,
  updatedAt: p.updatedAt,
  meditation: p.meditation
    ? {
        categoryId: p.meditation.categoryId?.toString() ?? null,
        category: categoryOf(p, categories),
        narratorName: p.meditation.narratorName ?? null,
        style: p.meditation.style,
        coverUrl: toPublicMediaUrl(p.imageUrl),
        audio: p.meditation.audioUrl
          ? {
              fileName: p.meditation.audioFileName ?? null,
              sizeBytes: p.meditation.audioSizeBytes ?? null,
              codec: p.meditation.audioCodec ?? null,
              bitrateKbps: p.meditation.audioBitrateKbps ?? null,
              durationSeconds: p.meditation.durationSeconds ?? null,
              previewUrl: audioPreviewUrl,
            }
          : null,
      }
    : null,
  breathing: p.breathing
    ? {
        subtitle: p.breathing.subtitle ?? null,
        pattern: toBreathingPattern(p.breathing),
        sessionLengthsMinutes: [...BREATHING_LENGTH_MINUTES],
        iconUrl: toPublicMediaUrl(p.imageUrl),
        // { url, fileName, sizeBytes, width, height, format } or null
        icon: toIconJson(p.imageUrl, p.breathing),
      }
    : null,
});
