/* eslint-disable no-console */
// DEV ONLY: sample practices for the Content Studio list (P1/P6) until
// create/upload (P2–P5) exists in the dashboard.
//
//   npm run seed:test-practices         creates 8 meditations + 4 breathing ("TEST …")
//   npm run seed:test-practices:clean   deletes every practice whose title starts with "TEST "
//
// Refuses to run when NODE_ENV=production. Creation goes through
// studioPracticeService (transaction + audit entries, real cover/icon pipeline
// with generated images). A meditation can't be published without uploaded
// audio, so a few fields are then written straight to the model, as dev data:
// published status for meditations, duration, play count and spread-out
// "updated" times. TEST meditations marked published have NO audio file:
// don't use them to test playback, and re-publishing one after an unpublish
// is skipped with `needs_audio` (expected).
//
// Re-running is safe: titles that already exist are skipped. --clean removes
// the practices (soft-deleted ones too) and their cover/icon files; their
// audit_logs entries stay (logs outlive the entity by design).
import mongoose, { Types } from 'mongoose';
import sharp from 'sharp';
import config from '../src/app/config';
import { describeDatabaseUrl } from '../src/app/DB/bcryptCostReport';
import { deleteMedia } from '../src/app/storage';
import { Admin } from '../src/app/modules/admin/admin.model';
import { ADMIN_ROLE } from '../src/app/modules/admin/admin.constants';
import { Category } from '../src/app/modules/category/category.model';
import { Practice } from '../src/app/modules/practice/practice.model';
import { PRACTICE_STATUS, PRACTICE_TYPE } from '../src/app/modules/practice/practice.constants';
import { studioPracticeService } from '../src/app/modules/studioPractice/studioPractice.service';

const PREFIX = 'TEST ';
const TEST_TITLE = /^TEST /;
const HOUR = 60 * 60 * 1000;

interface TestMeditation {
  title: string;
  narratorName?: string;
  categoryIndex: number; // into the first 3 categories (Library order)
  durationSeconds: number;
  published: boolean;
  cover?: [string, string]; // gradient colours → a generated 1200×1500 cover
  recommended?: boolean;
  featured?: boolean; // only if nothing is featured yet
  playCount: number;
  updatedHoursAgo: number;
}

interface TestBreathing {
  title: string;
  subtitle?: string;
  pattern: [number, number, number, number]; // inhale, hold in, exhale, hold out
  published: boolean;
  icon?: string; // colour → a generated 256×256 PNG icon
  recommended?: boolean;
  playCount: number;
  updatedHoursAgo: number;
}

const MEDITATIONS: TestMeditation[] = [
  { title: 'TEST Letting go of the day', narratorName: 'Elena Rostova', categoryIndex: 0, durationSeconds: 860, published: true, cover: ['#E59F71', '#F3D5B5'], featured: true, playCount: 1284, updatedHoursAgo: 2 },
  { title: 'TEST A softer morning', narratorName: 'Marta Vaitkutė', categoryIndex: 1, durationSeconds: 485, published: false, playCount: 0, updatedHoursAgo: 26 },
  { title: "TEST When you can't settle", narratorName: 'Elena Rostova', categoryIndex: 2, durationSeconds: 432, published: true, cover: ['#7A9AA8', '#A7C2CF'], recommended: true, playCount: 642, updatedHoursAgo: 50 },
  { title: 'TEST Body scan for deep sleep', narratorName: 'Jonas Petrauskas', categoryIndex: 0, durationSeconds: 1500, published: true, playCount: 377, updatedHoursAgo: 75 },
  { title: 'TEST Coming back to yourself', narratorName: 'Marta Vaitkutė', categoryIndex: 2, durationSeconds: 300, published: false, playCount: 0, updatedHoursAgo: 100 },
  { title: 'TEST Quiet start', categoryIndex: 1, durationSeconds: 180, published: true, recommended: true, playCount: 95, updatedHoursAgo: 170 },
  { title: 'TEST Untangling a busy mind', narratorName: 'Elena Rostova', categoryIndex: 2, durationSeconds: 3725, published: false, playCount: 0, updatedHoursAgo: 340 },
  { title: 'TEST Rest without sleeping', narratorName: 'Jonas Petrauskas', categoryIndex: 0, durationSeconds: 640, published: false, playCount: 0, updatedHoursAgo: 900 },
];

const BREATHING: TestBreathing[] = [
  { title: 'TEST Calm down — long exhale', subtitle: 'Settle the nervous system', pattern: [4, 2, 6, 0], published: true, icon: '#2A7253', recommended: true, playCount: 210, updatedHoursAgo: 5 },
  { title: 'TEST Sleep 4-7-8', subtitle: 'Wind down before bed', pattern: [4, 7, 8, 0], published: false, playCount: 0, updatedHoursAgo: 30 },
  { title: 'TEST Box breathing', subtitle: 'Steady focus', pattern: [4, 4, 4, 4], published: true, playCount: 88, updatedHoursAgo: 120 },
  { title: 'TEST Quick reset', pattern: [3, 0, 3, 0], published: false, playCount: 0, updatedHoursAgo: 400 },
];

// ---- generated images (go through the real processCover / processIcon) ----

const coverImage = ([from, to]: [string, string]) =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1500">
        <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>
        </linearGradient></defs>
        <rect width="1200" height="1500" fill="url(#g)"/>
      </svg>`,
    ),
  )
    .jpeg({ quality: 85 })
    .toBuffer();

const iconImage = (color: string) =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2">
        <circle cx="12" cy="12" r="9" opacity="0.3"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="${color}"/>
      </svg>`,
    ),
  )
    .png()
    .toBuffer();

// ---- seed ----

const seed = async () => {
  const owner = await Admin.findOne({ role: ADMIN_ROLE.OWNER, isActive: true }).select('_id');
  if (!owner) throw new Error('No active owner admin: start the server once or run `npm run seed` first.');
  const adminId = owner._id.toString();

  const categories = await Category.find().sort({ sortOrder: 1, _id: 1 }).limit(3).select('_id name');
  if (!categories.length) throw new Error('No categories: create some in the Studio or run `npm run seed` first.');
  console.log(`Categories used: ${categories.map((c) => c.name).join(', ')}`);

  const existing = new Set(
    (await Practice.find({ title: TEST_TITLE }).select('title').lean()).map((p) => p.title),
  );
  let featuredTaken = Boolean(await Practice.exists({ isFeatured: true }));
  const now = Date.now();
  let created = 0;

  const devFields = (id: Types.ObjectId, fields: Record<string, unknown>) =>
    // timestamps:false keeps our spread-out updatedAt
    Practice.updateOne({ _id: id }, { $set: fields }, { timestamps: false });

  for (const m of MEDITATIONS) {
    if (existing.has(m.title)) {
      console.log(`skip (exists): ${m.title}`);
      continue;
    }
    const category = categories[m.categoryIndex % categories.length];
    const featured = Boolean(m.featured) && !featuredTaken;
    const { practice } = await studioPracticeService.create(adminId, {
      type: PRACTICE_TYPE.MEDITATION,
      title: m.title,
      description: 'Sample practice for Studio testing (dev only).',
      categoryId: category._id.toString(),
      narratorName: m.narratorName,
      isRecommended: m.recommended,
      isFeatured: featured,
    });
    if (featured) featuredTaken = true;
    if (m.cover) await studioPracticeService.replaceCover(adminId, practice.id, await coverImage(m.cover));

    const updatedAt = new Date(now - m.updatedHoursAgo * HOUR);
    await devFields(new Types.ObjectId(practice.id), {
      'meditation.durationSeconds': m.durationSeconds,
      playCount: m.playCount,
      updatedAt,
      ...(m.published ? { status: PRACTICE_STATUS.PUBLISHED, publishedAt: updatedAt } : {}),
    });
    created++;
    console.log(`created meditation: ${m.title}${m.published ? ' (published, no audio)' : ''}${m.cover ? ' + cover' : ''}`);
  }

  for (const b of BREATHING) {
    if (existing.has(b.title)) {
      console.log(`skip (exists): ${b.title}`);
      continue;
    }
    const [inhaleSec, holdInSec, exhaleSec, holdOutSec] = b.pattern;
    const { practice } = await studioPracticeService.create(adminId, {
      type: PRACTICE_TYPE.BREATHING,
      title: b.title,
      description: 'Sample breathing exercise for Studio testing (dev only).',
      subtitle: b.subtitle,
      inhaleSec,
      holdInSec,
      exhaleSec,
      holdOutSec,
      status: b.published ? PRACTICE_STATUS.PUBLISHED : PRACTICE_STATUS.DRAFT, // allowed without files
      isRecommended: b.recommended,
    });
    if (b.icon) {
      await studioPracticeService.replaceIcon(adminId, practice.id, {
        buffer: await iconImage(b.icon),
        originalname: 'test-icon.png',
      });
    }
    await devFields(new Types.ObjectId(practice.id), {
      playCount: b.playCount,
      updatedAt: new Date(now - b.updatedHoursAgo * HOUR),
    });
    created++;
    console.log(`created breathing: ${b.title}${b.published ? ' (published)' : ''}${b.icon ? ' + icon' : ''}`);
  }

  console.log(`Done: ${created} created.`);
};

// ---- clean ----

const clean = async () => {
  const practices = await Practice.find({ title: TEST_TITLE }).select('_id title imageUrl').lean();
  if (!practices.length) {
    console.log('Nothing to clean: no practice title starts with "TEST ".');
    return;
  }
  // Guard against a regex mistake: every match must really start with the prefix.
  if (practices.some((p) => !p.title.startsWith(PREFIX))) throw new Error('Unexpected match; aborting.');

  const { deletedCount } = await Practice.deleteMany({ _id: { $in: practices.map((p) => p._id) } });
  for (const p of practices) {
    if (p.imageUrl) await deleteMedia(p.imageUrl).catch((err) => console.warn(`file not removed (${p.imageUrl}): ${err?.message ?? err}`));
    console.log(`deleted: ${p.title}`);
  }
  console.log(`Done: ${deletedCount} practice(s) deleted.`);
};

if (require.main === module) {
  (async () => {
    const isClean = process.argv.includes('--clean');
    const env = config.NODE_ENV ?? '(unset)';
    console.log(`Environment: NODE_ENV=${env}  database=${describeDatabaseUrl(config.database_url)}`);
    if (String(config.NODE_ENV).toLowerCase() === 'production') {
      console.error('Refusing to run: NODE_ENV is production. This script is for development data only.');
      process.exit(1);
    }

    try {
      await mongoose.connect(config.database_url as string);
      await (isClean ? clean() : seed());
      await mongoose.disconnect();
    } catch (err) {
      console.error(`${isClean ? 'Clean' : 'Seed'} failed:`, err instanceof Error ? err.message : err);
      await mongoose.disconnect();
      process.exit(1);
    }
  })();
}
