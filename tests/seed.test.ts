import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db';
import { syncAllIndexes } from './helpers/models';
import { seedDatabase } from '../src/app/DB/seed';
import { SEED_BREATHING, SEED_MEDITATIONS } from '../src/app/DB/seedData';
import { Category } from '../src/app/modules/category/category.model';
import { Practice } from '../src/app/modules/practice/practice.model';
import { Admin } from '../src/app/modules/admin/admin.model';
import Settings from '../src/app/modules/setting/setting.model';
import { settingsService } from '../src/app/modules/setting/settting.service';

// ADMIN_EMAIL / ADMIN_PASSWORD come from tests/setup/env.ts.
beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('seed', () => {
  it('creates the design categories, practices and the owner admin', async () => {
    const summary = await seedDatabase();

    expect(summary).toEqual({
      categories: 4,
      meditations: SEED_MEDITATIONS.length,
      breathing: SEED_BREATHING.length,
      admin: true,
      privacyPolicy: true,
    });
    expect((await Category.find().sort({ sortOrder: 1 })).map((c) => c.name)).toEqual([
      'Calm down',
      'Overthinking',
      'For sleep',
      'For mornings',
    ]);

    const featured = await Practice.find({ isFeatured: true });
    expect(featured.map((p) => p.title)).toEqual(['Letting go of the day']);

    const admin = await Admin.findOne({ email: 'owner@romu.test' }).select('+password');
    expect(admin!.role).toBe('owner');
    expect(admin!.password).not.toBe('owner-pass-123');
  });

  it('is idempotent: a second run creates nothing and changes nothing', async () => {
    await seedDatabase();
    const before = await Practice.find().sort({ _id: 1 }).lean();

    await expect(seedDatabase()).resolves.toEqual({
      categories: 0,
      meditations: 0,
      breathing: 0,
      admin: false,
      privacyPolicy: false,
    });
    expect(await Practice.find().sort({ _id: 1 }).lean()).toEqual(before);
  });

  it('does not steal "featured" from a practice an admin already featured', async () => {
    const category = await Category.create({ slug: 'custom', name: 'Custom' });
    await Practice.create({
      type: 'meditation',
      title: 'Admin pick',
      isFeatured: true,
      meditation: { categoryId: category._id, style: 'guided' },
    });

    await seedDatabase();

    const featured = await Practice.find({ isFeatured: true });
    expect(featured.map((p) => p.title)).toEqual(['Admin pick']);
  });

  it('publishes the design privacy policy in English, served at /app/legal/privacy', async () => {
    await seedDatabase();
    const found = await settingsService.getDocument('privacyPolicy', 'lt');
    expect(found!.language).toBe('en');
    expect(found!.document.content).toMatch(/^# Privacy policy/);
    expect(found!.document.content).toContain('Write to privacy@romu.app');
  });

  it('never replaces a privacy policy an admin already saved', async () => {
    await settingsService.updateSettingsByKey('privacyPolicy', 'Admin text', 'en');
    await expect(seedDatabase()).resolves.toMatchObject({ privacyPolicy: false });
    expect((await Settings.find({ key: 'privacyPolicy' })).map((d) => d.content)).toEqual(['Admin text']);
  });
});
