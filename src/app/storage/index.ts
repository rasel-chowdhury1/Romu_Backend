import { createReadStream } from 'fs';
import { stat } from 'fs/promises';
import config from '../config';
import { logger } from '../utils/logger';
import { deleteFile } from '../utils/deleteFile';
import { StorageService } from './storage.interface';
import { LocalStorage } from './localStorage';
import { createS3Storage } from './s3Storage';
import {
  cacheControlFor,
  isStorageKey,
  MediaFolder,
  newKey,
  SIGNED_URL_TTL_SECONDS,
} from './keys';

let instance: StorageService | null = null;

export const getStorage = (): StorageService => {
  if (!instance) {
    instance =
      config.storage.driver === 's3'
        ? createS3Storage({ ...config.storage.s3, publicMediaBaseUrl: config.storage.publicMediaBaseUrl })
        : new LocalStorage(config.storage.uploadDir, config.backend_url ?? '');
  }
  return instance;
};

// Saves a file under a fresh unique key with the right caching headers.
export const saveMedia = async (folder: MediaFolder, extension: string, body: Buffer, contentType: string) => {
  const key = newKey(folder, extension);
  await getStorage().save({ key, body, contentType, cacheControl: cacheControlFor(key) });
  return key;
};

// Streams a file from disk (e.g. a temp upload) under a fresh unique key.
export const saveMediaFile = async (folder: MediaFolder, extension: string, filePath: string, contentType: string) => {
  const key = newKey(folder, extension);
  const { size } = await stat(filePath);
  await getStorage().save({
    key,
    body: createReadStream(filePath),
    contentLength: size,
    contentType,
    cacheControl: cacheControlFor(key),
  });
  return key;
};

// DB fields hold storage keys. Older documents may hold a path or URL from
// before the storage layer (e.g. "/uploads/profile/x.jpg"): returned as-is.
export const toPublicMediaUrl = (value?: string | null): string | null => {
  if (!value) return null;
  return isStorageKey(value) ? getStorage().publicUrl(value) : value;
};

// Fresh 15-minute URL per request (private audio).
export const toSignedMediaUrl = async (value?: string | null): Promise<string | null> => {
  if (!value) return null;
  return isStorageKey(value) ? getStorage().signedUrl(value, SIGNED_URL_TTL_SECONDS) : value;
};

// Best effort: a failed cleanup must not fail the request that replaced it.
export const deleteMedia = async (value?: string | null) => {
  if (!value) return;
  try {
    if (isStorageKey(value)) await getStorage().delete(value);
    else deleteFile(value); // legacy local path; guarded to public/uploads
  } catch (err) {
    logger.error(`Failed to delete media ${value}: ${(err as Error).message}`);
  }
};

export * from './keys';
export type { StorageService } from './storage.interface';
