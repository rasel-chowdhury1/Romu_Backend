import { randomUUID } from 'crypto';

// public/  → readable without a signature (avatars, covers, icons)
// private/ → only through signed URLs (meditation audio)
export const MEDIA_FOLDERS = {
  avatars: 'public/avatars',
  covers: 'public/covers', // meditation covers
  breathingIcons: 'public/breathing-icons',
  categoryIcons: 'public/categories',
  audio: 'private/audio',
} as const;

export type MediaFolder = (typeof MEDIA_FOLDERS)[keyof typeof MEDIA_FOLDERS];

// Keys are content-independent and unique, so replacing a file always gets a
// new key and CDN/browser caches can keep objects forever.
export const CACHE_CONTROL = {
  public: 'public, max-age=31536000, immutable',
  private: 'private, max-age=31536000, immutable',
} as const;

export const SIGNED_URL_TTL_SECONDS = 15 * 60;

const KEY_PATTERN = /^(public|private)(\/[a-z0-9][a-z0-9-]*)+\.[a-z0-9]{1,8}$/;

export const newKey = (folder: MediaFolder, extension: string) =>
  `${folder}/${randomUUID()}.${extension.toLowerCase()}`;

export const isStorageKey = (value: unknown): value is string =>
  typeof value === 'string' && KEY_PATTERN.test(value) && !value.includes('..');

export const isPublicKey = (key: string) => key.startsWith('public/');

export const assertStorageKey = (key: string) => {
  if (!isStorageKey(key)) throw new Error(`Invalid storage key: ${key}`);
};

export const cacheControlFor = (key: string) =>
  isPublicKey(key) ? CACHE_CONTROL.public : CACHE_CONTROL.private;
