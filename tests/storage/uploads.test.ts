import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import sharp from 'sharp';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { detectAudioType, InvalidAudioError, probeAudio } from '../../src/app/utils/audioProbe';
import { sanitizeSvg, InvalidSvgError } from '../../src/app/utils/svgSanitizer';
import { InvalidImageError, processCover, processIcon } from '../../src/app/utils/image';
import { MEDIA_FOLDERS, saveMediaFile } from '../../src/app/storage';
import { S3Storage } from '../../src/app/storage/s3Storage';
import config from '../../src/app/config';

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'audio');
const fixture = (name: string) => path.join(FIXTURES, name);

const tmpFile = (name: string, content: Buffer | string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'romu-test-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return file;
};

const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 4, background: { r: 10, g: 120, b: 80, alpha: 0.6 } } }).png().toBuffer();

describe('audio: magic bytes', () => {
  it('recognises m4a, mp3 (ID3 and frame sync) and ADTS aac', () => {
    expect(detectAudioType(fs.readFileSync(fixture('tone-3s.m4a')))).toBe('m4a');
    expect(detectAudioType(fs.readFileSync(fixture('tone-3s.mp3')))).toBe('mp3');
    expect(detectAudioType(fs.readFileSync(fixture('tone-3s.aac')))).toBe('aac');
    expect(detectAudioType(Buffer.from([0xff, 0xfb, 0x90, 0x64]))).toBe('mp3'); // MPEG-1 Layer III
    expect(detectAudioType(Buffer.from([0xff, 0xf1, 0x50, 0x80]))).toBe('aac'); // ADTS
    expect(detectAudioType(Buffer.from('RIFF....WAVEfmt '))).toBeNull();
    expect(detectAudioType(Buffer.from('<?php echo 1; ?>'))).toBeNull();
  });
});

describe('audio: ffprobe', () => {
  it.each([
    ['tone-3s.m4a', { type: 'm4a', contentType: 'audio/mp4', codec: 'AAC', durationSeconds: 3 }],
    ['tone-3s.mp3', { type: 'mp3', contentType: 'audio/mpeg', codec: 'MP3', durationSeconds: 3 }],
    ['tone-3s.aac', { type: 'aac', contentType: 'audio/aac', codec: 'AAC', durationSeconds: 3 }],
    ['tone-75s.m4a', { type: 'm4a', codec: 'AAC', durationSeconds: 75 }],
  ])('reads duration, codec and bitrate of %s', async (name, expected) => {
    const info = await probeAudio(fixture(name));
    expect(info).toMatchObject(expected);
    expect(info.bitrateKbps).toEqual(expect.any(Number));
  });

  it('rejects files whose bytes are not audio, whatever their name', async () => {
    await expect(probeAudio(tmpFile('evil.m4a', '<script>alert(1)</script>'))).rejects.toBeInstanceOf(InvalidAudioError);
    await expect(probeAudio(tmpFile('cover.mp3', await png(10, 10)))).rejects.toBeInstanceOf(InvalidAudioError);
  });

  it('rejects a file with audio magic bytes that ffprobe cannot read', async () => {
    const truncated = fs.readFileSync(fixture('tone-3s.m4a')).subarray(0, 40);
    await expect(probeAudio(tmpFile('cut.m4a', truncated))).rejects.toBeInstanceOf(InvalidAudioError);

    const fakeMp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(200, 0x41)]);
    await expect(probeAudio(tmpFile('fake.mp3', fakeMp3))).rejects.toBeInstanceOf(InvalidAudioError);
  });
});

describe('SVG sanitizing', () => {
  const malicious = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 48 48" onload="alert(1)">
  <script>alert('xss')</script>
  <style>@import url(https://evil.example/x.css); .a { fill: url(https://evil.example/p.svg#p) }</style>
  <style>.ok { fill: url(#grad) }</style>
  <defs><linearGradient id="grad"><stop offset="0" stop-color="#2F5D50"/></linearGradient></defs>
  <path id="leaf" class="ok" d="M0 0h48v48z" onclick="steal()" fill="url(#grad)"/>
  <circle r="4" style="background:url(javascript:alert(1))"/>
  <foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><iframe src="https://evil.example"></iframe></body></foreignObject>
  <a href="javascript:alert(1)"><rect width="1" height="1"/></a>
  <use href="#leaf"/>
  <use xlink:href="https://evil.example/sprite.svg#icon"/>
  <image href="https://evil.example/track.png" width="1" height="1"/>
  <animate attributeName="href" values="javascript:alert(1)"/>
  <set attributeName="onmouseover" to="alert(1)"/>
</svg>`;

  it('strips scripts, handlers, foreignObject, links, animations and external references', () => {
    const { svg, width, height } = sanitizeSvg(malicious);
    expect([width, height]).toEqual([48, 48]);

    for (const bad of ['<script', 'onload', 'onclick', 'alert', 'foreignObject', 'iframe', 'javascript:', 'evil.example', '@import', '<animate', '<set', '<image', '<a ']) {
      expect(svg).not.toContain(bad);
    }
    // Same-document paint references stay; <use> is dropped entirely
    // (DOMPurify's default, a classic bypass vector).
    expect(svg).toContain('fill="url(#grad)"');
    expect(svg).toContain('.ok { fill: url(#grad) }');
    expect(svg).toContain('<path id="leaf" class="ok" d="M0 0h48v48z"');
    expect(svg).not.toContain('<use');
    expect(svg).toMatch(/^<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  });

  it('rejects DOCTYPE/ENTITY tricks, non-square and non-SVG input', () => {
    expect(() =>
      sanitizeSvg('<!DOCTYPE svg [<!ENTITY x "y">]><svg viewBox="0 0 10 10">&x;</svg>'),
    ).toThrow(InvalidSvgError);
    expect(() => sanitizeSvg('<svg viewBox="0 0 48 24"><path d="M0 0"/></svg>')).toThrow(/square/);
    expect(() => sanitizeSvg('<svg><path d="M0 0"/></svg>')).toThrow(/viewBox/);
    expect(() => sanitizeSvg('<div>hi</div>')).toThrow(InvalidSvgError);
    expect(sanitizeSvg('<svg width="96px" height="96"><path d="M0 0"/></svg>')).toMatchObject({ width: 96, height: 96 });
  });
});

describe('icons and covers', () => {
  it('icons: sanitized SVG, or square PNG of at least 96 px (big ones scaled to 512)', async () => {
    const svg = await processIcon(Buffer.from('<svg viewBox="0 0 24 24" onload="x()"><path d="M1 1"/></svg>'));
    expect(svg).toMatchObject({ extension: 'svg', contentType: 'image/svg+xml' });
    expect(svg.body.toString()).not.toContain('onload');

    const small = await processIcon(await png(96, 96));
    expect(small).toMatchObject({ extension: 'png', contentType: 'image/png' });
    expect(await sharp(small.body).metadata()).toMatchObject({ width: 96, height: 96, hasAlpha: true });

    const big = await processIcon(await png(1024, 1024));
    expect(await sharp(big.body).metadata()).toMatchObject({ width: 512, height: 512 });

    await expect(processIcon(await png(95, 95))).rejects.toThrow(/at least 96/);
    await expect(processIcon(await png(200, 100))).rejects.toThrow(/square/);
    const jpeg = await sharp(await png(200, 200)).jpeg().toBuffer();
    await expect(processIcon(jpeg)).rejects.toBeInstanceOf(InvalidImageError);
  });

  it('covers: at least 1200×1500, cropped to a 1200×1500 (4:5) JPEG', async () => {
    const exact = await processCover(await png(1200, 1500));
    expect(await sharp(exact.body).metadata()).toMatchObject({ format: 'jpeg', width: 1200, height: 1500 });

    const square = await processCover(await png(2400, 2400));
    expect(await sharp(square.body).metadata()).toMatchObject({ width: 1200, height: 1500 });

    await expect(processCover(await png(1199, 1500))).rejects.toThrow(/at least 1200×1500/);
    await expect(processCover(await png(1500, 1200))).rejects.toThrow(/at least 1200×1500/);
    const gif = await sharp({ create: { width: 1300, height: 1600, channels: 3, background: '#fff' } }).gif().toBuffer();
    await expect(processCover(gif)).rejects.toThrow(/JPG or PNG/);
  });
});

describe('streaming saves', () => {
  it('local driver streams a file from disk under a new key', async () => {
    const key = await saveMediaFile(MEDIA_FOLDERS.audio, 'm4a', fixture('tone-75s.m4a'), 'audio/mp4');
    expect(key).toMatch(/^private\/audio\/[0-9a-f-]+\.m4a$/);
    const stored = fs.readFileSync(path.join(config.storage.uploadDir, key));
    expect(stored.equals(fs.readFileSync(fixture('tone-75s.m4a')))).toBe(true);
  });

  it('S3 driver sends a stream with its ContentLength (never buffers it)', async () => {
    const sent: PutObjectCommand[] = [];
    const client = { send: jest.fn(async (cmd: PutObjectCommand) => void sent.push(cmd)) } as unknown as S3Client;
    const s3 = new S3Storage(client, 'bucket', 'https://cdn.example');

    const body = fs.createReadStream(fixture('tone-3s.mp3'));
    await s3.save({ key: 'private/audio/a.mp3', body, contentLength: 12451, contentType: 'audio/mpeg', cacheControl: 'private' });
    expect(sent[0].input).toMatchObject({ Key: 'private/audio/a.mp3', ContentLength: 12451, ContentType: 'audio/mpeg' });
    expect(sent[0].input.Body).toBe(body);

    await expect(
      s3.save({ key: 'private/audio/b.mp3', body: Readable.from(['x']), contentType: 'audio/mpeg', cacheControl: 'private' }),
    ).rejects.toThrow(/contentLength/);
  });
});
