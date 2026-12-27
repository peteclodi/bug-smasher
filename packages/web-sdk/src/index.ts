declare const __BUG_SMASHER_WIDGET_VERSION__: string | undefined;
declare const __BUG_SMASHER_BUILD_SHA__: string | undefined;

function readEnvBuildSha(): string {
  const maybeProcess = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process;
  return maybeProcess?.env?.['BUG_SMASHER_BUILD_SHA'] || maybeProcess?.env?.['GITHUB_SHA'] || 'dev';
}

export const WIDGET_SDK_VERSION: string =
  typeof __BUG_SMASHER_WIDGET_VERSION__ === 'string' && __BUG_SMASHER_WIDGET_VERSION__.length > 0
    ? __BUG_SMASHER_WIDGET_VERSION__
    : '0.1.0';

export const BUILD_SHA: string =
  typeof __BUG_SMASHER_BUILD_SHA__ === 'string' && __BUG_SMASHER_BUILD_SHA__.length > 0
    ? __BUG_SMASHER_BUILD_SHA__
    : readEnvBuildSha();

export {
  AppCapability,
  AppParadigm,
  ArtifactKind,
  ArtifactMimeType,
  BUG_PRIORITY_META,
  BUG_PRIORITY_ORDER,
  BugPlatform,
  BugPriority,
  BugSeverity,
  BugStatus,
  CanvasContextKind,
  CaptureTargetKind,
  LogLevel,
  PriorityShape,
  WidgetCorner,
  WidgetTheme,
  getBugPriorityMeta,
  priorityToSeverity,
  resolveBugPriority,
  severityToPriority,
} from '@bug-smasher/shared/core';

export type { BugPriorityMeta, CanvasSurfaceInfo, HostAppProfile } from '@bug-smasher/shared/core';

export {
  CanvasContextTracker,
  detectHostAppProfile,
  probeWebGlRenderer,
} from './capability-detector.js';
export type { HostAppDetectionOptions } from './capability-detector.js';

export { RingBuffer } from './ring-buffer.js';

export { LogCapture } from './log-capture.js';
export type { LogAttributeValue, LogAttributes, LogCaptureOptions } from './log-capture.js';

export { NetworkCapture } from './network-capture.js';
export type { NetworkCaptureOptions } from './network-capture.js';

export { WasmCapture, detectWasmSimdSupport, installWasmTelemetry } from './wasm-capture.js';
export type {
  WasmBridge,
  WasmBridgeDiagnostics,
  WasmStateRecord,
  WasmStateValue,
} from './wasm-capture.js';

export {
  ObjectPicker,
  PickerMode,
  buildSafeCssSelector,
  computeUnionBoundingBox,
  describeDomElement,
  extractComputedStyles,
  rectsIntersect,
} from './object-picker.js';
export type {
  CanvasObjectProvider,
  DescribeDomOptions,
  ObjectPickerStartOptions,
} from './object-picker.js';

export { captureScreenshot, createFallbackPngBytes, paintDomIntoCanvas } from './screenshot.js';
export type { ScreenshotCaptureOptions, ScreenshotResult } from './screenshot.js';

export {
  BugSmasherClient,
  MAX_ATTACHED_IMAGES,
  SubmissionStage,
  resolveSafeDashboardUrl,
  sha256Hex,
  validateAttachedImage,
} from './client.js';
export type {
  AllowedAttachmentMimeType,
  AttachedImageInput,
  AttachedImageValidationResult,
  BugSmasherClientConfig,
  ResolvedDashboardLinks,
  SubmitBugInput,
  SubmitBugResult,
} from './client.js';

export {
  HOST_THEME_CSS_VAR_MAP,
  HostThemeValueKind,
  ResolvedWidgetTheme,
  buildHostThemeCss,
  detectHostFontFamily,
  detectHostResolvedTheme,
  sanitizeHostThemeValue,
} from './host-theme.js';
export type {
  WidgetHostColors,
  WidgetHostFonts,
  WidgetHostSpacing,
  WidgetHostTheme,
} from './host-theme.js';

export {
  BUG_SMASHER_WIDGET_TAG,
  BugSmasherWidgetElement,
  DEFAULT_TOAST_DURATION_MS,
  WidgetCaptureMode,
  getCaptureModeSpecs,
  mountBugSmasherWidget,
  registerBugSmasherWidgetElement,
} from './widget.js';
export type { BugSmasherWidgetConfig, CaptureModeSpec, MountedBugSmasherWidget } from './widget.js';
