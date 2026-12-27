import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ArtifactMimeType, ArtifactUploadGrant } from '@bug-smasher/shared';
import {
  AppError,
  AppErrorCode,
  type ArtifactStoragePort,
  type UploadGrantParams,
  type UploadTokenPayload,
} from '../domain/ports.js';
import { timingSafeStringEqual } from '../security/cookies-and-csrf.js';

const DEFAULT_TOKEN_TTL_SECONDS = 5 * 60; // 5 minutes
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

export interface LocalFsStorageOptions {
  sandboxDir: string;
  uploadTokenSecret: string;
  tokenTtlSeconds?: number;
}

export class LocalFsArtifactStorage implements ArtifactStoragePort {
  private readonly sandboxDir: string;
  private readonly uploadTokenSecret: string;
  private readonly tokenTtlSeconds: number;

  public constructor(options: LocalFsStorageOptions) {
    if (!options.uploadTokenSecret || options.uploadTokenSecret.length < 16) {
      throw new Error('LocalFsArtifactStorage requires a strong uploadTokenSecret');
    }
    this.sandboxDir = path.resolve(options.sandboxDir);
    this.uploadTokenSecret = options.uploadTokenSecret;
    this.tokenTtlSeconds = options.tokenTtlSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
  }

  public resolveSafePath(gcsPath: string): string {
    if (!gcsPath || gcsPath.includes('\0') || gcsPath.includes('\\') || gcsPath.includes('..')) {
      throw new AppError(400, AppErrorCode.BadRequest, 'Path traversal attempt rejected');
    }

    const rawSegments = gcsPath.split('/');
    if (rawSegments.length === 0 || rawSegments.some((seg) => seg.length === 0)) {
      throw new AppError(400, AppErrorCode.BadRequest, 'Invalid artifact storage path');
    }

    const sanitizedSegments = rawSegments.map((seg) => sanitizeSegment(seg, 'storage'));
    const resolved = path.resolve(this.sandboxDir, ...sanitizedSegments);

    // Strictly verify directory boundary with trailing path separator to prevent partial prefix bypasses
    // (e.g., /sandbox-malicious bypassing /sandbox).
    const boundaryPrefix = this.sandboxDir.endsWith(path.sep)
      ? this.sandboxDir
      : `${this.sandboxDir}${path.sep}`;
    if (!resolved.startsWith(boundaryPrefix)) {
      throw new AppError(400, AppErrorCode.BadRequest, 'Path escapes artifact sandbox directory');
    }

    return resolved;
  }

  public async createUploadGrant(params: UploadGrantParams): Promise<ArtifactUploadGrant> {
    const safeProjectId = sanitizeSegment(params.projectId, 'projectId');
    const safeBugId = sanitizeSegment(params.bugId, 'bugId');
    const safeLeaf = sanitizeLeafFilename(params.filename);
    const randomPrefix = crypto.randomUUID();
    const gcsPath = `projects/${safeProjectId}/bugs/${safeBugId}/${randomPrefix}-${safeLeaf}`;

    // Verify generated path against sandbox boundary before signing
    this.resolveSafePath(gcsPath);

    const expiresAt = new Date(Date.now() + this.tokenTtlSeconds * 1000).toISOString();
    const payload: UploadTokenPayload = {
      bugId: params.bugId,
      projectId: params.projectId,
      artifactId: params.artifactId,
      gcsPath,
      mimeType: params.mimeType,
      sizeBytes: params.sizeBytes,
      sha256: params.sha256,
      expiresAt,
    };

    const token = this.signToken(payload);
    const cleanBase = params.baseUrl.replace(/\/+$/, '');
    return {
      artifactId: params.artifactId,
      uploadUrl: `${cleanBase}/api/v1/ingest/uploads/${token}`,
      gcsPath,
      expiresAt,
    };
  }

  public verifyUploadToken(token: string): UploadTokenPayload | null {
    const dotIndex = token.indexOf('.');
    if (dotIndex <= 0 || dotIndex === token.length - 1) {
      return null;
    }
    const encodedPayload = token.slice(0, dotIndex);
    const providedSig = token.slice(dotIndex + 1);
    const expectedSig = crypto
      .createHmac('sha256', this.uploadTokenSecret)
      .update(encodedPayload)
      .digest('base64url');

    if (!timingSafeStringEqual(providedSig, expectedSig)) {
      return null;
    }

    try {
      const json = Buffer.from(encodedPayload, 'base64url').toString('utf8');
      const parsed = JSON.parse(json) as UploadTokenPayload;
      if (
        !parsed ||
        typeof parsed.gcsPath !== 'string' ||
        typeof parsed.expiresAt !== 'string' ||
        typeof parsed.sizeBytes !== 'number' ||
        typeof parsed.sha256 !== 'string'
      ) {
        return null;
      }
      if (Date.parse(parsed.expiresAt) <= Date.now()) {
        return null;
      }
      this.resolveSafePath(parsed.gcsPath);
      return parsed;
    } catch {
      return null;
    }
  }

  public async writeObject(
    gcsPath: string,
    data: Uint8Array,
    _mimeType: ArtifactMimeType,
  ): Promise<void> {
    const targetPath = this.resolveSafePath(gcsPath);
    const parentDir = path.dirname(targetPath);
    await fs.mkdir(parentDir, { recursive: true, mode: 0o700 });
    // Store uploaded files non-executable (0o600) outside the web root
    await fs.writeFile(targetPath, data, { mode: 0o600 });
  }

  public async readFirstBytes(gcsPath: string, maxBytes: number): Promise<Uint8Array | null> {
    const targetPath = this.resolveSafePath(gcsPath);
    let handle: fs.FileHandle | undefined;
    try {
      handle = await fs.open(targetPath, 'r');
      const buffer = Buffer.alloc(Math.max(1, maxBytes));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return new Uint8Array(buffer.subarray(0, bytesRead));
    } catch (err) {
      if (isNodeErrorWithCode(err, 'ENOENT')) {
        return null;
      }
      throw err;
    } finally {
      if (handle) {
        await handle.close();
      }
    }
  }

  public async readObject(gcsPath: string): Promise<Uint8Array | null> {
    const targetPath = this.resolveSafePath(gcsPath);
    try {
      const data = await fs.readFile(targetPath);
      return new Uint8Array(data);
    } catch (err) {
      if (isNodeErrorWithCode(err, 'ENOENT')) {
        return null;
      }
      throw err;
    }
  }

  public async deleteObject(gcsPath: string): Promise<void> {
    const targetPath = this.resolveSafePath(gcsPath);
    try {
      await fs.unlink(targetPath);
    } catch (err) {
      if (isNodeErrorWithCode(err, 'ENOENT')) {
        return;
      }
      throw err;
    }
  }

  public async checkReadiness(): Promise<void> {
    let candidate = this.sandboxDir;
    while (true) {
      try {
        await fs.access(candidate, fs.constants.R_OK | fs.constants.W_OK);
        return;
      } catch (err) {
        if (!isNodeErrorWithCode(err, 'ENOENT')) {
          throw err;
        }
        const parent = path.dirname(candidate);
        if (parent === candidate) {
          throw err;
        }
        candidate = parent;
      }
    }
  }

  private signToken(payload: UploadTokenPayload): string {
    const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const signature = crypto
      .createHmac('sha256', this.uploadTokenSecret)
      .update(encodedPayload)
      .digest('base64url');
    return `${encodedPayload}.${signature}`;
  }
}

function isNodeErrorWithCode(err: unknown, code: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === code
  );
}
