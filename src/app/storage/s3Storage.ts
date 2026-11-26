import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StorageSaveInput, StorageService } from './storage.interface';
import { assertStorageKey, isPublicKey } from './keys';

export interface S3StorageConfig {
  bucket?: string;
  region: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  endpoint?: string;
  publicMediaBaseUrl?: string;
}

// S3 (or R2 / MinIO via `endpoint`). The bucket policy makes only public/
// readable; private/ objects are served through presigned GET URLs.
export class S3Storage implements StorageService {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
    private readonly publicBaseUrl: string,
  ) {}

  async save({ key, body, contentLength, contentType, cacheControl }: StorageSaveInput) {
    assertStorageKey(key);
    if (!Buffer.isBuffer(body) && contentLength === undefined) {
      throw new Error('S3 uploads from a stream need contentLength');
    }
    // A single streamed PutObject (up to 5 GB): the file is read from disk as
    // it is sent, never buffered whole.
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentLength: Buffer.isBuffer(body) ? body.length : contentLength,
        ContentType: contentType,
        CacheControl: cacheControl,
      }),
    );
    return { key };
  }

  async delete(key: string) {
    assertStorageKey(key);
    // S3 returns success for missing keys.
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  publicUrl(key: string) {
    assertStorageKey(key);
    if (!isPublicKey(key)) throw new Error(`Not a public key: ${key}`);
    return `${this.publicBaseUrl}/${key}`;
  }

  async signedUrl(key: string, expiresInSeconds: number) {
    assertStorageKey(key);
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: expiresInSeconds,
    });
  }
}

export const createS3Storage = (cfg: S3StorageConfig) => {
  if (!cfg.bucket || !cfg.publicMediaBaseUrl) {
    throw new Error('STORAGE_DRIVER=s3 needs S3_BUCKET and PUBLIC_MEDIA_BASE_URL');
  }

  const client = new S3Client({
    region: cfg.region,
    ...(cfg.endpoint && { endpoint: cfg.endpoint, forcePathStyle: true }),
    // Without explicit keys the SDK uses its default chain (IAM role, env, …).
    ...(cfg.accessKeyId &&
      cfg.secretAccessKey && {
        credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
      }),
  });

  return new S3Storage(client, cfg.bucket, cfg.publicMediaBaseUrl.replace(/\/+$/, ''));
};
