import fs from 'fs/promises';
import { createWriteStream } from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { StorageSaveInput, StorageService } from './storage.interface';
import { assertStorageKey, isPublicKey } from './keys';

// Dev/test driver: files under `root`, served by Express at /media.
// No real signing: private keys are served like public ones.
export class LocalStorage implements StorageService {
  private readonly root: string;

  constructor(root: string, private readonly baseUrl = '') {
    this.root = path.resolve(root);
  }

  // Path-traversal guard: the key must be well-formed and stay inside root.
  private filePath(key: string) {
    assertStorageKey(key);
    const resolved = path.resolve(this.root, key);
    if (!resolved.startsWith(this.root + path.sep)) {
      throw new Error(`Storage key escapes the upload directory: ${key}`);
    }
    return resolved;
  }

  async save({ key, body }: StorageSaveInput) {
    const target = this.filePath(key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    if (Buffer.isBuffer(body)) {
      await fs.writeFile(target, body, { flag: 'wx' }); // never overwrite
      return { key };
    }
    try {
      await pipeline(body, createWriteStream(target, { flags: 'wx' }));
    } catch (err) {
      // Don't leave a partial file behind (unless the key already existed).
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') await fs.rm(target, { force: true });
      throw err;
    }
    return { key };
  }

  async delete(key: string) {
    try {
      await fs.unlink(this.filePath(key));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }

  publicUrl(key: string) {
    this.filePath(key);
    if (!isPublicKey(key)) throw new Error(`Not a public key: ${key}`);
    return `${this.baseUrl}/media/${key}`;
  }

  async signedUrl(key: string) {
    this.filePath(key);
    return `${this.baseUrl}/media/${key}`;
  }
}
