import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db';
import app from '../src/app';
import Settings from '../src/app/modules/setting/setting.model';
import { settingsService } from '../src/app/modules/setting/settting.service';

beforeAll(connectTestDb);
afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('GET /app/help', () => {
  it('returns the 5 FAQs and the support contact, without signing in', async () => {
    const res = await request(app).get('/api/v1/app/help').expect(200);
    expect(res.body.data.language).toBe('en');
    expect(res.body.data.faqs).toHaveLength(5);
    expect(res.body.data.faqs[0]).toEqual({
      id: 'audio-stops-when-locked',
      question: 'Audio stops when I lock my phone',
      answer: expect.stringContaining('Background App Refresh'),
    });
    expect(res.body.data.contact.email).toBe('hello@romu.app');
  });

  it('falls back to English for Lithuanian until it is translated', async () => {
    const byQuery = await request(app).get('/api/v1/app/help?lang=lt').expect(200);
    const byHeader = await request(app).get('/api/v1/app/help').set('Accept-Language', 'lt-LT').expect(200);
    expect(byQuery.body.data.language).toBe('en');
    expect(byHeader.body.data.language).toBe('en');
    expect(byQuery.body.data.faqs).toHaveLength(5);

    await request(app).get('/api/v1/app/help?lang=de').expect(400);
  });
});

describe('GET /app/legal/:type', () => {
  it('serves the requested language and falls back to English', async () => {
    await settingsService.updateSettingsByKey('privacyPolicy', 'Privacy (EN)', 'en');

    const lt = await request(app).get('/api/v1/app/legal/privacy?lang=lt').expect(200);
    expect(lt.body.data).toMatchObject({ type: 'privacy', language: 'en', content: 'Privacy (EN)' });

    await settingsService.updateSettingsByKey('privacyPolicy', 'Privatumas (LT)', 'lt');

    const ltNow = await request(app).get('/api/v1/app/legal/privacy').set('Accept-Language', 'lt').expect(200);
    expect(ltNow.body.data).toMatchObject({ language: 'lt', content: 'Privatumas (LT)' });

    const en = await request(app).get('/api/v1/app/legal/privacy?lang=en').expect(200);
    expect(en.body.data.content).toBe('Privacy (EN)');
  });

  it('treats documents saved before languages existed as English', async () => {
    await Settings.collection.insertOne({ key: 'termsAndConditions', content: 'Old terms', updatedAt: new Date() });

    const res = await request(app).get('/api/v1/app/legal/terms?lang=lt').expect(200);
    expect(res.body.data).toMatchObject({ language: 'en', content: 'Old terms' });

    // Saving English again updates that document instead of adding another.
    await settingsService.updateSettingsByKey('termsAndConditions', 'New terms');
    expect(await Settings.countDocuments({ key: 'termsAndConditions' })).toBe(1);
  });

  it('is 404 until published and 400 for unknown types', async () => {
    await request(app).get('/api/v1/app/legal/terms').expect(404);
    await request(app).get('/api/v1/app/legal/cookies').expect(400);
  });
});
