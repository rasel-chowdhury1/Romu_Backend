import fs from 'fs';
import os from 'os';
import path from 'path';

jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest.fn().mockResolvedValue('https://bucket.example/private/audio/x.m4a?X-Amz-Signature=abc'),
}));

import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { LocalStorage } from '../../src/app/storage/localStorage';
import { createS3Storage, S3Storage } from '../../src/app/storage/s3Storage';
import { CACHE_CONTROL, isStorageKey, newKey } from '../../src/app/storage/keys';
import { toPublicMediaUrl, toSignedMediaUrl } from '../../src/app/storage';

describe('keys', () => {
  it('are unique, lower-case and validated', () => {
    const a = newKey('public/avatars', 'JPG');
    expect(a).toMatch(/^public\/avatars\/[0-9a-f-]{36}\.jpg$/);
    expect(newKey('public/avatars', 'jpg')).not.toBe(a);

    expect(isStorageKey('private/audio/abc.m4a')).toBe(true);
    expect(isStorageKey('/uploads/profile/x.jpg')).toBe(false);
    expect(isStorageKey('public/../../etc/passwd.txt')).toBe(false);
    expect(isStorageKey('https://cdn.example/public/a.jpg')).toBe(false);
  });
});

describe('local driver', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'romu-local-'));
  const storage = new LocalStorage(root, 'http://api.test');
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('saves, never overwrites, and deletes', async () => {
    const key = newKey('public/avatars', 'jpg');
    await storage.save({ key, body: Buffer.from('a'), contentType: 'image/jpeg', cacheControl: CACHE_CONTROL.public });
    expect(fs.readFileSync(path.join(root, key), 'utf8')).toBe('a');

    await expect(
      storage.save({ key, body: Buffer.from('b'), contentType: 'image/jpeg', cacheControl: CACHE_CONTROL.public }),
    ).rejects.toThrow();

    await storage.delete(key);
    expect(fs.existsSync(path.join(root, key))).toBe(false);
    await expect(storage.delete(key)).resolves.toBeUndefined(); // missing is fine
  });

  it('builds /media URLs; public URLs only for public keys', async () => {
    expect(storage.publicUrl('public/avatars/a.jpg')).toBe('http://api.test/media/public/avatars/a.jpg');
    expect(() => storage.publicUrl('private/audio/a.m4a')).toThrow(/Not a public key/);
    await expect(storage.signedUrl('private/audio/a.m4a')).resolves.toBe('http://api.test/media/private/audio/a.m4a');
  });

  it('refuses keys that could escape the upload directory', async () => {
    await expect(storage.delete('../outside.txt')).rejects.toThrow(/Invalid storage key/);
    await expect(
      storage.save({ key: 'public/../../x.txt', body: Buffer.from(''), contentType: 'text/plain', cacheControl: '' }),
    ).rejects.toThrow(/Invalid storage key/);
  });
});

describe('s3 driver (mocked client)', () => {
  const send = jest.fn().mockResolvedValue({});
  const storage = new S3Storage({ send } as unknown as S3Client, 'romu-media', 'https://cdn.romu.app');
  afterEach(() => send.mockClear());

  it('uploads with Content-Type and Cache-Control', async () => {
    await storage.save({
      key: 'public/avatars/a.jpg',
      body: Buffer.from('x'),
      contentType: 'image/jpeg',
      cacheControl: CACHE_CONTROL.public,
    });

    const command = send.mock.calls[0][0];
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command.input).toMatchObject({
      Bucket: 'romu-media',
      Key: 'public/avatars/a.jpg',
      ContentType: 'image/jpeg',
      CacheControl: 'public, max-age=31536000, immutable',
    });
  });

  it('deletes through DeleteObject', async () => {
    await storage.delete('private/audio/a.m4a');
    expect(send.mock.calls[0][0]).toBeInstanceOf(DeleteObjectCommand);
    expect(send.mock.calls[0][0].input).toEqual({ Bucket: 'romu-media', Key: 'private/audio/a.m4a' });
  });

  it('presigns GET URLs with the given lifetime', async () => {
    const url = await storage.signedUrl('private/audio/a.m4a', 900);
    expect(url).toContain('X-Amz-Signature');

    const [, command, options] = (getSignedUrl as jest.Mock).mock.calls[0];
    expect(command).toBeInstanceOf(GetObjectCommand);
    expect(command.input).toEqual({ Bucket: 'romu-media', Key: 'private/audio/a.m4a' });
    expect(options).toEqual({ expiresIn: 900 });
  });

  it('serves public keys from PUBLIC_MEDIA_BASE_URL and refuses private ones', () => {
    expect(storage.publicUrl('public/categories/moon.svg')).toBe('https://cdn.romu.app/public/categories/moon.svg');
    expect(() => storage.publicUrl('private/audio/a.m4a')).toThrow(/Not a public key/);
  });

  it('needs a bucket and a public base URL', () => {
    expect(() => createS3Storage({ region: 'eu-central-1' })).toThrow(/S3_BUCKET and PUBLIC_MEDIA_BASE_URL/);
    expect(() =>
      createS3Storage({ region: 'eu-central-1', bucket: 'b', publicMediaBaseUrl: 'https://cdn/', endpoint: 'http://minio:9000' }),
    ).not.toThrow();
  });
});

describe('media URL helpers', () => {
  it('turn keys into URLs and pass older stored paths through', async () => {
    expect(toPublicMediaUrl('public/avatars/a.jpg')).toMatch(/\/media\/public\/avatars\/a\.jpg$/);
    expect(toPublicMediaUrl('/uploads/profile/old.jpg')).toBe('/uploads/profile/old.jpg');
    expect(toPublicMediaUrl('')).toBeNull();
    await expect(toSignedMediaUrl('private/audio/a.m4a')).resolves.toMatch(/\/media\/private\/audio\/a\.m4a$/);
  });
});
