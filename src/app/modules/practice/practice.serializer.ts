import { Types } from 'mongoose';
import { TCategory } from '../category/category.interface';
import { TBreathingPattern, TPractice } from './practice.interface';
import { BREATHING_LENGTH_MINUTES } from './practice.constants';
import { toPublicMediaUrl } from '../../storage';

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
  iconUrl: toPublicMediaUrl(c.iconUrl),
  sortOrder: c.sortOrder,
});

export type BreathingPhase = { type: 'inhale' | 'hold' | 'exhale'; seconds: number };

// The cycle in order, zero-length phases left out, for driving the animation.
export const toBreathingPhases = (b: TBreathingPattern): BreathingPhase[] =>
  (
    [
      { type: 'inhale', seconds: b.inhaleSec || 0 },
      { type: 'hold', seconds: b.holdInSec || 0 },
      { type: 'exhale', seconds: b.exhaleSec || 0 },
      { type: 'hold', seconds: b.holdOutSec || 0 },
    ] as BreathingPhase[]
  ).filter((p) => p.seconds > 0);

// Pattern text ("4 · 2 · 6") and cycles per minute are computed, not stored
// (SPEC §2). Zero-length holds are left out of the text.
export const toBreathingPattern = (b: TBreathingPattern) => {
  const seconds = [b.inhaleSec, b.holdInSec, b.exhaleSec, b.holdOutSec].map((s) => s || 0);
  const cycleSeconds = seconds.reduce((sum, s) => sum + s, 0);

  return {
    inhaleSec: seconds[0],
    holdInSec: seconds[1],
    exhaleSec: seconds[2],
    holdOutSec: seconds[3],
    text: seconds.filter((s) => s > 0).join(' · '),
    cyclesPerMinute: cycleSeconds ? Math.round((60 / cycleSeconds) * 10) / 10 : null,
    phases: toBreathingPhases(b),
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
    imageUrl: toPublicMediaUrl(p.imageUrl),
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
// `audioUrl` is a presigned URL made by the caller for this request.
export const toPracticeDetail = (
  p: PracticeDoc,
  categories: CategoryMap,
  { isFavorite, audioUrl }: { isFavorite: boolean; audioUrl: string | null },
) => ({
  ...toPracticeCard(p, categories),
  description: p.description,
  isFavorite,
  style: p.meditation?.style ?? null,
  audio: p.meditation
    ? {
        url: audioUrl,
        durationSeconds: p.meditation.durationSeconds ?? null,
        codec: p.meditation.audioCodec ?? null,
        bitrateKbps: p.meditation.audioBitrateKbps ?? null,
        sizeBytes: p.meditation.audioSizeBytes ?? null,
      }
    : null,
  sessionLengthsMinutes: p.breathing ? [...BREATHING_LENGTH_MINUTES] : null,
  publishedAt: p.publishedAt,
});
