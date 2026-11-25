// Sample content taken from docs/designs (admin Content Studio first, app
// screens for anything the admin pages don't show).

export const SEED_CATEGORIES = [
  { slug: 'calm-down', name: 'Calm down', description: 'For anxiety, tension and strong emotions', color: '#DCE9E4', sortOrder: 1 },
  { slug: 'overthinking', name: 'Overthinking', description: 'When your head is loud and focus is hard', color: '#F6E2D6', sortOrder: 2 },
  { slug: 'for-sleep', name: 'For sleep', description: 'For evenings, winding down and easier rest', color: '#EBE8E3', sortOrder: 3 },
  { slug: 'for-mornings', name: 'For mornings', description: 'To start the day with more clarity', color: '#F7E9C8', sortOrder: 4 },
] as const;

type CategorySlug = (typeof SEED_CATEGORIES)[number]['slug'];

export interface SeedMeditation {
  title: string;
  category: CategorySlug;
  durationSeconds: number;
  narratorName?: string;
  description?: string;
  status?: 'draft' | 'published'; // default published
  isFeatured?: boolean;
  isRecommended?: boolean;
  publishedAt?: string;
  audio?: { fileName: string; sizeBytes: number; codec: string; bitrateKbps: number };
}

const min = (m: number) => m * 60;
const mmss = (m: number, s: number) => m * 60 + s;

export const SEED_MEDITATIONS: SeedMeditation[] = [
  // Admin Meditations list (full details)
  {
    title: 'Letting go of the day',
    category: 'for-sleep',
    durationSeconds: mmss(14, 20),
    narratorName: 'Elena Rostova',
    description:
      'Let the day loosen its hold. This gentle wind-down guides you out of your thoughts and into your body, softening each part of you, one breath at a time.',
    isFeatured: true,
    publishedAt: '2026-09-12T00:00:00.000Z',
    audio: { fileName: 'letting-go-of-the-day.m4a', sizeBytes: 13002342, codec: 'AAC', bitrateKbps: 128 },
  },
  { title: 'A softer morning', category: 'for-mornings', durationSeconds: mmss(8, 5), narratorName: 'Marta Vaitkutė', status: 'draft' },
  { title: 'When you can’t settle', category: 'calm-down', durationSeconds: mmss(7, 12), narratorName: 'Elena Rostova', isRecommended: true },
  { title: 'Quiet the loop', category: 'overthinking', durationSeconds: mmss(6, 40), narratorName: 'Jonas Petrauskas', isRecommended: true },
  { title: 'Coming back to yourself', category: 'calm-down', durationSeconds: mmss(10, 0), narratorName: 'Marta Vaitkutė', status: 'draft' },
  { title: 'Evening body scan', category: 'for-sleep', durationSeconds: mmss(18, 30), narratorName: 'Elena Rostova', isRecommended: true },
  { title: 'Ten minutes to steady', category: 'calm-down', durationSeconds: mmss(10, 15), narratorName: 'Jonas Petrauskas' },
  { title: 'Untangle the day', category: 'overthinking', durationSeconds: mmss(9, 48), narratorName: 'Marta Vaitkutė' },

  // App Library category lists (title + whole minutes only)
  { title: 'Finding peace in chaos', category: 'calm-down', durationSeconds: min(5) },
  { title: 'The art of letting go', category: 'calm-down', durationSeconds: min(8) },
  { title: 'Embracing uncertainty', category: 'calm-down', durationSeconds: min(6) },
  { title: 'Softening the jaw', category: 'calm-down', durationSeconds: min(4) },
  { title: 'A slower breath', category: 'calm-down', durationSeconds: min(9) },
  { title: 'When the mind won’t stop', category: 'overthinking', durationSeconds: min(11) },
  { title: 'Naming the thought', category: 'overthinking', durationSeconds: min(7) },
  { title: 'Letting the story go', category: 'overthinking', durationSeconds: min(8) },
  { title: 'Room to think', category: 'overthinking', durationSeconds: min(12) },
  { title: 'When sleep won’t come', category: 'for-sleep', durationSeconds: min(9) },
  { title: 'A quiet mind at night', category: 'for-sleep', durationSeconds: min(16) },
  { title: 'Slow descent', category: 'for-sleep', durationSeconds: min(20) },
  { title: 'Drifting off', category: 'for-sleep', durationSeconds: min(12) },
  { title: 'Before the day starts', category: 'for-mornings', durationSeconds: min(6) },
  { title: 'Waking slowly', category: 'for-mornings', durationSeconds: min(9) },
  { title: 'Setting the tone', category: 'for-mornings', durationSeconds: min(5) },
  { title: 'Morning light', category: 'for-mornings', durationSeconds: min(10) },
  { title: 'One good breath', category: 'for-mornings', durationSeconds: min(4) },
];

export interface SeedBreathing {
  title: string;
  subtitle: string;
  description?: string;
  pattern: { inhaleSec: number; holdInSec: number; exhaleSec: number; holdOutSec: number };
  status?: 'draft' | 'published';
  isRecommended?: boolean;
}

export const SEED_BREATHING: SeedBreathing[] = [
  {
    title: 'Calm down — long exhale',
    subtitle: 'Settle the nervous system',
    description:
      'A long, unhurried exhale that tells the body it is safe to slow down. Best when the mind is racing or after a stressful moment.',
    pattern: { inhaleSec: 4, holdInSec: 2, exhaleSec: 6, holdOutSec: 0 },
    // Also "Featured" in the admin design, but only one practice can be
    // featured (SPEC §10 assumption); the meditation above keeps it.
  },
  {
    title: 'Focus — box breathing',
    subtitle: 'Steady attention before work',
    description: 'A 4-4-4-4 cadence used by professionals and athletes to regain composure under tension.',
    pattern: { inhaleSec: 4, holdInSec: 4, exhaleSec: 4, holdOutSec: 4 },
    isRecommended: true,
  },
  {
    title: 'Sleep — 4-7-8',
    subtitle: 'Wind down before bed',
    pattern: { inhaleSec: 4, holdInSec: 7, exhaleSec: 8, holdOutSec: 0 },
    status: 'draft',
  },
];
