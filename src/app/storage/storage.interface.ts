import { Readable } from 'stream';

// Media storage used by every upload (avatars, covers, icons, audio). The DB
// stores object keys; URLs are built when serializing.
export interface StorageSaveInput {
  key: string;
  // A stream for large files (audio), so they're never held in memory.
  body: Buffer | Readable;
  // Required with a stream (S3 needs the length up front).
  contentLength?: number;
  contentType: string;
  cacheControl: string;
}

export interface StorageService {
  // Writes a new object. Keys are unique, so this never overwrites.
  save(input: StorageSaveInput): Promise<{ key: string }>;
  // Removes an object; deleting a missing object is not an error.
  delete(key: string): Promise<void>;
  // Unsigned URL; only for keys under public/.
  publicUrl(key: string): string;
  // Time-limited URL for any key (used for private/ audio).
  signedUrl(key: string, expiresInSeconds: number): Promise<string>;
}
