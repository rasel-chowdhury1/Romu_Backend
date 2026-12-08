import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createAdmin, loginAdmin, studio } from '../helpers/admins';
import app from '../../src/app';
import config from '../../src/app/config';
import Settings from '../../src/app/modules/setting/setting.model';
import { AuditLog } from '../../src/app/modules/auditLog/auditLog.model';
import { auditLogService } from '../../src/app/modules/auditLog/auditLog.service';
import { normalizeLegalContent } from '../../src/app/modules/setting/settting.service';

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

const editor = async () => {
  await createAdmin('editor@romu.test', { role: 'editor', name: 'Ed Itor' });
  const { accessToken } = await loginAdmin('editor@romu.test');
  return (method: 'get' | 'put', url: string) =>
    request(app)[method](`/api/v1/admin${url}`).set('Authorization', `Bearer ${accessToken}`);
};

describe('PUT /admin/legal/:type (owner only, audited)', () => {
  it('editors can read but not publish (403), and nothing is written', async () => {
    const { call } = await studio();
    await call('put', '/legal/terms').send({ content: 'Terms v1' }).expect(200);
    const ed = await editor();

    const read = await ed('get', '/legal/terms').expect(200);
    expect(read.body.data.content).toBe('Terms v1');
    await ed('put', '/legal/terms').send({ content: 'Hacked' }).expect(403);
    await ed('put', '/legal/privacy').send({ content: 'New', language: 'lt' }).expect(403);

    expect(await Settings.countDocuments()).toBe(1);
    expect((await Settings.findOne())!.content).toBe('Terms v1');
    expect(await AuditLog.countDocuments()).toBe(1);
  });

  it('records who, which document and which language, without the text', async () => {
    const { call, admin } = await studio();
    const text = 'Secret sentence that must not be in the audit log.';
    const first = await call('put', '/legal/privacy').send({ content: text, language: 'lt' }).expect(200);
    await call('put', '/legal/privacy').send({ content: `${text} More.`, language: 'lt' }).expect(200);

    const logs = await AuditLog.find().sort({ createdAt: 1 }).lean();
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({
      adminId: admin._id,
      entityType: 'legal',
      action: 'legal_published',
      entityName: 'Privacy policy (LT)',
      changes: { type: 'privacy', language: 'lt', length: { from: null, to: text.length } },
    });
    expect(String(logs[0].entityId)).toBe(String((await Settings.findOne())!._id));
    expect(logs[1]).toMatchObject({
      action: 'legal_updated',
      changes: { length: { from: text.length, to: text.length + 6 } },
    });
    expect(JSON.stringify(logs)).not.toContain('Secret sentence');
    expect(first.body.message).toBe('Document published');

    // The Studio activity feed names the document.
    const feed = await call('get', '/audit-logs?entityType=legal').expect(200);
    expect(feed.body.data.map((i: { text: string }) => i.text)).toEqual(['Amanda updated', 'Amanda published']);
    expect(feed.body.data[0].entity).toMatchObject({ type: 'legal', name: 'Privacy policy (LT)', deleted: false });
  });

  it('saving the same text again is a no-op: no audit entry, same "Last updated"', async () => {
    const { call } = await studio();
    const a = await call('put', '/legal/terms').send({ content: 'Terms\n\nBody' }).expect(200);
    const b = await call('put', '/legal/terms').send({ content: '  Terms\r\n\r\nBody  ' }).expect(200);

    expect(b.body.data.updatedAt).toBe(a.body.data.updatedAt);
    expect(await AuditLog.countDocuments()).toBe(1);
    expect((await Settings.findOne())!.content).toBe('Terms\n\nBody');
  });

  it('keeps languages apart and English stays the default', async () => {
    const { call } = await studio();
    await call('put', '/legal/terms').send({ content: 'EN' }).expect(200);
    await call('put', '/legal/terms').send({ content: 'LT', language: 'lt' }).expect(200);

    expect((await call('get', '/legal/terms').expect(200)).body.data.content).toBe('EN');
    expect((await call('get', '/legal/terms?lang=lt').expect(200)).body.data.content).toBe('LT');
    expect(await AuditLog.countDocuments({ action: 'legal_published' })).toBe(2);
  });

  it('rolls the document back when the audit entry cannot be written', async () => {
    const { call } = await studio();
    await call('put', '/legal/terms').send({ content: 'Old' }).expect(200);
    const spy = jest.spyOn(auditLogService, 'record').mockRejectedValueOnce(new Error('audit down'));
    try {
      await call('put', '/legal/terms').send({ content: 'New' }).expect(500);
    } finally {
      spy.mockRestore();
    }
    expect((await Settings.findOne())!.content).toBe('Old');
    expect(await AuditLog.countDocuments()).toBe(1);
  });

  it('rejects content that is empty after cleaning', async () => {
    const { call } = await studio();
    await call('put', '/legal/terms').send({ content: '\u0000\u0007' }).expect(400);
    expect(await Settings.countDocuments()).toBe(0);
  });

  it('returns the public page URL when SERVER_URL is set', async () => {
    const { call } = await studio();
    const original = config.server_url;
    try {
      config.server_url = 'https://api.romu.app/';
      const en = await call('put', '/legal/privacy').send({ content: 'P' }).expect(200);
      expect(en.body.data.publicUrl).toBe('https://api.romu.app/legal/privacy');
      const lt = await call('get', '/legal/terms?lang=lt').expect(200);
      expect(lt.body.data).toMatchObject({ content: null, publicUrl: 'https://api.romu.app/legal/terms/lt' });

      config.server_url = undefined;
      expect((await call('get', '/legal/privacy').expect(200)).body.data.publicUrl).toBeNull();
    } finally {
      config.server_url = original;
    }
  });
});

describe('normalizeLegalContent', () => {
  it('turns CRLF into LF, drops control characters, keeps tabs and newlines', () => {
    expect(normalizeLegalContent(' a\r\nb\rc\u0000\u001b\td\n ')).toBe('a\nb\nc\td');
  });
});
