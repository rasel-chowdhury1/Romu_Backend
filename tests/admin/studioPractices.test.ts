import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';
import { studio } from '../helpers/admins';
import app from '../../src/app';
import config from '../../src/app/config';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { Category } from '../../src/app/modules/category/category.model';
import { Practice } from '../../src/app/modules/practice/practice.model';
import { AuditLog } from '../../src/app/modules/auditLog/auditLog.model';
import { sweepUploadTmpDir, UPLOAD_TMP_DIR } from '../../src/app/middleware/diskUpload';
import http from 'http';
import { once } from 'events';
import { AddressInfo } from 'net';

// Temp uploads currently on disk (a file can vanish between list and stat).
const tmpUploads = () =>
  (fs.existsSync(UPLOAD_TMP_DIR) ? fs.readdirSync(UPLOAD_TMP_DIR) : []).flatMap((name) => {
    try {
      return [{ name, size: fs.statSync(path.join(UPLOAD_TMP_DIR, name)).size }];
    } catch {
      return [];
    }
  });

const waitFor = async (check: () => boolean, timeoutMs = 5000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};

type Call = Awaited<ReturnType<typeof studio>>['call'];

const AUDIO = path.join(__dirname, '..', 'fixtures', 'audio');
const fileOf = (key: string) => path.join(config.storage.uploadDir, key);
const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#7aa' } }).png().toBuffer();

let call: Call;
let accessToken: string;
let adminId: string;
let sleep: string;
let calm: string;

const meditation = async (overrides: Record<string, unknown> = {}) => {
  const res = await call('post', '/practices')
    .send({ type: 'meditation', title: 'Letting go of the day', narratorName: 'Elena Rostova', categoryId: sleep, ...overrides })
    .expect(201);
  return res.body.data.practice.id as string;
};

const breathing = async (overrides: Record<string, unknown> = {}) => {
  const res = await call('post', '/practices')
    .send({ type: 'breathing', title: 'Calm down — long exhale', subtitle: 'Settle the nervous system', inhaleSec: 4, holdInSec: 2, exhaleSec: 6, ...overrides })
    .expect(201);
  return res.body.data.practice.id as string;
};

const uploadAudio = (id: string, file = 'tone-75s.m4a', name = 'letting-go-of-the-day.m4a') =>
  call('put', `/practices/${id}/audio`).attach('audio', fs.readFileSync(path.join(AUDIO, file)), name);

const uploadCover = async (id: string, w = 1200, h = 1500) =>
  call('put', `/practices/${id}/cover`).attach('cover', await png(w, h), 'cover.png');

// Audio + cover: ready to publish.
const readyMeditation = async (overrides: Record<string, unknown> = {}) => {
  const id = await meditation(overrides);
  await uploadAudio(id).expect(200);
  await (await uploadCover(id)).status;
  return id;
};

const actions = async (id: string) =>
  (await AuditLog.find({ entityId: id }).sort({ createdAt: 1, _id: 1 }).lean()).map((l) => l.action);

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});

beforeEach(async () => {
  const s = await studio();
  call = s.call;
  accessToken = s.accessToken;
  adminId = s.admin._id.toString();
  sleep = (await Category.create({ name: 'For sleep', slug: 'for-sleep' }))._id.toString();
  calm = (await Category.create({ name: 'Calm down', slug: 'calm-down' }))._id.toString();
});

afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('create and edit', () => {
  it('creates a meditation draft, with createdBy and a "created" audit entry', async () => {
    const res = await call('post', '/practices')
      .send({ type: 'meditation', title: 'A softer morning', description: 'Wake gently.', narratorName: 'Marta Vaitkutė', categoryId: calm })
      .expect(201);

    expect(res.body.data.replacedFeatured).toBeNull();
    expect(res.body.data.practice).toMatchObject({
      type: 'meditation',
      title: 'A softer morning',
      status: 'draft',
      playCount: 0,
      publishedAt: null,
      meditation: { narratorName: 'Marta Vaitkutė', style: 'guided', category: { name: 'Calm down' }, audio: null, coverUrl: null },
      breathing: null,
    });
    const stored = await Practice.findById(res.body.data.practice.id);
    expect(String(stored!.createdBy)).toBe(adminId);
    expect(await actions(res.body.data.practice.id)).toEqual(['created']);
  });

  it('validates limits, the pattern and the category', async () => {
    await call('post', '/practices').send({ type: 'meditation', title: 'x'.repeat(61), categoryId: sleep }).expect(400);
    await call('post', '/practices').send({ type: 'meditation', title: 'Ok', description: 'x'.repeat(241), categoryId: sleep }).expect(400);
    await call('post', '/practices').send({ type: 'meditation', title: 'Ok', categoryId: '64b7f0000000000000000000' }).expect(400);
    await call('post', '/practices').send({ type: 'breathing', title: 'Ok', inhaleSec: 0, exhaleSec: 6 }).expect(400);
    await call('post', '/practices').send({ type: 'breathing', title: 'Ok', inhaleSec: 4, exhaleSec: 0 }).expect(400);
    await call('post', '/practices').send({ type: 'breathing', title: 'Ok', inhaleSec: 4, exhaleSec: 6, holdInSec: -1 }).expect(400);
    await call('post', '/practices').send({ type: 'breathing', title: 'Ok', inhaleSec: 4, exhaleSec: 6, categoryId: sleep }).expect(400);

    const id = await breathing();
    await call('patch', `/practices/${id}`).send({ narratorName: 'Nope' }).expect(400);
    await call('patch', `/practices/${id}`).send({ inhaleSec: 0 }).expect(400);
    await call('patch', `/practices/${id}`).send({}).expect(400);
    await call('patch', `/practices/${id}`).send({ type: 'meditation' }).expect(400);
  });

  it('creates a published breathing exercise straight away (nothing else required)', async () => {
    const res = await call('post', '/practices')
      .send({ type: 'breathing', title: 'Sleep — 4-7-8', inhaleSec: 4, holdInSec: 7, exhaleSec: 8, status: 'published' })
      .expect(201);
    expect(res.body.data.practice).toMatchObject({ status: 'published', publishedAt: expect.any(String) });
    expect(res.body.data.practice.breathing.pattern).toMatchObject({ text: '4 · 7 · 8' });
    expect(res.body.data.practice.breathing.sessionLengthsMinutes).toEqual([1, 3, 5]);
    expect(await actions(res.body.data.practice.id)).toEqual(['created', 'published']);
  });

  it('audits each kind of edit with before/after', async () => {
    const id = await meditation({ description: 'Old text' });

    await call('patch', `/practices/${id}`).send({ description: 'New text' }).expect(200);
    await call('patch', `/practices/${id}`).send({ categoryId: calm }).expect(200);
    await call('patch', `/practices/${id}`).send({ title: 'Renamed', narratorName: 'Jonas Petrauskas' }).expect(200);
    await call('patch', `/practices/${id}`).send({ description: 'New text' }).expect(200); // no change, no entry

    const logs = await AuditLog.find({ entityId: id }).sort({ createdAt: 1, _id: 1 }).lean();
    expect(logs.map((l) => l.action)).toEqual(['created', 'description_edited', 'moved_category', 'edited']);
    expect(logs[1].changes).toEqual({ description: { from: 'Old text', to: 'New text' } });
    expect(logs[2].changes).toEqual({ categoryId: { from: sleep, to: calm }, toCategoryName: 'Calm down' });
    expect(logs[3].changes).toEqual({
      title: { from: 'Letting go of the day', to: 'Renamed' },
      narratorName: { from: 'Elena Rostova', to: 'Jonas Petrauskas' },
    });
    expect(logs.every((l) => String(l.adminId) === adminId)).toBe(true);
    // D4 snapshot: the title once each change was applied
    expect(logs.map((l) => l.entityName)).toEqual(['Letting go of the day', 'Letting go of the day', 'Letting go of the day', 'Renamed']);
  });
});

describe('publishing', () => {
  it('a meditation needs audio and a cover; unpublishing is always allowed', async () => {
    await call('post', '/practices').send({ type: 'meditation', title: 'Too soon', categoryId: sleep, status: 'published' }).expect(400);

    const id = await meditation();
    const noAudio = await call('patch', `/practices/${id}`).send({ status: 'published' }).expect(400);
    expect(noAudio.body.message).toMatch(/audio/);

    await uploadAudio(id).expect(200);
    const noCover = await call('patch', `/practices/${id}`).send({ status: 'published' }).expect(400);
    expect(noCover.body.message).toMatch(/cover/);

    await (await uploadCover(id)).status;
    await call('patch', `/practices/${id}`).send({ status: 'published' }).expect(200);
    await call('patch', `/practices/${id}`).send({ status: 'draft' }).expect(200);
  });

  it('sets publishedAt on the first publish only', async () => {
    const id = await breathing();
    const first = await call('patch', `/practices/${id}`).send({ status: 'published' }).expect(200);
    const publishedAt = first.body.data.practice.publishedAt;
    expect(publishedAt).toEqual(expect.any(String));

    await call('patch', `/practices/${id}`).send({ status: 'draft' }).expect(200);
    const again = await call('patch', `/practices/${id}`).send({ status: 'published' }).expect(200);
    expect(again.body.data.practice.publishedAt).toBe(publishedAt);
    expect(await actions(id)).toEqual(['created', 'published', 'unpublished', 'published']);
  });
});

describe('placement', () => {
  it('turning Featured on replaces the current featured practice and says which', async () => {
    const softer = await breathing({ title: 'A softer morning', isFeatured: true });
    const letting = await meditation();

    const res = await call('patch', `/practices/${letting}`).send({ isFeatured: true }).expect(200);
    expect(res.body.data.replacedFeatured).toEqual({ id: softer, title: 'A softer morning' });
    expect(res.body.data.practice.placement).toBe('featured');

    const featured = await Practice.find({ isFeatured: true });
    expect(featured.map((p) => p.id)).toEqual([letting]);
    expect(await actions(letting)).toEqual(['created', 'featured']);
    expect(await actions(softer)).toEqual(['created', 'featured', 'unfeatured']);

    // Already featured: nothing replaced.
    const again = await call('patch', `/practices/${letting}`).send({ isFeatured: true }).expect(200);
    expect(again.body.data.replacedFeatured).toBeNull();
  });

  it('recommended is a simple toggle', async () => {
    const id = await breathing();
    await call('patch', `/practices/${id}`).send({ isRecommended: true }).expect(200);
    const res = await call('patch', `/practices/${id}`).send({ isRecommended: false }).expect(200);
    expect(res.body.data.practice.isRecommended).toBe(false);
    expect(await actions(id)).toEqual(['created', 'recommended', 'unrecommended']);
  });
});

describe('delete', () => {
  it('is soft, clears placement and hides the practice everywhere', async () => {
    const id = await breathing({ status: 'published', isFeatured: true, isRecommended: true });

    await call('delete', `/practices/${id}`).expect(200);

    const stored = await Practice.findById(id).lean();
    expect(stored).toMatchObject({ isFeatured: false, isRecommended: false, deletedAt: expect.any(Date) });
    await call('get', `/practices/${id}`).expect(404);
    await call('patch', `/practices/${id}`).send({ title: 'x' }).expect(404);
    await call('delete', `/practices/${id}`).expect(404);

    const list = await call('get', '/practices?type=breathing').expect(200);
    expect(list.body.data.practices).toHaveLength(0);
    expect(list.body.data.counts).toEqual({ meditations: 0, breathing: 0, published: 0 });

    const logs = await AuditLog.find({ entityId: id, action: 'deleted' }).lean();
    expect(logs[0].changes).toMatchObject({ isFeatured: { from: true, to: false }, isRecommended: { from: true, to: false } });
  });
});

describe('bulk actions', () => {
  it('publishes, unpublishes and deletes the selected rows, reporting skipped ones', async () => {
    const ready = await readyMeditation();
    const noAudio = await meditation({ title: 'No audio yet' });
    const breath = await breathing();
    const missing = '64b7f0000000000000000000';

    const pub = await call('post', '/practices/bulk').send({ action: 'publish', ids: [ready, noAudio, breath, missing, ready] }).expect(200);
    expect(pub.body.data).toEqual({
      action: 'publish',
      updated: [ready, breath],
      skipped: [
        { id: noAudio, reason: 'needs_audio' },
        { id: missing, reason: 'not_found' },
      ],
    });
    expect(await Practice.countDocuments({ status: 'published' })).toBe(2);

    const unpub = await call('post', '/practices/bulk').send({ action: 'unpublish', ids: [ready, noAudio] }).expect(200);
    expect(unpub.body.data).toMatchObject({ updated: [ready], skipped: [{ id: noAudio, reason: 'already_draft' }] });

    const del = await call('post', '/practices/bulk').send({ action: 'delete', ids: [ready, breath] }).expect(200);
    expect(del.body.data.updated).toEqual([ready, breath]);
    expect(await Practice.countDocuments({ deletedAt: null })).toBe(1);

    expect(await actions(ready)).toEqual(['created', 'audio_uploaded', 'cover_replaced', 'published', 'unpublished', 'deleted']);
  });

  it('reports a meditation without a cover', async () => {
    const id = await meditation();
    await uploadAudio(id).expect(200);
    const res = await call('post', '/practices/bulk').send({ action: 'publish', ids: [id] }).expect(200);
    expect(res.body.data.skipped).toEqual([{ id, reason: 'needs_cover' }]);
  });

  it('validates the action and ids', async () => {
    await call('post', '/practices/bulk').send({ action: 'archive', ids: ['64b7f0000000000000000000'] }).expect(400);
    await call('post', '/practices/bulk').send({ action: 'publish', ids: [] }).expect(400);
    await call('post', '/practices/bulk').send({ action: 'publish', ids: ['nope'] }).expect(400);
  });
});

describe('list', () => {
  it('tabs with counts, search by title or narrator, filters, 8 per page, newest update first', async () => {
    for (let i = 0; i < 9; i++) {
      await meditation({ title: `Session ${i}`, narratorName: i % 2 ? 'Elena Rostova' : 'Jonas Petrauskas', categoryId: i < 3 ? calm : sleep });
    }
    await breathing({ status: 'published' });
    const first = (await Practice.findOne({ title: 'Session 0' }))!._id.toString();
    await call('patch', `/practices/${first}`).send({ description: 'Touched last' }).expect(200);

    const page1 = await call('get', '/practices').expect(200);
    expect(page1.body.data.counts).toEqual({ meditations: 9, breathing: 1, published: 1 });
    expect(page1.body.meta).toEqual({ page: 1, limit: 8, total: 9, totalPage: 2 });
    expect(page1.body.data.practices).toHaveLength(8);
    expect(page1.body.data.practices[0]).toMatchObject({ id: first, title: 'Session 0', category: { name: 'Calm down' }, narratorName: 'Jonas Petrauskas', status: 'draft', placement: null });

    const page2 = await call('get', '/practices?page=2').expect(200);
    expect(page2.body.data.practices).toHaveLength(1);

    const byNarrator = await call('get', '/practices?search=rostova').expect(200);
    expect(byNarrator.body.meta.total).toBe(4);
    const byTitle = await call('get', '/practices?search=session 8').expect(200);
    expect(byTitle.body.meta.total).toBe(1);
    const regexSafe = await call('get', '/practices?search=.*').expect(200);
    expect(regexSafe.body.meta.total).toBe(0);

    const inCategory = await call('get', `/practices?categoryId=${calm}`).expect(200);
    expect(inCategory.body.meta.total).toBe(3);

    const drafts = await call('get', '/practices?status=draft').expect(200);
    expect(drafts.body.meta.total).toBe(9);
    const published = await call('get', '/practices?status=published').expect(200);
    expect(published.body.meta.total).toBe(0);

    const breathTab = await call('get', '/practices?type=breathing&search=nervous').expect(200);
    expect(breathTab.body.data.practices[0]).toMatchObject({ type: 'breathing', subtitle: 'Settle the nervous system', pattern: { text: '4 · 2 · 6' }, sessionLengthsMinutes: [1, 3, 5] });

    await call('get', '/practices?status=archived').expect(400);
  });
});

describe('uploads', () => {
  it('audio: reads duration/codec/bitrate, stores under private/audio and gives a signed preview', async () => {
    const id = await meditation();
    const res = await uploadAudio(id).expect(200);

    expect(res.body.data.meditation.audio).toEqual({
      fileName: 'letting-go-of-the-day.m4a',
      sizeBytes: fs.statSync(path.join(AUDIO, 'tone-75s.m4a')).size,
      codec: 'AAC',
      bitrateKbps: expect.any(Number),
      durationSeconds: 75,
      previewUrl: expect.stringMatching(/\/media\/private\/audio\/[0-9a-f-]+\.m4a$/),
    });
    const key = (await Practice.findById(id))!.meditation!.audioUrl!;
    expect(key).toMatch(/^private\/audio\//);
    expect(fs.existsSync(fileOf(key))).toBe(true);
  });

  it('replacing audio or a cover deletes the old file after the new one is saved', async () => {
    const id = await meditation();
    await uploadAudio(id).expect(200);
    const oldAudio = (await Practice.findById(id))!.meditation!.audioUrl!;
    await uploadAudio(id, 'tone-3s.mp3', 'short.mp3').expect(200);
    const p = await Practice.findById(id);
    expect(p!.meditation).toMatchObject({ audioFileName: 'short.mp3', audioCodec: 'MP3', durationSeconds: 3 });
    expect(fs.existsSync(fileOf(oldAudio))).toBe(false);
    expect(fs.existsSync(fileOf(p!.meditation!.audioUrl!))).toBe(true);

    await (await uploadCover(id)).status;
    const oldCover = (await Practice.findById(id))!.imageUrl;
    const res = await (await uploadCover(id, 2400, 2400)).body;
    expect(res.data.meditation.coverUrl).toMatch(/\/media\/public\/covers\/[0-9a-f-]+\.jpg$/);
    expect(fs.existsSync(fileOf(oldCover))).toBe(false);
    const newCover = (await Practice.findById(id))!.imageUrl;
    expect(await sharp(fs.readFileSync(fileOf(newCover))).metadata()).toMatchObject({ width: 1200, height: 1500 });
  });

  it('rejects wrong magic bytes, oversized audio and small covers, keeping the current files', async () => {
    const id = await meditation();
    await uploadAudio(id).expect(200);
    const current = (await Practice.findById(id))!.meditation!.audioUrl;

    const fake = await call('put', `/practices/${id}/audio`).attach('audio', Buffer.from('<html>not audio</html>'), 'fake.m4a').expect(400);
    expect(fake.body.message).toMatch(/M4A, MP3 or AAC/);

    const big = Buffer.concat([Buffer.from([0x49, 0x44, 0x33]), Buffer.alloc(1.2 * 1024 * 1024)]);
    await call('put', `/practices/${id}/audio`).attach('audio', big, 'big.mp3').expect(413);
    await call('put', `/practices/${id}/audio`).expect(400);

    expect((await Practice.findById(id))!.meditation!.audioUrl).toBe(current);

    const small = await uploadCover(id, 1199, 1500);
    expect(small.status).toBe(400);
    expect(small.body.message).toMatch(/at least 1200×1500/);

    // Temp files are gone whatever happened.
    await new Promise((r) => setTimeout(r, 50));
    const leftovers = fs.existsSync(UPLOAD_TMP_DIR) ? fs.readdirSync(UPLOAD_TMP_DIR) : [];
    expect(leftovers).toEqual([]);
  });

  it('removes the partial temp file when the client aborts mid-upload (Studio cancel)', async () => {
    const id = await meditation();
    const server = http.createServer(app).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    try {
      const boundary = 'romu-abort-test';
      const req = http.request({
        host: '127.0.0.1',
        port,
        method: 'PUT',
        path: `/api/v1/admin/practices/${id}/audio`,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': String(50 * 1024 * 1024), // never fully sent
        },
      });
      req.on('error', () => undefined);
      req.write(`--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="long.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n`);
      req.write(Buffer.alloc(512 * 1024, 1));

      await waitFor(() => tmpUploads().some((f) => f.size > 0)); // partial file on disk
      req.destroy(); // the client cancels
      await waitFor(() => tmpUploads().length === 0);
      expect((await Practice.findById(id))!.meditation!.audioUrl).toBeFalsy();
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it('sweepUploadTmpDir removes only stale temp uploads', async () => {
    fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });
    const stale = path.join(UPLOAD_TMP_DIR, 'stale-test.upload');
    const fresh = path.join(UPLOAD_TMP_DIR, 'fresh-test.upload');
    fs.writeFileSync(stale, 'x');
    fs.writeFileSync(fresh, 'x');
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    fs.utimesSync(stale, twoHoursAgo, twoHoursAgo);
    try {
      expect(await sweepUploadTmpDir()).toBe(1);
      expect(fs.existsSync(stale)).toBe(false);
      expect(fs.existsSync(fresh)).toBe(true);
    } finally {
      fs.rmSync(stale, { force: true });
      fs.rmSync(fresh, { force: true });
    }
  });

  it('breathing icon: malicious SVG is cleaned before it is stored', async () => {
    const id = await breathing();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" onload="alert(1)"><script>alert(2)</script><path d="M0 0h48v48z"/></svg>';
    const res = await call('put', `/practices/${id}/icon`).attach('icon', Buffer.from(svg), 'calm-down.svg').expect(200);

    expect(res.body.data.breathing.iconUrl).toMatch(/\/media\/public\/breathing-icons\/[0-9a-f-]+\.svg$/);
    const storedKey = (await Practice.findById(id))!.imageUrl;
    expect(res.body.data.breathing.icon).toEqual({
      url: res.body.data.breathing.iconUrl,
      fileName: 'calm-down.svg',
      sizeBytes: fs.statSync(fileOf(storedKey)).size, // the sanitized file
      width: 48,
      height: 48,
      format: 'svg',
    });
    const stored = fs.readFileSync(fileOf((await Practice.findById(id))!.imageUrl), 'utf8');
    expect(stored).not.toMatch(/script|onload|alert/);
    expect(stored).toContain('<path d="M0 0h48v48z"');
    expect((await actions(id)).slice(0, 2)).toEqual(['created', 'icon_replaced']);

    // A PNG replaces it; the detail view reports the new file.
    const pngRes = await call('put', `/practices/${id}/icon`).attach('icon', await png(1024, 1024), 'Ramybė.png').expect(200);
    expect(pngRes.body.data.breathing.icon).toMatchObject({ fileName: 'Ramybė.png', width: 512, height: 512, format: 'png' });
    const detail = await call('get', `/practices/${id}`).expect(200);
    expect(detail.body.data.breathing.icon).toEqual(pngRes.body.data.breathing.icon);

    await call('put', `/practices/${id}/icon`).attach('icon', await png(95, 95), 'tiny.png').expect(400);
    await call('put', `/practices/${id}/icon`).attach('icon', await png(200, 100), 'wide.png').expect(400);
  });

  it('files only go to the right type', async () => {
    const med = await meditation();
    const breath = await breathing();
    await uploadAudio(breath).expect(400);
    await call('put', `/practices/${med}/icon`).attach('icon', await png(96, 96), 'i.png').expect(400);
    expect(await Practice.countDocuments({ imageUrl: { $ne: '' } })).toBe(0);
  });
});

describe('detail', () => {
  it('returns Created / Updated / Plays and the file info', async () => {
    const id = await readyMeditation();
    await Practice.updateOne({ _id: id }, { playCount: 1284 });

    const res = await call('get', `/practices/${id}`).expect(200);
    expect(res.body.data).toMatchObject({
      id,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      playCount: 1284,
      meditation: {
        coverUrl: expect.stringMatching(/public\/covers/),
        audio: { fileName: 'letting-go-of-the-day.m4a', codec: 'AAC', durationSeconds: 75, previewUrl: expect.any(String) },
      },
    });
    await call('get', '/practices/64b7f0000000000000000000').expect(404);
  });
});

describe('access', () => {
  it('rejects app user tokens', async () => {
    await createVerifiedUser('natasha@example.com');
    const { accessToken } = await authServices.login({ email: 'natasha@example.com', password: PASSWORD });
    await request(app).get('/api/v1/admin/practices').set('Authorization', `Bearer ${accessToken}`).expect(401);
    await request(app).get('/api/v1/admin/practices').expect(401);
  });
});
