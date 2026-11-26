import { Types } from 'mongoose';
import { TCategory } from '../category/category.interface';
import { TBreathingPattern, TPractice } from './practice.interface';
import { BREATHING_LENGTH_MINUTES } from './practice.constants';

export type PracticeDoc = TPractice & { _id: Types.ObjectId };
export type CategoryDoc = TCategory & { _id: Types.ObjectId };
export type CategoryMap = Map<string, CategoryDoc>;

export const toCategoryRef = (c: CategoryDoc) => ({
  id: c._id.toString(),
  name: c.name,
  slug: c.slug,
  color: c.color ?? null,
});

export const toCategory = (c: CategoryDoc) => ({
  ...toCategoryRef(c),
  description: c.description,
  iconUrl: c.iconUrl,
  sortOrder: c.sortOrder,
});

// Pattern text ("4 · 2 · 6") and cycles per minute are computed, not stored
// (SPEC §2). Zero-length holds are left out of the text.
export const toBreathingPattern = (b: TBreathingPattern) => {
  const phases = [b.inhaleSec, b.holdInSec, b.exhaleSec, b.holdOutSec].map((s) => s || 0);
  const cycleSeconds = phases.reduce((sum, s) => sum + s, 0);

  return {
    inhaleSec: phases[0],
    holdInSec: phases[1],
    exhaleSec: phases[2],
    holdOutSec: phases[3],
    text: phases.filter((s) => s > 0).join(' · '),
    cyclesPerMinute: cycleSeconds ? Math.round((60 / cycleSeconds) * 10) / 10 : null,
  };
};

// The one shape every practice list returns. Fields that don't apply to a
// type are null, so the app can render any card the same way.
export const toPracticeCard = (p: PracticeDoc, categories: CategoryMap) => {
  const category = p.meditation?.categoryId
    ? categories.get(p.meditation.categoryId.toString())
    : undefined;

  return {
    id: p._id.toString(),
    type: p.type,
    title: p.title,
    imageUrl: p.imageUrl || null,
    durationSeconds: p.meditation?.durationSeconds ?? null,
    pattern: p.breathing ? toBreathingPattern(p.breathing) : null,
    subtitle: p.breathing?.subtitle ?? null,
    narratorName: p.meditation?.narratorName ?? null,
    category: category ? toCategoryRef(category) : null,
  };
};

export type PracticeCard = ReturnType<typeof toPracticeCard>;

// Detail screen: the card plus everything needed to play it. Audio fields
// are here only, which is why the detail route sits behind requirePremium.
export const toPracticeDetail = (
  p: PracticeDoc,
  categories: CategoryMap,
  { isFavorite }: { isFavorite: boolean },
) => ({
  ...toPracticeCard(p, categories),
  description: p.description,
  isFavorite,
  style: p.meditation?.style ?? null,
  audio: p.meditation
    ? {
        url: p.meditation.audioUrl || null,
        durationSeconds: p.meditation.durationSeconds ?? null,
        codec: p.meditation.audioCodec ?? null,
        bitrateKbps: p.meditation.audioBitrateKbps ?? null,
        sizeBytes: p.meditation.audioSizeBytes ?? null,
      }
    : null,
  sessionLengthsMinutes: p.breathing ? [...BREATHING_LENGTH_MINUTES] : null,
  publishedAt: p.publishedAt,
});
