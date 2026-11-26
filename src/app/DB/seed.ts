/* eslint-disable no-console */
// npm run seed: idempotent sample data. Inserts what is missing and never
// overwrites existing documents, so admin edits survive re-runs.
import mongoose from 'mongoose';
import config from '../config';
import { Admin } from '../modules/admin/admin.model';
import { ADMIN_ROLE } from '../modules/admin/admin.constants';
import { Category } from '../modules/category/category.model';
import { Practice } from '../modules/practice/practice.model';
import { PRACTICE_STATUS, PRACTICE_TYPE } from '../modules/practice/practice.constants';
import Settings from '../modules/setting/setting.model';
import { settingsService } from '../modules/setting/settting.service';
import {
  SEED_BREATHING,
  SEED_CATEGORIES,
  SEED_MEDITATIONS,
  SEED_PRIVACY_POLICY_EN,
} from './seedData';

export interface SeedSummary {
  categories: number;
  meditations: number;
  breathing: number;
  admin: boolean;
  privacyPolicy: boolean;
}

const seedCategories = async () => {
  let created = 0;
  const idBySlug = new Map<string, mongoose.Types.ObjectId>();

  for (const c of SEED_CATEGORIES) {
    let category = await Category.findOne({ slug: c.slug });
    if (!category) {
      category = await Category.create(c);
      created++;
    }
    idBySlug.set(c.slug, category._id);
  }

  return { created, idBySlug };
};

// Only one practice may be featured; respect whatever is featured already.
const featuredAllowed = async (wanted?: boolean) =>
  Boolean(wanted) && !(await Practice.exists({ isFeatured: true }));

const seedMeditations = async (idBySlug: Map<string, mongoose.Types.ObjectId>) => {
  let created = 0;

  for (const m of SEED_MEDITATIONS) {
    if (await Practice.exists({ type: PRACTICE_TYPE.MEDITATION, title: m.title })) continue;

    const status = m.status ?? PRACTICE_STATUS.PUBLISHED;
    await Practice.create({
      type: PRACTICE_TYPE.MEDITATION,
      title: m.title,
      description: m.description ?? '',
      status,
      isFeatured: await featuredAllowed(m.isFeatured),
      isRecommended: Boolean(m.isRecommended),
      publishedAt:
        status === PRACTICE_STATUS.PUBLISHED ? new Date(m.publishedAt ?? Date.now()) : null,
      meditation: {
        categoryId: idBySlug.get(m.category),
        narratorName: m.narratorName,
        style: 'guided',
        durationSeconds: m.durationSeconds,
        audioFileName: m.audio?.fileName,
        audioSizeBytes: m.audio?.sizeBytes,
        audioCodec: m.audio?.codec,
        audioBitrateKbps: m.audio?.bitrateKbps,
      },
    });
    created++;
  }

  return created;
};

const seedBreathing = async () => {
  let created = 0;

  for (const b of SEED_BREATHING) {
    if (await Practice.exists({ type: PRACTICE_TYPE.BREATHING, title: b.title })) continue;

    const status = b.status ?? PRACTICE_STATUS.PUBLISHED;
    await Practice.create({
      type: PRACTICE_TYPE.BREATHING,
      title: b.title,
      description: b.description ?? '',
      status,
      isRecommended: Boolean(b.isRecommended),
      publishedAt: status === PRACTICE_STATUS.PUBLISHED ? new Date() : null,
      breathing: { subtitle: b.subtitle, ...b.pattern },
    });
    created++;
  }

  return created;
};

const seedOwnerAdmin = async () => {
  const email = config.admin_email;
  const password = config.admin_password;

  if (!email || !password) {
    throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD must be set to seed the owner admin');
  }
  if (password.length < 8) {
    throw new Error('ADMIN_PASSWORD must be at least 8 characters');
  }

  if (await Admin.exists({ email: email.toLowerCase().trim() })) return false;

  // create() so the pre-save hook hashes the password.
  await Admin.create({
    name: process.env.ADMIN_NAME || 'Admin',
    email,
    password,
    role: ADMIN_ROLE.OWNER,
  });
  return true;
};

// Published English privacy policy; never replaces one an admin saved.
const seedPrivacyPolicy = async () => {
  if (await settingsService.getSettingsByKey({ key: 'privacyPolicy' })) return false;
  await settingsService.updateSettingsByKey('privacyPolicy', SEED_PRIVACY_POLICY_EN, 'en');
  return true;
};

export const seedDatabase = async (): Promise<SeedSummary> => {
  const { created: categories, idBySlug } = await seedCategories();
  const meditations = await seedMeditations(idBySlug);
  const breathing = await seedBreathing();
  const privacyPolicy = await seedPrivacyPolicy();
  const admin = await seedOwnerAdmin();

  return { categories, meditations, breathing, admin, privacyPolicy };
};

if (require.main === module) {
  (async () => {
    try {
      await mongoose.connect(config.database_url as string);
      await Promise.all(
        [Category, Practice, Admin, Settings].map((model) => model.syncIndexes()),
      );
      const summary = await seedDatabase();
      console.log(
        `Seed complete. Created: ${summary.categories} categories, ` +
          `${summary.meditations} meditations, ${summary.breathing} breathing exercises, ` +
          `privacy policy ${summary.privacyPolicy ? 'published' : 'already present'}, ` +
          `owner admin ${summary.admin ? 'created' : 'already present'}.`,
      );
      await mongoose.disconnect();
    } catch (err) {
      console.error('Seed failed:', err instanceof Error ? err.message : err);
      await mongoose.disconnect();
      process.exit(1);
    }
  })();
}
