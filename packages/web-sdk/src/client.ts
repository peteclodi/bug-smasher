import {
  AppCapability,
  AppParadigm,
  ArtifactKind,
  ArtifactMimeType,
  BugPlatform,
  BugPriority,
  BugSeverity,
  BugStatus,
  LogLevel,
  MAX_ARTIFACT_BYTES,
  MAX_BUG_TOTAL_BYTES,
  priorityToSeverity,
  redactPii,
  redactUrl,
  ReportSource,
  ReportType,
  resolveBugPriority,
  validateMagicBytes,
} from '@bug-smasher/shared/core';
import type {
  AppLogEntry,
  ArtifactManifestItem,
  ArtifactUploadGrant,
  CaptureTarget,
  EnvironmentInfo,
  FinalizeBugRequest,
  HostAppProfile,
  IngestBugRequest,
  IngestBugResponse,
  NetworkLogEntry,
  WasmDiagnosticsSummary,
} from '@bug-smasher/shared/core';
import { CanvasContextTracker, detectHostAppProfile } from './capability-detector.js';
import { LogCapture } from './log-capture.js';
import type { LogAttributes } from './log-capture.js';
import { NetworkCapture } from './network-capture.js';
import { ObjectPicker } from './object-picker.js';
import type { CanvasObjectProvider } from './object-picker.js';
import { captureScreenshot } from './screenshot.js';
import type { ScreenshotCaptureOptions, ScreenshotResult } from './screenshot.js';
import { WasmCapture } from './wasm-capture.js';
import type { WasmBridge } from './wasm-capture.js';

export enum SubmissionStage {
  Preparing = 'preparing',
  Hashing = 'hashing',
  Creating = 'creating',
  Uploading = 'uploading',
  Finalizing = 'finalizing',
  Completed = 'completed',
  Failed = 'failed',
}

export type AllowedAttachmentMimeType =
  ArtifactMimeType.Png | ArtifactMimeType.Jpeg | ArtifactMimeType.Webp;

export const MAX_ATTACHED_IMAGES = 5;

export interface AttachedImageInput {
  filename: string;
  mimeType: AllowedAttachmentMimeType;
  bytes: Uint8Array;
}

export interface AttachedImageValidationResult {
  ok: boolean;
  image?: AttachedImageInput;
  error?: string;
}

export interface ResolvedDashboardLinks {
  detailUrl: string;
  queueUrl: string;
}

const ALLOWED_IMAGE_MIME_TYPES: readonly AllowedAttachmentMimeType[] = [
  ArtifactMimeType.Png,
  ArtifactMimeType.Jpeg,
  ArtifactMimeType.Webp,
];

function inferImageMimeFromMagic(bytes: Uint8Array): AllowedAttachmentMimeType | null {
  for (const mime of ALLOWED_IMAGE_MIME_TYPES) {
    if (validateMagicBytes(bytes, mime)) {
      return mime;
    }
  }
  return null;
}

function extensionForImageMime(mime: AllowedAttachmentMimeType): string {
  switch (mime) {
    case ArtifactMimeType.Png:
      return '.png';
    case ArtifactMimeType.Jpeg:
      return '.jpg';
    case ArtifactMimeType.Webp:
      return '.webp';
  }
}

function sanitizeImageFilename(
  rawName: string | undefined,
  mime: AllowedAttachmentMimeType,
  index: number,
): string {
  const ext = extensionForImageMime(mime);
  const cleaned = (rawName ?? '')
    .split(/[/\\]/)
    .pop()
    ?.replace(/\.\./g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!cleaned) {
    return `attachment-${index}${ext}`;
  }
  const hasMatchingExt =
    (mime === ArtifactMimeType.Png && /\.png$/i.test(cleaned)) ||
    (mime === ArtifactMimeType.Jpeg && /\.(jpe?g)$/i.test(cleaned)) ||
    (mime === ArtifactMimeType.Webp && /\.webp$/i.test(cleaned));
  const stem = hasMatchingExt ? cleaned : `${cleaned.replace(/\.[^.]+$/, '')}${ext}`;
  return stem.slice(0, 120) || `attachment-${index}${ext}`;
}

export function validateAttachedImage(
  bytes: Uint8Array,
  rawMimeType?: string,
  rawFilename?: string,
  index = 1,
): AttachedImageValidationResult {
  if (bytes.byteLength === 0) {
    return { ok: false, error: 'Image file is empty.' };
  }
  if (bytes.byteLength > MAX_ARTIFACT_BYTES) {
    return {
      ok: false,
      error: `Image exceeds maximum size (${Math.round(MAX_ARTIFACT_BYTES / (1024 * 1024))} MB).`,
    };
  }

  const normalizedMime = (rawMimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  let resolvedMime: AllowedAttachmentMimeType;

  if (normalizedMime) {
    if (
      normalizedMime !== ArtifactMimeType.Png &&
      normalizedMime !== ArtifactMimeType.Jpeg &&
      normalizedMime !== ArtifactMimeType.Webp
    ) {
      return {
        ok: false,
        error: 'Only PNG, JPEG, and WebP images are allowed.',
      };
    }
    if (!validateMagicBytes(bytes, normalizedMime)) {
      return {
        ok: false,
        error: `Image content does not match declared type (${normalizedMime}).`,
      };
    }
    resolvedMime = normalizedMime;
  } else {
    const inferred = inferImageMimeFromMagic(bytes);
    if (!inferred) {
      return {
        ok: false,
        error: 'Only valid PNG, JPEG, and WebP images are allowed.',
      };
    }
    resolvedMime = inferred;
  }

  return {
    ok: true,
    image: {
      filename: sanitizeImageFilename(rawFilename, resolvedMime, index),
      mimeType: resolvedMime,
      bytes: new Uint8Array(bytes),
    },
  };
}

function parseSafeHttpOrigin(rawUrl: string | undefined): string | null {
  if (!rawUrl) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function resolveSafeDashboardUrl(
  candidate: string | undefined,
  fallbackEndpoint: string,
  bugId: string,
): ResolvedDashboardLinks | null {
  const safeBugId = encodeURIComponent(bugId.trim());
  if (!safeBugId) {
    return null;
  }

  if (candidate) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const hasDetailPath = /\/bugs\/[^/]+/.test(parsed.pathname);
        if (hasDetailPath) {
          return {
            detailUrl: parsed.toString(),
            queueUrl: `${parsed.origin}/bugs`,
          };
        }
        const trimmedBase = parsed.toString().replace(/\/+$/, '');
        return {
          detailUrl: `${trimmedBase}/bugs/${safeBugId}`,
          queueUrl: `${parsed.origin}/bugs`,
        };
      }
    } catch {
      // Fall through to fallback origin
    }
  }

  const origin =
    parseSafeHttpOrigin(fallbackEndpoint) ??
    (typeof window !== 'undefined' ? parseSafeHttpOrigin(window.location?.origin) : null);
  if (!origin) {
    return null;
  }
  return {
    detailUrl: `${origin}/bugs/${safeBugId}`,
    queueUrl: `${origin}/bugs`,
  };
}

export interface BugSmasherClientConfig {
  endpoint: string;
  dashboardUrl?: string;
  ingestKey: string;
  projectId?: string;
  appVersion?: string;
  platform?: BugPlatform;
  appParadigm?: AppParadigm;
  capabilities?: AppCapability[];
  environmentOverrides?: Partial<EnvironmentInfo>;
  captureConsole?: boolean;
  captureNetwork?: boolean;
  captureWasm?: boolean;
  captureComputedCss?: boolean;
  maxLogEntries?: number;
  maxNetworkEntries?: number;
  fetchImpl?: typeof fetch;
  screenshotProvider?: ScreenshotCaptureOptions['customCapture'];
}

export interface SubmitBugInput {
  title: string;
  description: string;
  reportType?: ReportType;
  reportSource?: ReportSource;
  severity?: BugSeverity;
  priority?: BugPriority;
  captureTarget?: CaptureTarget;
  includeScreenshot?: boolean;
  includeAppLogs?: boolean;
  includeNetworkLogs?: boolean;
  includeWasmDiagnostics?: boolean;
  screenshot?: ScreenshotResult;
  attachments?: AttachedImageInput[];
  tags?: string[];
  reporterEmail?: string;
  onProgress?: (stage: SubmissionStage, detail?: string) => void;
}

export interface SubmitBugResult {
  bugId: string;
  status: BugStatus;
  uploadedArtifactIds: string[];
  createdAt: string;
  dashboardUrl?: string;
}

interface PendingArtifact {
  manifest: ArtifactManifestItem;
  bytes: Uint8Array;
}

function normalizeEndpoint(endpoint: string): string {
  return endpoint
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api\/v1\/ingest\/bugs$/i, '');
}

function extractSafeOrigin(rawUrl: string): string {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return 'upload target';
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is required for artifact SHA-256 hashing');
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', toArrayBuffer(bytes));
  return bytesToHex(new Uint8Array(digest));
}

const VALID_BUG_STATUSES: ReadonlySet<string> = new Set<string>(Object.values(BugStatus));

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertBoundedNonEmptyString(
  record: Record<string, unknown>,
  field: string,
  maxLength: number,
  context: string,
): string {
  const value = record[field];
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw new Error(`Invalid ${context}: ${field} must be a non-empty string (<= ${maxLength})`);
  }
  return value;
}

function assertValidUrlString(
  record: Record<string, unknown>,
  field: string,
  maxLength: number,
  context: string,
): string {
  const value = assertBoundedNonEmptyString(record, field, maxLength, context);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Invalid ${context}: ${field} must be a valid URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid ${context}: ${field} must use http or https`);
  }
  return value;
}

function parseUploadGrant(raw: unknown, index: number): ArtifactUploadGrant {
  const context = `ingest response uploadGrants[${index}]`;
  if (!isPlainRecord(raw)) {
    throw new Error(`Invalid ${context}: expected object`);
  }
  return {
    artifactId: assertBoundedNonEmptyString(raw, 'artifactId', 128, context),
    uploadUrl: assertValidUrlString(raw, 'uploadUrl', 4096, context),
    gcsPath: assertBoundedNonEmptyString(raw, 'gcsPath', 512, context),
    expiresAt: assertBoundedNonEmptyString(raw, 'expiresAt', 64, context),
  };
}

export function parseIngestBugResponse(raw: unknown): IngestBugResponse {
  const context = 'ingest response';
  if (!isPlainRecord(raw)) {
    throw new Error(`Invalid ${context}: expected object`);
  }
  const bugId = assertBoundedNonEmptyString(raw, 'bugId', 128, context);
  const rawStatus = raw['status'];
  if (typeof rawStatus !== 'string' || !VALID_BUG_STATUSES.has(rawStatus)) {
    throw new Error(`Invalid ${context}: status is not a recognized BugStatus`);
  }
  const rawGrants = raw['uploadGrants'];
  if (!Array.isArray(rawGrants)) {
    throw new Error(`Invalid ${context}: uploadGrants must be an array`);
  }
  const uploadGrants = rawGrants.map((grant, index) => parseUploadGrant(grant, index));
  const createdAt = assertBoundedNonEmptyString(raw, 'createdAt', 64, context);
  const dashboardUrl =
    raw['dashboardUrl'] === undefined
      ? undefined
      : assertValidUrlString(raw, 'dashboardUrl', 2048, context);

  return {
    bugId,
    status: rawStatus as BugStatus,
    uploadGrants,
    createdAt,
    ...(dashboardUrl !== undefined ? { dashboardUrl } : {}),
  };
}

function encodeJsonBytes(payload: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(payload));
}

function generateArtifactId(prefix: string): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return `${prefix}-${globalThis.crypto.randomUUID()}`.slice(0, 128);
  }
  const rand = Math.random().toString(36).slice(2, 12);
  return `${prefix}-${Date.now().toString(36)}-${rand}`.slice(0, 128);
}

export class BugSmasherClient {
  private readonly endpoint: string;
  private readonly dashboardUrl?: string;
  private readonly ingestKey: string;
  private readonly projectId?: string;
  private readonly appVersion?: string;
  private readonly platformOverride?: BugPlatform;
  private readonly appParadigmOverride?: AppParadigm;
  private readonly capabilitiesOverride?: readonly AppCapability[];
  private readonly captureConsoleEnabled: boolean;
  private readonly captureNetworkEnabled: boolean;
  private readonly captureWasmEnabled: boolean;
  private readonly captureComputedCssEnabled: boolean;
  private readonly environmentOverrides?: Partial<EnvironmentInfo>;
  private readonly screenshotProvider?: ScreenshotCaptureOptions['customCapture'];
  private readonly transportFetch: typeof fetch;

  private readonly logCapture: LogCapture;
  private readonly networkCapture: NetworkCapture;
  private readonly wasmCapture: WasmCapture;
  private readonly canvasTracker: CanvasContextTracker;
  private readonly objectPicker: ObjectPicker;
  private destroyed = false;

  public constructor(config: BugSmasherClientConfig) {
    this.endpoint = normalizeEndpoint(config.endpoint);
    if (this.endpoint.length === 0) {
      throw new Error('BugSmasherClient endpoint must not be empty');
    }
    this.dashboardUrl = config.dashboardUrl?.trim().replace(/\/+$/, '') || undefined;
    this.ingestKey = config.ingestKey.trim();
    if (this.ingestKey.length === 0) {
      throw new Error('BugSmasherClient ingestKey must not be empty');
    }

    this.projectId = config.projectId;
    this.appVersion = config.appVersion;
    this.platformOverride = config.platform;
    this.appParadigmOverride = config.appParadigm;
    this.capabilitiesOverride = config.capabilities;
    this.captureConsoleEnabled = config.captureConsole ?? true;
    this.captureNetworkEnabled = config.captureNetwork ?? true;
    this.captureWasmEnabled = config.captureWasm ?? true;
    this.captureComputedCssEnabled = config.captureComputedCss ?? true;
    this.environmentOverrides = config.environmentOverrides;
    this.screenshotProvider = config.screenshotProvider;

    // Preserve unpatched fetch before installing network telemetry.
    if (config.fetchImpl) {
      this.transportFetch = config.fetchImpl;
    } else if (typeof globalThis.fetch === 'function') {
      this.transportFetch = globalThis.fetch.bind(globalThis);
    } else {
      this.transportFetch = (): Promise<Response> =>
        Promise.reject(new Error('Fetch API is not available in this environment'));
    }

    this.logCapture = new LogCapture({
      maxEntries: config.maxLogEntries ?? 500,
      captureConsole: this.captureConsoleEnabled,
      captureGlobalErrors: this.captureConsoleEnabled,
    });
    this.networkCapture = new NetworkCapture({
      maxEntries: config.maxNetworkEntries ?? 200,
      ignoreUrlPrefixes: [
        `${this.endpoint}/api/v1/ingest`,
        '/api/v1/ingest',
        `${this.endpoint}/api/v1/self-widget-config`,
        '/api/v1/self-widget-config',
      ],
    });
    this.wasmCapture = new WasmCapture();
    this.canvasTracker = new CanvasContextTracker();
    this.objectPicker = new ObjectPicker();
    this.objectPicker.setCanvasContextLookup((canvas) => {
      const hasProvider = this.objectPicker.getProviders().some((p) => p.canvas === canvas);
      return this.canvasTracker.describeCanvas(canvas, hasProvider);
    });

    if (this.captureConsoleEnabled) {
      this.logCapture.install();
    }
    if (this.captureNetworkEnabled) {
      this.networkCapture.install();
    }
    if (this.captureWasmEnabled) {
      this.wasmCapture.install();
    }
    this.canvasTracker.install();
  }

  public registerObjectProvider(provider: CanvasObjectProvider): () => void {
    return this.objectPicker.registerObjectProvider(provider);
  }

  public registerWasmBridge(bridge: WasmBridge): () => void {
    return this.wasmCapture.registerWasmBridge(bridge);
  }

  public getObjectPicker(): ObjectPicker {
    return this.objectPicker;
  }

  public log(
    level: LogLevel,
    source: string,
    message: string,
    attributes?: LogAttributes,
    stack?: string,
  ): void {
    this.logCapture.log(level, source, message, attributes, stack);
  }

  public getAppLogs(): AppLogEntry[] {
    return this.logCapture.getEntries();
  }

  public getNetworkLogs(): NetworkLogEntry[] {
    return this.networkCapture.getEntries();
  }

  public getWasmDiagnostics(): WasmDiagnosticsSummary {
    return this.wasmCapture.captureWasmDiagnostics();
  }

  public getHostAppProfile(documentRef?: Document): HostAppProfile {
    return detectHostAppProfile({
      documentRef,
      platformOverride: this.platformOverride,
      appParadigmOverride: this.appParadigmOverride,
      capabilitiesOverride: this.capabilitiesOverride,
      captureConsole: this.captureConsoleEnabled,
      captureNetwork: this.captureNetworkEnabled,
      captureWasm: this.captureWasmEnabled,
      captureComputedCss: this.captureComputedCssEnabled,
      hasActiveWasm: this.wasmCapture.hasActiveWasm(),
      canvasProviders: this.objectPicker.getProviders(),
      canvasTracker: this.canvasTracker,
    });
  }

  public getCanvasContextTracker(): CanvasContextTracker {
    return this.canvasTracker;
  }

  public collectEnvironment(): EnvironmentInfo {
    const hostProfile = this.getHostAppProfile();
    const detectedPlatform = this.platformOverride ?? hostProfile.platform;

    const env: EnvironmentInfo = {
      platform: detectedPlatform,
      hostProfile,
    };

    if (this.appVersion) {
      env.appVersion = this.appVersion.slice(0, 128);
    }
    if (typeof navigator !== 'undefined') {
      if (navigator.userAgent) {
        env.userAgent = navigator.userAgent.slice(0, 512);
      }
      if (navigator.language) {
        env.locale = navigator.language.slice(0, 64);
      }
      if (typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency > 0) {
        env.cpuCores = Math.min(1024, Math.trunc(navigator.hardwareConcurrency));
      }
    }
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz) {
        env.timezone = tz.slice(0, 64);
      }
    } catch {
      // Ignore environments without Intl timezone support
    }
    if (typeof window !== 'undefined') {
      if (window.location?.href) {
        env.url = redactUrl(window.location.href).slice(0, 2048);
      }
      if (typeof window.innerWidth === 'number' && window.innerWidth >= 0) {
        env.viewportWidth = Math.trunc(window.innerWidth);
      }
      if (typeof window.innerHeight === 'number' && window.innerHeight >= 0) {
        env.viewportHeight = Math.trunc(window.innerHeight);
      }
      if (
        typeof window.devicePixelRatio === 'number' &&
        window.devicePixelRatio > 0 &&
        window.devicePixelRatio <= 16
      ) {
        env.devicePixelRatio = window.devicePixelRatio;
      }
    }

    return {
      ...env,
      ...this.environmentOverrides,
      platform: this.environmentOverrides?.platform ?? env.platform,
    };
  }

  public captureScreenshot(options: ScreenshotCaptureOptions = {}): Promise<ScreenshotResult> {
    return captureScreenshot({
      customCapture: this.screenshotProvider,
      ...options,
    });
  }

  public async captureAndSubmit(input: SubmitBugInput): Promise<SubmitBugResult> {
    if (this.destroyed) {
      throw new Error('BugSmasherClient has been destroyed');
    }

    const title = redactPii(input.title.trim()).slice(0, 256);
    if (title.length === 0) {
      throw new Error('Bug report title is required');
    }
    const description = redactPii(input.description.trim()).slice(0, 32768);

    const reportType = input.reportType ?? ReportType.Bug;
    const reportSource = input.reportSource ?? ReportSource.Widget;
    const isFeature = reportType === ReportType.Feature;

    const includeScreenshot = input.includeScreenshot ?? true;
    const includeAppLogs = isFeature ? false : (input.includeAppLogs ?? this.captureConsoleEnabled);
    const includeNetworkLogs = isFeature
      ? false
      : (input.includeNetworkLogs ?? this.captureNetworkEnabled);
    const includeWasmDiagnostics = isFeature
      ? false
      : (input.includeWasmDiagnostics ?? this.captureWasmEnabled);
    const priority: BugPriority = resolveBugPriority(input.priority, input.severity);
    const severity: BugSeverity = input.severity ?? priorityToSeverity(priority);

    const notify = (stage: SubmissionStage, detail?: string): void => {
      input.onProgress?.(stage, detail);
    };

    try {
      notify(SubmissionStage.Preparing, 'Collecting diagnostics and artifacts');

      const wasmDiagnostics = includeWasmDiagnostics
        ? this.wasmCapture.captureWasmDiagnostics()
        : undefined;
      const bridgeLogs = includeWasmDiagnostics ? this.wasmCapture.consumeBridgeLogs() : [];
      const appLogs = includeAppLogs ? [...this.logCapture.getEntries(), ...bridgeLogs] : undefined;
      const networkLogs = includeNetworkLogs ? this.networkCapture.getEntries() : undefined;
      const environment = this.collectEnvironment();
      const platform =
        this.platformOverride ??
        this.environmentOverrides?.platform ??
        (wasmDiagnostics && wasmDiagnostics.modules.length > 0
          ? BugPlatform.Wasm
          : BugPlatform.Web);

      const pendingArtifacts: PendingArtifact[] = [];
      let totalArtifactBytes = 0;

      notify(SubmissionStage.Hashing, 'Computing SHA-256 artifact checksums');

      const tryAddArtifact = async (
        kind: ArtifactKind,
        filename: string,
        mimeType: ArtifactMimeType,
        bytes: Uint8Array,
      ): Promise<void> => {
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_ARTIFACT_BYTES) {
          return;
        }
        if (totalArtifactBytes + bytes.byteLength > MAX_BUG_TOTAL_BYTES) {
          return;
        }
        const sha256 = await sha256Hex(bytes);
        totalArtifactBytes += bytes.byteLength;
        pendingArtifacts.push({
          manifest: {
            artifactId: generateArtifactId(kind),
            kind,
            filename,
            mimeType,
            sizeBytes: bytes.byteLength,
            sha256,
          },
          bytes,
        });
      };

      if (includeScreenshot) {
        const screenshot =
          input.screenshot ??
          (await this.captureScreenshot({ crop: input.captureTarget?.boundingBox }));
        await tryAddArtifact(
          ArtifactKind.Screenshot,
          'screenshot.png',
          ArtifactMimeType.Png,
          screenshot.bytes,
        );
      }

      if (input.attachments && input.attachments.length > 0) {
        let attachmentIndex = 1;
        for (const attachment of input.attachments.slice(0, MAX_ATTACHED_IMAGES)) {
          const checked = validateAttachedImage(
            attachment.bytes,
            attachment.mimeType,
            attachment.filename,
            attachmentIndex,
          );
          if (!checked.ok || !checked.image) {
            continue;
          }
          await tryAddArtifact(
            ArtifactKind.Custom,
            checked.image.filename,
            checked.image.mimeType,
            checked.image.bytes,
          );
          attachmentIndex += 1;
        }
      }

      if (appLogs && appLogs.length > 0) {
        await tryAddArtifact(
          ArtifactKind.AppLogs,
          'app-logs.json',
          ArtifactMimeType.Json,
          encodeJsonBytes(appLogs),
        );
      }

      if (networkLogs && networkLogs.length > 0) {
        await tryAddArtifact(
          ArtifactKind.NetworkLogs,
          'network-logs.json',
          ArtifactMimeType.Json,
          encodeJsonBytes(networkLogs),
        );
      }

      if (
        wasmDiagnostics &&
        (wasmDiagnostics.modules.length > 0 ||
          wasmDiagnostics.panicCount > 0 ||
          (wasmDiagnostics.customState && Object.keys(wasmDiagnostics.customState).length > 0))
      ) {
        await tryAddArtifact(
          ArtifactKind.WasmDiagnostics,
          'wasm-diagnostics.json',
          ArtifactMimeType.Json,
          encodeJsonBytes(wasmDiagnostics),
        );
      }

      const payload: IngestBugRequest = {
        projectId: this.projectId,
        reportType,
        reportSource,
        title,
        description,
        severity,
        priority,
        platform,
        environment,
        captureTarget: input.captureTarget,
        wasmDiagnostics,
        appLogs,
        networkLogs,
        artifacts: pendingArtifacts.map((item) => item.manifest),
        tags: input.tags,
        reporterEmail: input.reporterEmail,
      };

      notify(SubmissionStage.Creating, 'Creating bug report record');
      const createResponse = await this.transportFetch(`${this.endpoint}/api/v1/ingest/bugs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bug-Smasher-Key': this.ingestKey,
        },
        body: JSON.stringify(payload),
      });

      if (!createResponse.ok) {
        throw new Error(`Bug Smasher ingest failed with HTTP ${createResponse.status}`);
      }

      const parsedCreate = parseIngestBugResponse(await createResponse.json());
      const artifactById = new Map<string, PendingArtifact>();
      for (const item of pendingArtifacts) {
        artifactById.set(item.manifest.artifactId, item);
      }

      const uploadedArtifactIds: string[] = [];
      if (parsedCreate.uploadGrants.length > 0) {
        notify(
          SubmissionStage.Uploading,
          `Uploading ${parsedCreate.uploadGrants.length} artifact(s)`,
        );
      }

      for (const grant of parsedCreate.uploadGrants) {
        const artifact = artifactById.get(grant.artifactId);
        if (!artifact) {
          continue;
        }
        const uploadOrigin = extractSafeOrigin(grant.uploadUrl);
        let uploadResponse: Response;
        try {
          uploadResponse = await this.transportFetch(grant.uploadUrl, {
            method: 'PUT',
            headers: {
              'Content-Type': artifact.manifest.mimeType,
            },
            body: toArrayBuffer(artifact.bytes),
          });
        } catch (err: unknown) {
          const detail = err instanceof Error ? err.message : String(err);
          throw new Error(
            `Report ${parsedCreate.bugId} was created, but uploading ${artifact.manifest.filename} to ${uploadOrigin} was blocked by the browser (check host CSP connect-src and storage CORS): ${detail}`,
            { cause: err },
          );
        }
        if (!uploadResponse.ok) {
          throw new Error(
            `Report ${parsedCreate.bugId} was created, but artifact upload failed for ${artifact.manifest.filename} to ${uploadOrigin} (HTTP ${uploadResponse.status})`,
          );
        }
        uploadedArtifactIds.push(grant.artifactId);
      }

      notify(SubmissionStage.Finalizing, 'Finalizing bug report');
      const finalizePayload: FinalizeBugRequest = {
        bugId: parsedCreate.bugId,
        uploadedArtifactIds,
      };
      const finalizeResponse = await this.transportFetch(
        `${this.endpoint}/api/v1/ingest/bugs/${encodeURIComponent(parsedCreate.bugId)}/finalize`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Bug-Smasher-Key': this.ingestKey,
          },
          body: JSON.stringify(finalizePayload),
        },
      );

      if (!finalizeResponse.ok) {
        throw new Error(`Bug Smasher finalize failed with HTTP ${finalizeResponse.status}`);
      }

      const resolvedLinks = resolveSafeDashboardUrl(
        this.dashboardUrl ?? parsedCreate.dashboardUrl,
        this.endpoint,
        parsedCreate.bugId,
      );

      notify(SubmissionStage.Completed, `Submitted bug ${parsedCreate.bugId}`);
      return {
        bugId: parsedCreate.bugId,
        status: parsedCreate.status,
        uploadedArtifactIds,
        createdAt: parsedCreate.createdAt,
        ...(resolvedLinks ? { dashboardUrl: resolvedLinks.detailUrl } : {}),
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Bug submission failed';
      notify(SubmissionStage.Failed, message);
      throw error;
    }
  }

  public destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.objectPicker.cancel();
    this.canvasTracker.dispose();
    this.logCapture.dispose();
    this.networkCapture.dispose();
    this.wasmCapture.dispose();
  }
}
