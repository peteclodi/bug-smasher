import crypto from 'node:crypto';
import path from 'node:path';
import { Storage, type Bucket } from '@google-cloud/storage';
import type { ArtifactMimeType, ArtifactUploadGrant } from '@bug-smasher/shared';
import {
  AppError,
  AppErrorCode,
  type ArtifactStoragePort,
  type UploadGrantParams,
} from '../domain/ports.js';

const SIGNED_URL_TTL_MS = 5 * 60 * 1000; // 5 minutes
const SAFE_SEGMENT_REGEX = /^[a-zA-Z0-9._-]+$/;

function sanitizeSegment(raw: string, label: string): string {
  const base = path.basename(raw);
  if (
    !base ||
    base === '.' ||
    base === '..' ||
    raw.includes('/') ||
    raw.includes('\\') ||
    raw.includes('..') ||
    raw.includes('\0') ||
    !SAFE_SEGMENT_REGEX.test(base)
  ) {
    throw new AppError(400, AppErrorCode.BadRequest, `Invalid ${label} path segment`);
  }
  return base;
}

function sanitizeLeafFilename(rawFilename: string): string {
  const base = path.basename(rawFilename).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || base === '.' || base === '..') {
    return 'artifact.bin';
  }
  return base.slice(0, 128);
}

function validateGcsPath(gcsPath: string): string {
  if (!gcsPath || gcsPath.includes('\0') || gcsPath.includes('\\') || gcsPath.includes('..')) {
    throw new AppError(400, AppErrorCode.BadRequest, 'Invalid GCS artifact path');
  }
  const segments = gcsPath.split('/');
  if (segments.length === 0 || segments.some((seg) => seg.length === 0)) {
    throw new AppError(400, AppErrorCode.BadRequest, 'Invalid GCS artifact path');
  }
  for (const seg of segments) {
    sanitizeSegment(seg, 'gcs');
  }
  return gcsPath;
}

export class GcsArtifactStorage implements ArtifactStoragePort {
  private readonly bucket: Bucket;

  public constructor(options: { bucketName: string; storage?: Storage }) {
    if (!options.bucketName) {
      throw new Error('GcsArtifactStorage requires a bucketName');
    }
    const client = options.storage ?? new Storage();
    this.bucket = client.bucket(options.bucketName);
  }

  public async createUploadGrant(params: UploadGrantParams): Promise<ArtifactUploadGrant> {
    const safeProjectId = sanitizeSegment(params.projectId, 'projectId');
    const safeBugId = sanitizeSegment(params.bugId, 'bugId');
    const safeLeaf = sanitizeLeafFilename(params.filename);
    const gcsPath = `projects/${safeProjectId}/bugs/${safeBugId}/${crypto.randomUUID()}-${safeLeaf}`;
    const expiresMs = Date.now() + SIGNED_URL_TTL_MS;

    const [uploadUrl] = await this.bucket.file(gcsPath).getSignedUrl({
      version: 'v4',
      action: 'write',
      expires: expiresMs,
      contentType: params.mimeType,
      extensionHeaders: {
        'content-length': String(params.sizeBytes),
      },
    });

    return {
      artifactId: params.artifactId,
      uploadUrl,
      gcsPath,
      expiresAt: new Date(expiresMs).toISOString(),
    };
  }

  public async writeObject(
    gcsPath: string,
    data: Uint8Array,
    mimeType: ArtifactMimeType,
  ): Promise<void> {
    const validatedPath = validateGcsPath(gcsPath);
    await this.bucket.file(validatedPath).save(Buffer.from(data), {
      contentType: mimeType,
      resumable: false,
    });
  }

  public async readFirstBytes(gcsPath: string, maxBytes: number): Promise<Uint8Array | null> {
    const validatedPath = validateGcsPath(gcsPath);
    const file = this.bucket.file(validatedPath);
    const [exists] = await file.exists();
    if (!exists) {
      return null;
    }
    const [buffer] = await file.download({
      start: 0,
      end: Math.max(0, maxBytes - 1),
    });
    return new Uint8Array(buffer);
  }

  public async readObject(gcsPath: string): Promise<Uint8Array | null> {
    const validatedPath = validateGcsPath(gcsPath);
    const file = this.bucket.file(validatedPath);
    const [exists] = await file.exists();
    if (!exists) {
      return null;
    }
    const [buffer] = await file.download();
    return new Uint8Array(buffer);
  }

  public async deleteObject(gcsPath: string): Promise<void> {
    const validatedPath = validateGcsPath(gcsPath);
    await this.bucket.file(validatedPath).delete({ ignoreNotFound: true });
  }

  public async checkReadiness(): Promise<void> {
    await this.bucket.getFiles({ maxResults: 1, autoPaginate: false });
  }
}
