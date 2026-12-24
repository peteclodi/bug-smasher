import { BugSeverity, CaptureTargetKind, WidgetCorner, WidgetTheme } from '@bug-smasher/shared';
import type { CaptureTarget } from '@bug-smasher/shared';
import { BugSmasherClient, SubmissionStage } from './client.js';
import type { BugSmasherClientConfig, SubmitBugResult } from './client.js';
import { PickerMode } from './object-picker.js';
import type { ScreenshotResult } from './screenshot.js';

export const BUG_SMASHER_WIDGET_TAG = 'bug-smasher-widget';

export enum WidgetCaptureMode {
  FullViewport = 'full_viewport',
  PickObject = 'pick_object',
  GroupMarquee = 'group_marquee',
}

export interface BugSmasherWidgetConfig extends BugSmasherClientConfig {
  corner?: WidgetCorner;
  theme?: WidgetTheme;
  label?: string;
  hotkey?: string;
  mountTarget?: HTMLElement;
  client?: BugSmasherClient;
  onSubmitted?: (result: SubmitBugResult) => void;
}

export interface MountedBugSmasherWidget {
  client: BugSmasherClient;
  element: BugSmasherWidgetElement;
  destroy: () => void;
}

interface ParsedHotkey {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  key: string;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function parseHotkey(raw: string): ParsedHotkey {
  const parts = raw
    .split('+')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
  const key = parts[parts.length - 1] ?? 'b';
  return {
    ctrl: parts.includes('ctrl') || parts.includes('control'),
    shift: parts.includes('shift'),
    alt: parts.includes('alt'),
    meta: parts.includes('meta') || parts.includes('cmd') || parts.includes('command'),
    key,
  };
}

function matchesHotkey(event: KeyboardEvent, hotkey: ParsedHotkey): boolean {
  return (
    event.ctrlKey === hotkey.ctrl &&
    event.shiftKey === hotkey.shift &&
    event.altKey === hotkey.alt &&
    event.metaKey === hotkey.meta &&
    event.key.toLowerCase() === hotkey.key
  );
}

function createBugSvgIcon(doc: Document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');

  const body = doc.createElementNS(SVG_NS, 'rect');
  body.setAttribute('x', '7');
  body.setAttribute('y', '7');
  body.setAttribute('width', '10');
  body.setAttribute('height', '12');
  body.setAttribute('rx', '5');
  svg.appendChild(body);

  const lines: readonly [string, string, string, string][] = [
    ['9', '4', '10', '7'],
    ['15', '4', '14', '7'],
    ['4', '11', '7', '11'],
    ['17', '11', '20', '11'],
    ['4', '15', '7', '15'],
    ['17', '15', '20', '15'],
  ];
  for (const [x1, y1, x2, y2] of lines) {
    const line = doc.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', x1);
    line.setAttribute('y1', y1);
    line.setAttribute('x2', x2);
    line.setAttribute('y2', y2);
    svg.appendChild(line);
  }
  return svg;
}

const WIDGET_STYLES = `
:host {
  all: initial;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --bs-bg: #ffffff;
  --bs-surface: #f8fafc;
  --bs-border: #cbd5e1;
  --bs-text: #0f172a;
  --bs-muted: #475569;
  --bs-accent: #2563eb;
  --bs-accent-text: #ffffff;
  --bs-danger: #dc2626;
  --bs-success: #15803d;
}

:host([data-theme="dark"]) {
  --bs-bg: #0f172a;
  --bs-surface: #1e293b;
  --bs-border: #334155;
  --bs-text: #f8fafc;
  --bs-muted: #94a3b8;
  --bs-accent: #3b82f6;
  --bs-accent-text: #ffffff;
  --bs-danger: #f87171;
  --bs-success: #4ade80;
}

@media (prefers-color-scheme: dark) {
  :host([data-theme="auto"]) {
    --bs-bg: #0f172a;
    --bs-surface: #1e293b;
    --bs-border: #334155;
    --bs-text: #f8fafc;
    --bs-muted: #94a3b8;
    --bs-accent: #3b82f6;
    --bs-accent-text: #ffffff;
    --bs-danger: #f87171;
    --bs-success: #4ade80;
  }
}

.bs-trigger {
  position: fixed;
  z-index: 2147483645;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border: 1px solid var(--bs-border);
  border-radius: 999px;
  background: var(--bs-accent);
  color: var(--bs-accent-text);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.24);
}

.bs-trigger[data-corner="bottom_right"] { right: 20px; bottom: 20px; }
.bs-trigger[data-corner="bottom_left"] { left: 20px; bottom: 20px; }
.bs-trigger[data-corner="top_right"] { right: 20px; top: 20px; }
.bs-trigger[data-corner="top_left"] { left: 20px; top: 20px; }

.bs-trigger:focus-visible,
.bs-btn:focus-visible,
.bs-mode-btn:focus-visible,
.bs-close-btn:focus-visible,
.bs-input:focus-visible,
.bs-textarea:focus-visible,
.bs-select:focus-visible {
  outline: 2px solid var(--bs-accent);
  outline-offset: 2px;
}

dialog.bs-dialog {
  width: min(560px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  padding: 0;
  border: 1px solid var(--bs-border);
  border-radius: 14px;
  background: var(--bs-bg);
  color: var(--bs-text);
  box-shadow: 0 24px 64px rgba(15, 23, 42, 0.35);
}

dialog.bs-dialog[open] {
  display: flex;
  flex-direction: column;
}

dialog.bs-dialog:modal {
  overscroll-behavior: contain;
}

dialog.bs-dialog::backdrop {
  background: rgba(15, 23, 42, 0.55);
  backdrop-filter: blur(2px);
  overflow: hidden;
  overscroll-behavior: contain;
}

.bs-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid var(--bs-border);
}

.bs-title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
}

.bs-close-btn {
  border: 1px solid var(--bs-border);
  border-radius: 8px;
  background: var(--bs-surface);
  color: var(--bs-text);
  padding: 6px 10px;
  font-size: 13px;
  cursor: pointer;
}

.bs-body {
  padding: 16px 20px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.bs-modes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.bs-mode-btn {
  padding: 8px 10px;
  border: 1px solid var(--bs-border);
  border-radius: 8px;
  background: var(--bs-surface);
  color: var(--bs-text);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.bs-mode-btn[aria-pressed="true"] {
  background: var(--bs-accent);
  color: var(--bs-accent-text);
  border-color: var(--bs-accent);
}

.bs-preview {
  position: relative;
  min-height: 110px;
  max-height: 180px;
  border: 1px solid var(--bs-border);
  border-radius: 10px;
  background: var(--bs-surface);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.bs-preview-img {
  width: 100%;
  max-height: 180px;
  object-fit: contain;
  display: block;
}

.bs-overlay-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.bs-overlay-marker {
  position: absolute;
  border: 2px solid #f59e0b;
  background: rgba(245, 158, 11, 0.16);
  box-sizing: border-box;
}

.bs-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.bs-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--bs-border);
  background: var(--bs-surface);
  color: var(--bs-text);
  font-size: 12px;
}

.bs-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bs-label {
  font-size: 13px;
  font-weight: 600;
}

.bs-input,
.bs-textarea,
.bs-select {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid var(--bs-border);
  border-radius: 8px;
  background: var(--bs-surface);
  color: var(--bs-text);
  font: inherit;
  font-size: 14px;
}

.bs-textarea {
  min-height: 76px;
  resize: vertical;
}

.bs-toggles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.bs-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--bs-text);
}

.bs-status {
  min-height: 20px;
  font-size: 13px;
  font-weight: 500;
}

.bs-status[data-kind="error"] {
  color: var(--bs-danger);
}

.bs-status[data-kind="success"] {
  color: var(--bs-success);
}

.bs-status[data-kind="progress"] {
  color: var(--bs-muted);
}

.bs-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding-top: 4px;
}

.bs-btn {
  padding: 9px 16px;
  border-radius: 8px;
  border: 1px solid var(--bs-border);
  background: var(--bs-surface);
  color: var(--bs-text);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.bs-btn-primary {
  background: var(--bs-accent);
  border-color: var(--bs-accent);
  color: var(--bs-accent-text);
}

.bs-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
`;

const BaseHtmlElement: typeof HTMLElement =
  typeof HTMLElement !== 'undefined' ? HTMLElement : (class {} as unknown as typeof HTMLElement);

export class BugSmasherWidgetElement extends BaseHtmlElement {
  private readonly shadow: ShadowRoot;
  private client: BugSmasherClient | null = null;
  private ownsClient = false;
  private onSubmitted?: (result: SubmitBugResult) => void;
  private corner: WidgetCorner = WidgetCorner.BottomRight;
  private theme: WidgetTheme = WidgetTheme.Auto;
  private triggerLabel = 'Report Bug';
  private parsedHotkey: ParsedHotkey = parseHotkey('Ctrl+Shift+B');
  private captureMode: WidgetCaptureMode = WidgetCaptureMode.FullViewport;
  private captureTarget: CaptureTarget | undefined;
  private previewScreenshot: ScreenshotResult | undefined;
  private previewObjectUrl: string | null = null;
  private submitting = false;

  private triggerBtn!: HTMLButtonElement;
  private triggerTextSpan!: HTMLSpanElement;
  private dialogEl!: HTMLDialogElement;
  private modeButtons = new Map<WidgetCaptureMode, HTMLButtonElement>();
  private previewImg!: HTMLImageElement;
  private previewPlaceholder!: HTMLSpanElement;
  private overlayLayer!: HTMLDivElement;
  private objectsBadge!: HTMLSpanElement;
  private logsBadge!: HTMLSpanElement;
  private networkBadge!: HTMLSpanElement;
  private wasmBadge!: HTMLSpanElement;
  private formEl!: HTMLFormElement;
  private titleInput!: HTMLInputElement;
  private descriptionInput!: HTMLTextAreaElement;
  private severitySelect!: HTMLSelectElement;
  private includeScreenshotCheckbox!: HTMLInputElement;
  private includeLogsCheckbox!: HTMLInputElement;
  private includeNetworkCheckbox!: HTMLInputElement;
  private includeWasmCheckbox!: HTMLInputElement;
  private statusRegion!: HTMLDivElement;
  private submitBtn!: HTMLButtonElement;

  private readonly handleGlobalKeydown = (event: KeyboardEvent): void => {
    if (matchesHotkey(event, this.parsedHotkey)) {
      event.preventDefault();
      if (this.isDialogOpen()) {
        this.close();
      } else {
        void this.open();
      }
    }
  };

  public constructor() {
    super();
    this.shadow = this.attachShadow({ mode: 'open', delegatesFocus: true });
    this.buildDom();
  }

  public connectedCallback(): void {
    this.setAttribute('data-bug-smasher-ignore', 'true');
    this.setAttribute('data-theme', this.theme);
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.handleGlobalKeydown);
    }
  }

  public disconnectedCallback(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.handleGlobalKeydown);
    }
    this.revokePreviewUrl();
  }

  public configure(config: BugSmasherWidgetConfig): void {
    if (this.ownsClient && this.client) {
      this.client.destroy();
    }
    if (config.client) {
      this.client = config.client;
      this.ownsClient = false;
    } else {
      this.client = new BugSmasherClient(config);
      this.ownsClient = true;
    }

    this.corner = config.corner ?? WidgetCorner.BottomRight;
    this.theme = config.theme ?? WidgetTheme.Auto;
    this.triggerLabel = config.label ?? 'Report Bug';
    this.parsedHotkey = parseHotkey(config.hotkey ?? 'Ctrl+Shift+B');
    this.onSubmitted = config.onSubmitted;

    this.triggerBtn.setAttribute('data-corner', this.corner);
    this.triggerTextSpan.textContent = this.triggerLabel;
    this.setAttribute('data-theme', this.theme);
    this.refreshBadges();
  }

  public getClient(): BugSmasherClient | null {
    return this.client;
  }

  public getCaptureMode(): WidgetCaptureMode {
    return this.captureMode;
  }

  public getCaptureTarget(): CaptureTarget | undefined {
    return this.captureTarget;
  }

  public setCaptureTarget(target: CaptureTarget | undefined): void {
    this.captureTarget = target;
    this.renderOverlayMarkers();
    this.refreshBadges();
  }

  public setCaptureMode(mode: WidgetCaptureMode): void {
    this.captureMode = mode;
    for (const [buttonMode, button] of this.modeButtons.entries()) {
      button.setAttribute('aria-pressed', buttonMode === mode ? 'true' : 'false');
    }
    if (mode === WidgetCaptureMode.FullViewport) {
      this.captureTarget = {
        kind: CaptureTargetKind.FullViewport,
        objects: [],
      };
      this.renderOverlayMarkers();
      this.refreshBadges();
    }
  }

  public isDialogOpen(): boolean {
    return this.dialogEl.open || this.dialogEl.hasAttribute('open');
  }

  public async open(): Promise<void> {
    this.setStatus('', 'progress');
    if (typeof this.dialogEl.showModal === 'function') {
      if (!this.dialogEl.open) {
        this.dialogEl.showModal();
      }
    } else {
      this.dialogEl.setAttribute('open', '');
    }
    this.refreshBadges();
    await this.refreshPreview();
  }

  public close(): void {
    if (typeof this.dialogEl.close === 'function' && this.dialogEl.open) {
      this.dialogEl.close();
    } else {
      this.dialogEl.removeAttribute('open');
    }
  }

  public destroy(): void {
    this.close();
    this.revokePreviewUrl();
    if (this.ownsClient && this.client) {
      this.client.destroy();
    }
    this.client = null;
    this.ownsClient = false;
    this.remove();
  }

  private revokePreviewUrl(): void {
    if (
      this.previewObjectUrl &&
      typeof URL !== 'undefined' &&
      typeof URL.revokeObjectURL === 'function'
    ) {
      URL.revokeObjectURL(this.previewObjectUrl);
    }
    this.previewObjectUrl = null;
  }

  private setStatus(message: string, kind: 'error' | 'success' | 'progress'): void {
    this.statusRegion.textContent = message;
    this.statusRegion.setAttribute('data-kind', kind);
  }

  private refreshBadges(): void {
    const objectCount = this.captureTarget?.objects.length ?? 0;
    const logCount = this.client?.getAppLogs().length ?? 0;
    const netCount = this.client?.getNetworkLogs().length ?? 0;
    const wasmCount = this.client?.getWasmDiagnostics().modules.length ?? 0;

    this.objectsBadge.textContent = `Objects: ${objectCount}`;
    this.logsBadge.textContent = `Logs: ${logCount}`;
    this.networkBadge.textContent = `Network: ${netCount}`;
    this.wasmBadge.textContent = `WASM: ${wasmCount}`;
  }

  private async refreshPreview(): Promise<void> {
    if (!this.client) {
      return;
    }
    try {
      const shot = await this.client.captureScreenshot({
        crop: this.captureTarget?.boundingBox,
      });
      this.previewScreenshot = shot;
      this.revokePreviewUrl();
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        this.previewObjectUrl = URL.createObjectURL(shot.blob);
        this.previewImg.src = this.previewObjectUrl;
        this.previewImg.hidden = false;
        this.previewPlaceholder.hidden = true;
      }
      this.renderOverlayMarkers();
    } catch {
      this.previewImg.hidden = true;
      this.previewPlaceholder.hidden = false;
    }
  }

  private renderOverlayMarkers(): void {
    const doc = this.ownerDocument;
    this.overlayLayer.replaceChildren();

    const objects = this.captureTarget?.objects ?? [];
    if (objects.length === 0) {
      return;
    }

    const viewportWidth =
      typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280;
    const viewportHeight =
      typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 720;

    for (const obj of objects) {
      const box = obj.boundingBox;
      if (!box) {
        continue;
      }
      const marker = doc.createElement('div');
      marker.className = 'bs-overlay-marker';
      marker.title = obj.label ?? obj.selector ?? obj.id;
      marker.style.left = `${Math.max(0, Math.min(100, (box.x / viewportWidth) * 100))}%`;
      marker.style.top = `${Math.max(0, Math.min(100, (box.y / viewportHeight) * 100))}%`;
      marker.style.width = `${Math.max(1, Math.min(100, (box.width / viewportWidth) * 100))}%`;
      marker.style.height = `${Math.max(1, Math.min(100, (box.height / viewportHeight) * 100))}%`;
      this.overlayLayer.appendChild(marker);
    }
  }

  private async triggerInteractivePick(mode: WidgetCaptureMode): Promise<void> {
    this.setCaptureMode(mode);
    if (!this.client || mode === WidgetCaptureMode.FullViewport) {
      return;
    }

    this.close();
    const pickerMode =
      mode === WidgetCaptureMode.GroupMarquee ? PickerMode.Marquee : PickerMode.Single;
    const target = await this.client.getObjectPicker().start(pickerMode, {
      documentRef: this.ownerDocument,
    });
    if (target) {
      this.captureTarget = target;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    await this.open();
  }

  private async handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (this.submitting) {
      return;
    }
    if (!this.client) {
      this.setStatus('Bug Smasher client is not configured.', 'error');
      return;
    }

    const title = this.titleInput.value.trim();
    const description = this.descriptionInput.value.trim();
    if (title.length === 0) {
      this.setStatus('Please enter a short bug title before submitting.', 'error');
      this.titleInput.focus();
      return;
    }

    const severity = this.parseSeverity(this.severitySelect.value);
    this.submitting = true;
    this.submitBtn.disabled = true;

    try {
      const result = await this.client.captureAndSubmit({
        title,
        description,
        severity,
        captureTarget: this.captureTarget,
        includeScreenshot: this.includeScreenshotCheckbox.checked,
        includeAppLogs: this.includeLogsCheckbox.checked,
        includeNetworkLogs: this.includeNetworkCheckbox.checked,
        includeWasmDiagnostics: this.includeWasmCheckbox.checked,
        screenshot: this.previewScreenshot,
        onProgress: (stage: SubmissionStage, detail?: string): void => {
          if (stage === SubmissionStage.Failed) {
            this.setStatus(detail ?? 'Submission failed.', 'error');
          } else if (stage === SubmissionStage.Completed) {
            this.setStatus(`Submitted! Bug ID: ${detail ?? ''}`, 'success');
          } else {
            this.setStatus(detail ?? `Status: ${stage}`, 'progress');
          }
        },
      });

      this.setStatus(`Submitted! Bug ID: ${result.bugId}`, 'success');
      this.titleInput.value = '';
      this.descriptionInput.value = '';
      this.onSubmitted?.(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Unable to submit bug report.';
      this.setStatus(msg, 'error');
    } finally {
      this.submitting = false;
      this.submitBtn.disabled = false;
      this.refreshBadges();
    }
  }

  private parseSeverity(value: string): BugSeverity {
    switch (value) {
      case BugSeverity.Critical:
        return BugSeverity.Critical;
      case BugSeverity.High:
        return BugSeverity.High;
      case BugSeverity.Low:
        return BugSeverity.Low;
      default:
        return BugSeverity.Medium;
    }
  }

  private buildDom(): void {
    const doc = this.ownerDocument;
    let fallbackStyleEl: HTMLStyleElement | null = null;
    if (
      'adoptedStyleSheets' in this.shadow &&
      typeof CSSStyleSheet !== 'undefined' &&
      typeof CSSStyleSheet.prototype.replaceSync === 'function'
    ) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(WIDGET_STYLES);
      this.shadow.adoptedStyleSheets = [sheet];
    } else {
      fallbackStyleEl = doc.createElement('style');
      fallbackStyleEl.textContent = WIDGET_STYLES;
    }

    this.triggerBtn = doc.createElement('button');
    this.triggerBtn.type = 'button';
    this.triggerBtn.className = 'bs-trigger';
    this.triggerBtn.setAttribute('data-corner', this.corner);
    this.triggerBtn.setAttribute('aria-label', 'Open Bug Smasher report dialog');
    this.triggerBtn.appendChild(createBugSvgIcon(doc));

    this.triggerTextSpan = doc.createElement('span');
    this.triggerTextSpan.textContent = this.triggerLabel;
    this.triggerBtn.appendChild(this.triggerTextSpan);
    this.triggerBtn.addEventListener('click', () => {
      void this.open();
    });

    // Native modal <dialog> following Modern Web Guidance (no redundant role="dialog" or aria-modal).
    this.dialogEl = doc.createElement('dialog');
    this.dialogEl.className = 'bs-dialog';
    this.dialogEl.setAttribute('closedby', 'any');
    this.dialogEl.setAttribute('aria-labelledby', 'bs-dialog-title');
    this.dialogEl.addEventListener('close', () => {
      this.dialogEl.returnValue = '';
    });

    // Light-dismiss fallback when browser does not yet support closedby="any".
    if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent): boolean => {
        const r = this.dialogEl.getBoundingClientRect();
        return (
          e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
        );
      };
      this.dialogEl.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e);
      });
      this.dialogEl.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e)) {
          this.close();
        }
      });
    }

    const header = doc.createElement('div');
    header.className = 'bs-header';

    const heading = doc.createElement('h1');
    heading.id = 'bs-dialog-title';
    heading.className = 'bs-title';
    heading.textContent = 'Report a Bug';

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'bs-close-btn';
    closeBtn.setAttribute('aria-label', 'Close bug report dialog');
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', () => this.close());

    header.append(heading, closeBtn);

    const body = doc.createElement('div');
    body.className = 'bs-body';

    const modeBar = doc.createElement('div');
    modeBar.className = 'bs-modes';
    modeBar.setAttribute('role', 'group');
    modeBar.setAttribute('aria-label', 'Capture mode');

    const modeDefinitions: readonly [WidgetCaptureMode, string][] = [
      [WidgetCaptureMode.FullViewport, 'Full Viewport'],
      [WidgetCaptureMode.PickObject, 'Pick Object'],
      [WidgetCaptureMode.GroupMarquee, 'Group Marquee'],
    ];

    for (const [mode, label] of modeDefinitions) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'bs-mode-btn';
      btn.setAttribute('data-mode', mode);
      btn.setAttribute('aria-pressed', mode === this.captureMode ? 'true' : 'false');
      btn.textContent = label;
      btn.addEventListener('click', () => {
        void this.triggerInteractivePick(mode);
      });
      this.modeButtons.set(mode, btn);
      modeBar.appendChild(btn);
    }

    const previewBox = doc.createElement('div');
    previewBox.className = 'bs-preview';

    this.previewImg = doc.createElement('img');
    this.previewImg.className = 'bs-preview-img';
    this.previewImg.alt = 'Captured screenshot preview';
    this.previewImg.hidden = true;

    this.previewPlaceholder = doc.createElement('span');
    this.previewPlaceholder.textContent = 'Screenshot preview ready on capture';

    this.overlayLayer = doc.createElement('div');
    this.overlayLayer.className = 'bs-overlay-layer';

    previewBox.append(this.previewImg, this.previewPlaceholder, this.overlayLayer);

    const badgesRow = doc.createElement('div');
    badgesRow.className = 'bs-badges';

    this.objectsBadge = doc.createElement('span');
    this.objectsBadge.className = 'bs-badge';
    this.objectsBadge.setAttribute('data-badge', 'objects');
    this.objectsBadge.textContent = 'Objects: 0';

    this.logsBadge = doc.createElement('span');
    this.logsBadge.className = 'bs-badge';
    this.logsBadge.setAttribute('data-badge', 'logs');
    this.logsBadge.textContent = 'Logs: 0';

    this.networkBadge = doc.createElement('span');
    this.networkBadge.className = 'bs-badge';
    this.networkBadge.setAttribute('data-badge', 'network');
    this.networkBadge.textContent = 'Network: 0';

    this.wasmBadge = doc.createElement('span');
    this.wasmBadge.className = 'bs-badge';
    this.wasmBadge.setAttribute('data-badge', 'wasm');
    this.wasmBadge.textContent = 'WASM: 0';

    badgesRow.append(this.objectsBadge, this.logsBadge, this.networkBadge, this.wasmBadge);

    this.formEl = doc.createElement('form');
    this.formEl.noValidate = true;
    this.formEl.addEventListener('submit', (event) => {
      void this.handleSubmit(event);
    });

    const titleField = doc.createElement('div');
    titleField.className = 'bs-field';
    const titleLabel = doc.createElement('label');
    titleLabel.className = 'bs-label';
    titleLabel.htmlFor = 'bs-title-input';
    titleLabel.textContent = 'Title';
    this.titleInput = doc.createElement('input');
    this.titleInput.id = 'bs-title-input';
    this.titleInput.name = 'title';
    this.titleInput.type = 'text';
    this.titleInput.className = 'bs-input';
    this.titleInput.required = true;
    this.titleInput.autofocus = true;
    this.titleInput.placeholder = 'Briefly summarize the issue';
    titleField.append(titleLabel, this.titleInput);

    const descField = doc.createElement('div');
    descField.className = 'bs-field';
    const descLabel = doc.createElement('label');
    descLabel.className = 'bs-label';
    descLabel.htmlFor = 'bs-description-input';
    descLabel.textContent = 'Description';
    this.descriptionInput = doc.createElement('textarea');
    this.descriptionInput.id = 'bs-description-input';
    this.descriptionInput.name = 'description';
    this.descriptionInput.className = 'bs-textarea';
    this.descriptionInput.placeholder = 'Steps to reproduce, expected vs actual behavior';
    descField.append(descLabel, this.descriptionInput);

    const severityField = doc.createElement('div');
    severityField.className = 'bs-field';
    const severityLabel = doc.createElement('label');
    severityLabel.className = 'bs-label';
    severityLabel.htmlFor = 'bs-severity-select';
    severityLabel.textContent = 'Severity';
    this.severitySelect = doc.createElement('select');
    this.severitySelect.id = 'bs-severity-select';
    this.severitySelect.name = 'severity';
    this.severitySelect.className = 'bs-select';

    const severityOptions: readonly [BugSeverity, string][] = [
      [BugSeverity.Critical, 'Critical'],
      [BugSeverity.High, 'High'],
      [BugSeverity.Medium, 'Medium'],
      [BugSeverity.Low, 'Low'],
    ];
    for (const [val, text] of severityOptions) {
      const opt = doc.createElement('option');
      opt.value = val;
      opt.textContent = text;
      if (val === BugSeverity.Medium) {
        opt.selected = true;
      }
      this.severitySelect.appendChild(opt);
    }
    severityField.append(severityLabel, this.severitySelect);

    const togglesGrid = doc.createElement('div');
    togglesGrid.className = 'bs-toggles';

    const makeToggle = (id: string, labelText: string): HTMLInputElement => {
      const wrapper = doc.createElement('label');
      wrapper.className = 'bs-toggle';
      const checkbox = doc.createElement('input');
      checkbox.id = id;
      checkbox.type = 'checkbox';
      checkbox.checked = true;
      const span = doc.createElement('span');
      span.textContent = labelText;
      wrapper.append(checkbox, span);
      togglesGrid.appendChild(wrapper);
      return checkbox;
    };

    this.includeScreenshotCheckbox = makeToggle('bs-attach-screenshot', 'Screenshot');
    this.includeLogsCheckbox = makeToggle('bs-attach-logs', 'App Logs');
    this.includeNetworkCheckbox = makeToggle('bs-attach-network', 'Network Logs');
    this.includeWasmCheckbox = makeToggle('bs-attach-wasm', 'WASM Diagnostics');

    this.statusRegion = doc.createElement('div');
    this.statusRegion.className = 'bs-status';
    this.statusRegion.setAttribute('role', 'status');
    this.statusRegion.setAttribute('aria-live', 'polite');

    const footer = doc.createElement('div');
    footer.className = 'bs-footer';

    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'bs-btn';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => this.close());

    this.submitBtn = doc.createElement('button');
    this.submitBtn.type = 'submit';
    this.submitBtn.className = 'bs-btn bs-btn-primary';
    this.submitBtn.textContent = 'Submit Bug';

    footer.append(cancelBtn, this.submitBtn);

    const formContent = doc.createElement('div');
    formContent.className = 'bs-field';
    formContent.append(
      titleField,
      descField,
      severityField,
      togglesGrid,
      this.statusRegion,
      footer,
    );
    this.formEl.appendChild(formContent);

    body.append(modeBar, previewBox, badgesRow, this.formEl);
    this.dialogEl.append(header, body);

    if (fallbackStyleEl) {
      this.shadow.replaceChildren(fallbackStyleEl, this.triggerBtn, this.dialogEl);
    } else {
      this.shadow.replaceChildren(this.triggerBtn, this.dialogEl);
    }
  }
}

export function registerBugSmasherWidgetElement(): void {
  if (typeof customElements !== 'undefined' && !customElements.get(BUG_SMASHER_WIDGET_TAG)) {
    customElements.define(BUG_SMASHER_WIDGET_TAG, BugSmasherWidgetElement);
  }
}

export function mountBugSmasherWidget(config: BugSmasherWidgetConfig): MountedBugSmasherWidget {
  registerBugSmasherWidgetElement();

  const client = config.client ?? new BugSmasherClient(config);
  const ownsClient = !config.client;
  const element = document.createElement(BUG_SMASHER_WIDGET_TAG) as BugSmasherWidgetElement;
  element.configure({
    ...config,
    client,
  });

  const target = config.mountTarget ?? document.body ?? document.documentElement;
  target.appendChild(element);

  return {
    client,
    element,
    destroy: (): void => {
      element.destroy();
      if (ownsClient) {
        client.destroy();
      }
    },
  };
}
