import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep, dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Injectable } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import type { AppConfig } from '@assetnest/config';

/**
 * Private object storage behind one interface.
 *
 * - `local` (default): filesystem under STORAGE_ROOT, containment-checked.
 * - `s3`: any S3-compatible bucket (AWS S3, MinIO, …) via the AWS SDK v3.
 *
 * Object keys are opaque and UUID-based in both drivers — user-controlled
 * filenames never reach the backend. Downloads are always authorized by the
 * API first; drivers only ever store/serve bytes for an already-scoped key.
 */

const EXTENSION_BY_MIME: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'text/plain': '.txt',
};

export function extensionForMime(mime: string): string | undefined {
  return EXTENSION_BY_MIME[mime];
}

export function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export interface ObjectStorage {
  /** Object key: <workspaceId>/<assetId>/<uuid><ext> — opaque and traversal-proof. */
  buildObjectKey(workspaceId: string, assetId: string, mime: string): string;
  put(objectKey: string, buffer: Buffer, contentType?: string): Promise<void>;
  putStream(objectKey: string, stream: Readable, contentType?: string): Promise<void>;
  stat(objectKey: string): Promise<{ size: number } | null>;
  getStream(objectKey: string): Promise<Readable>;
  remove(objectKey: string): Promise<void>;
  exists(objectKey: string): Promise<boolean>;
}

function buildObjectKey(workspaceId: string, assetId: string, mime: string): string {
  const ext = extensionForMime(mime) ?? '.bin';
  return `${workspaceId}/${assetId}/${randomUUID()}${ext}`;
}

@Injectable()
export class LocalStorage implements ObjectStorage {
  private readonly root: string;

  constructor(root: string) {
    if (!isAbsolute(root)) {
      this.root = resolve(process.cwd(), root);
    } else {
      this.root = resolve(root);
    }
  }

  buildObjectKey(workspaceId: string, assetId: string, mime: string): string {
    return buildObjectKey(workspaceId, assetId, mime);
  }

  private resolveInsideRoot(objectKey: string): string {
    const target = resolve(join(this.root, objectKey));
    if (target !== this.root && !target.startsWith(this.root + sep)) {
      throw new Error('storage containment violation');
    }
    return target;
  }

  async put(objectKey: string, buffer: Buffer): Promise<void> {
    const target = this.resolveInsideRoot(objectKey);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, buffer);
  }

  async putStream(objectKey: string, stream: Readable): Promise<void> {
    const target = this.resolveInsideRoot(objectKey);
    await mkdir(dirname(target), { recursive: true });
    await pipeline(stream, createWriteStream(target));
  }

  async stat(objectKey: string): Promise<{ size: number } | null> {
    try {
      const target = this.resolveInsideRoot(objectKey);
      const info = await stat(target);
      return { size: info.size };
    } catch {
      return null;
    }
  }

  async getStream(objectKey: string): Promise<Readable> {
    return createReadStream(this.resolveInsideRoot(objectKey));
  }

  async remove(objectKey: string): Promise<void> {
    try {
      await unlink(this.resolveInsideRoot(objectKey));
    } catch {
      // Already gone — deletion is idempotent.
    }
  }

  async exists(objectKey: string): Promise<boolean> {
    return existsSync(this.resolveInsideRoot(objectKey));
  }
}

export interface S3StorageOptions {
  bucket: string;
  region: string;
  endpoint?: string;
  forcePathStyle?: boolean;
  accessKeyId?: string;
  secretAccessKey?: string;
  /** Key prefix applied inside the bucket (logical keys stay unprefixed). */
  prefix?: string;
  /** Injectable for tests; defaults to a real S3Client. */
  client?: S3Client;
}

@Injectable()
export class S3Storage implements ObjectStorage {
  private readonly bucket: string;
  private readonly prefix: string;
  private readonly client: S3Client;

  constructor(options: S3StorageOptions) {
    this.bucket = options.bucket;
    this.prefix = (options.prefix ?? '').replace(/^\/+|\/+$/g, '');
    this.client =
      options.client ??
      new S3Client({
        region: options.region,
        ...(options.endpoint ? { endpoint: options.endpoint } : {}),
        ...(options.forcePathStyle ? { forcePathStyle: true } : {}),
        ...(options.accessKeyId && options.secretAccessKey
          ? { credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey } }
          : {}),
      });
  }

  private key(objectKey: string): string {
    return this.prefix ? `${this.prefix}/${objectKey}` : objectKey;
  }

  buildObjectKey(workspaceId: string, assetId: string, mime: string): string {
    return buildObjectKey(workspaceId, assetId, mime);
  }

  async put(objectKey: string, buffer: Buffer, contentType?: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.key(objectKey),
        Body: buffer,
        ...(contentType ? { ContentType: contentType } : {}),
      }),
    );
  }

  async putStream(objectKey: string, stream: Readable, contentType?: string): Promise<void> {
    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Key: this.key(objectKey),
        Body: stream,
        ...(contentType ? { ContentType: contentType } : {}),
      },
    });
    await upload.done();
  }

  async stat(objectKey: string): Promise<{ size: number } | null> {
    try {
      const head = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: this.key(objectKey) }),
      );
      return { size: head.ContentLength ?? 0 };
    } catch (error) {
      if (isNotFoundError(error)) return null;
      throw error;
    }
  }

  async getStream(objectKey: string): Promise<Readable> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: this.key(objectKey) }),
    );
    if (!res.Body) {
      throw new Error('storage object has no body');
    }
    const web = res.Body.transformToWebStream() as unknown as Parameters<typeof Readable.fromWeb>[0];
    return Readable.fromWeb(web);
  }

  async remove(objectKey: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.key(objectKey) }));
  }

  async exists(objectKey: string): Promise<boolean> {
    return (await this.stat(objectKey)) !== null;
  }
}

function isNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown }; Code?: unknown };
  return (
    candidate.name === 'NotFound' ||
    candidate.name === 'NoSuchKey' ||
    candidate.Code === '404' ||
    candidate.$metadata?.httpStatusCode === 404
  );
}

/** Factory used by StorageModule; fails fast on an unusable configuration. */
export function createObjectStorage(config: AppConfig): ObjectStorage {
  if (config.STORAGE_DRIVER === 's3') {
    if (!config.S3_BUCKET) {
      // loadConfig already enforces this; keep the factory honest if reused standalone.
      throw new Error('STORAGE_DRIVER=s3 requires S3_BUCKET');
    }
    return new S3Storage({
      bucket: config.S3_BUCKET,
      region: config.S3_REGION,
      ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT } : {}),
      forcePathStyle: config.S3_FORCE_PATH_STYLE,
      ...(config.S3_ACCESS_KEY_ID ? { accessKeyId: config.S3_ACCESS_KEY_ID } : {}),
      ...(config.S3_SECRET_ACCESS_KEY ? { secretAccessKey: config.S3_SECRET_ACCESS_KEY } : {}),
      prefix: config.S3_PREFIX,
    });
  }
  return new LocalStorage(config.STORAGE_ROOT);
}
