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

const MODE_HINTS: Readonly<Record<WidgetCaptureMode, string>> = {
  [WidgetCaptureMode.FullViewport]:
    'Captures the visible viewport alongside console, network, and WASM diagnostics.',
  [WidgetCaptureMode.PickObject]:
    'Click any UI control or 3D canvas object to inspect and attach its metadata.',
  [WidgetCaptureMode.GroupMarquee]:
    'Drag a selection box across multiple controls or scene objects to group them.',
};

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

function createSvgElement(doc: Document, size: number, strokeWidth = 2): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(strokeWidth));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  return svg;
}

function appendPath(doc: Document, svg: SVGSVGElement, d: string): void {
  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  svg.appendChild(path);
}

function createBugSvgIcon(doc: Document, size = 16): SVGSVGElement {
  const svg = createSvgElement(doc, size);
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

function createCloseSvgIcon(doc: Document): SVGSVGElement {
  const svg = createSvgElement(doc, 16);
  appendPath(doc, svg, 'M18 6 6 18');
  appendPath(doc, svg, 'm6 6 12 12');
  return svg;
}

function createRefreshSvgIcon(doc: Document): SVGSVGElement {
  const svg = createSvgElement(doc, 13);
  appendPath(doc, svg, 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8');
  appendPath(doc, svg, 'M21 3v5h-5');
  appendPath(doc, svg, 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16');
  appendPath(doc, svg, 'M8 16H3v5');
  return svg;
}

function createSendSvgIcon(doc: Document): SVGSVGElement {
  const svg = createSvgElement(doc, 15);
  appendPath(doc, svg, 'M22 2 11 13');
  appendPath(doc, svg, 'M22 2 15 22 11 13 2 9Z');
  return svg;
}

function createCheckSvgIcon(doc: Document): SVGSVGElement {
  const svg = createSvgElement(doc, 16);
  const circle = doc.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', '12');
  circle.setAttribute('cy', '12');
  circle.setAttribute('r', '10');
  svg.appendChild(circle);
  appendPath(doc, svg, 'm9 12 2 2 4-4');
  return svg;
}

function createModeSvgIcon(doc: Document, mode: WidgetCaptureMode): SVGSVGElement {
  const svg = createSvgElement(doc, 14);
  if (mode === WidgetCaptureMode.FullViewport) {
    const rect = doc.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', '3');
    rect.setAttribute('y', '4');
    rect.setAttribute('width', '18');
    rect.setAttribute('height', '16');
    rect.setAttribute('rx', '2');
    svg.appendChild(rect);
    appendPath(doc, svg, 'M3 9h18');
  } else if (mode === WidgetCaptureMode.PickObject) {
    appendPath(doc, svg, 'm4 4 7 16 2.5-6.5L20 11Z');
    appendPath(doc, svg, 'm13.5 13.5 5 5');
  } else {
    const rect = doc.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', '4');
    rect.setAttribute('y', '4');
    rect.setAttribute('width', '16');
    rect.setAttribute('height', '16');
    rect.setAttribute('rx', '2');
    rect.setAttribute('stroke-dasharray', '3 3');
    svg.appendChild(rect);
    appendPath(doc, svg, 'M9 12h6');
    appendPath(doc, svg, 'M12 9v6');
  }
  return svg;
}

const WIDGET_STYLES = `
:host {
  all: initial;
  font-family: 'Inter', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  --bs-bg: #ffffff;
  --bs-bg-elevated: #f8fafc;
  --bs-surface: #f1f5f9;
  --bs-surface-hover: #e2e8f0;
  --bs-border: #e2e8f0;
  --bs-border-strong: #cbd5e1;
  --bs-text: #0f172a;
  --bs-text-secondary: #334155;
  --bs-muted: #64748b;
  --bs-accent: #0f766e;
  --bs-accent-hover: #0d9488;
  --bs-accent-soft: rgba(15, 118, 110, 0.1);
  --bs-accent-border: rgba(15, 118, 110, 0.35);
  --bs-accent-text: #ffffff;
  --bs-ring: rgba(15, 118, 110, 0.28);
  --bs-danger: #dc2626;
  --bs-danger-bg: rgba(220, 38, 38, 0.08);
  --bs-danger-border: rgba(220, 38, 38, 0.28);
  --bs-warn: #d97706;
  --bs-info: #2563eb;
  --bs-success: #047857;
  --bs-success-bg: rgba(4, 120, 87, 0.08);
  --bs-success-border: rgba(4, 120, 87, 0.28);
  --bs-shadow-panel: -16px 0 48px rgba(15, 23, 42, 0.16);
  --bs-shadow-trigger: -4px 8px 24px rgba(15, 23, 42, 0.14);
  --bs-backdrop: rgba(15, 23, 42, 0.38);
  --bs-trigger-bg: rgba(255, 255, 255, 0.9);
  --bs-grid-dot: rgba(100, 116, 139, 0.24);
  --bs-header-bg: rgba(255, 255, 255, 0.94);
  --bs-footer-bg: rgba(248, 250, 252, 0.96);
}

:host([data-theme="dark"]) {
  --bs-bg: #0b0f19;
  --bs-bg-elevated: #111827;
  --bs-surface: #162033;
  --bs-surface-hover: #1e293b;
  --bs-border: rgba(148, 163, 184, 0.16);
  --bs-border-strong: rgba(148, 163, 184, 0.28);
  --bs-text: #f8fafc;
  --bs-text-secondary: #cbd5e1;
  --bs-muted: #94a3b8;
  --bs-accent: #14b8a6;
  --bs-accent-hover: #2dd4bf;
  --bs-accent-soft: rgba(20, 184, 166, 0.14);
  --bs-accent-border: rgba(45, 212, 191, 0.4);
  --bs-accent-text: #042f2e;
  --bs-ring: rgba(20, 184, 166, 0.32);
  --bs-danger: #f87171;
  --bs-danger-bg: rgba(248, 113, 113, 0.12);
  --bs-danger-border: rgba(248, 113, 113, 0.34);
  --bs-warn: #fbbf24;
  --bs-info: #60a5fa;
  --bs-success: #34d399;
  --bs-success-bg: rgba(52, 211, 153, 0.12);
  --bs-success-border: rgba(52, 211, 153, 0.32);
  --bs-shadow-panel: -18px 0 56px rgba(2, 6, 23, 0.62);
  --bs-shadow-trigger: -6px 10px 28px rgba(2, 6, 23, 0.5);
  --bs-backdrop: rgba(2, 6, 23, 0.52);
  --bs-trigger-bg: rgba(15, 23, 42, 0.88);
  --bs-grid-dot: rgba(148, 163, 184, 0.2);
  --bs-header-bg: rgba(11, 15, 25, 0.94);
  --bs-footer-bg: rgba(15, 23, 42, 0.94);
}

@media (prefers-color-scheme: dark) {
  :host([data-theme="auto"]) {
    --bs-bg: #0b0f19;
    --bs-bg-elevated: #111827;
    --bs-surface: #162033;
    --bs-surface-hover: #1e293b;
    --bs-border: rgba(148, 163, 184, 0.16);
    --bs-border-strong: rgba(148, 163, 184, 0.28);
    --bs-text: #f8fafc;
    --bs-text-secondary: #cbd5e1;
    --bs-muted: #94a3b8;
    --bs-accent: #14b8a6;
    --bs-accent-hover: #2dd4bf;
    --bs-accent-soft: rgba(20, 184, 166, 0.14);
    --bs-accent-border: rgba(45, 212, 191, 0.4);
    --bs-accent-text: #042f2e;
    --bs-ring: rgba(20, 184, 166, 0.32);
    --bs-danger: #f87171;
    --bs-danger-bg: rgba(248, 113, 113, 0.12);
    --bs-danger-border: rgba(248, 113, 113, 0.34);
    --bs-warn: #fbbf24;
    --bs-info: #60a5fa;
    --bs-success: #34d399;
    --bs-success-bg: rgba(52, 211, 153, 0.12);
    --bs-success-border: rgba(52, 211, 153, 0.32);
    --bs-shadow-panel: -18px 0 56px rgba(2, 6, 23, 0.62);
    --bs-shadow-trigger: -6px 10px 28px rgba(2, 6, 23, 0.5);
    --bs-backdrop: rgba(2, 6, 23, 0.52);
    --bs-trigger-bg: rgba(15, 23, 42, 0.88);
    --bs-grid-dot: rgba(148, 163, 184, 0.2);
    --bs-header-bg: rgba(11, 15, 25, 0.94);
    --bs-footer-bg: rgba(15, 23, 42, 0.94);
  }
}

*, *::before, *::after {
  box-sizing: border-box;
}

/* Right-Docked Edge Trigger Handle */
.bs-trigger {
  position: fixed;
  z-index: 2147483645;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px 8px 10px;
  border: 1px solid var(--bs-accent-border);
  border-inline-end: none;
  border-radius: 12px 0 0 12px;
  background: var(--bs-trigger-bg);
  backdrop-filter: blur(12px);
  color: var(--bs-text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: -0.01em;
  cursor: pointer;
  box-shadow: var(--bs-shadow-trigger);
  right: 0;
  bottom: max(20px, env(safe-area-inset-bottom, 0px));
}

.bs-trigger-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: linear-gradient(135deg, var(--bs-accent), #3b82f6);
  color: #ffffff;
  flex-shrink: 0;
}

.bs-trigger[data-corner="bottom_right"] { right: 0; bottom: max(20px, env(safe-area-inset-bottom, 0px)); left: auto; top: auto; }
.bs-trigger[data-corner="top_right"] { right: 0; top: max(20px, env(safe-area-inset-top, 0px)); left: auto; bottom: auto; }
.bs-trigger[data-corner="bottom_left"] {
  left: 0;
  bottom: max(20px, env(safe-area-inset-bottom, 0px));
  right: auto;
  top: auto;
  border-inline-end: 1px solid var(--bs-accent-border);
  border-inline-start: none;
  border-radius: 0 12px 12px 0;
  padding: 8px 10px 8px 14px;
}
.bs-trigger[data-corner="top_left"] {
  left: 0;
  top: max(20px, env(safe-area-inset-top, 0px));
  right: auto;
  bottom: auto;
  border-inline-end: 1px solid var(--bs-accent-border);
  border-inline-start: none;
  border-radius: 0 12px 12px 0;
  padding: 8px 10px 8px 14px;
}

.bs-trigger:hover {
  border-color: var(--bs-accent);
  background: var(--bs-bg-elevated);
}

@media (prefers-reduced-motion: no-preference) {
  .bs-trigger {
    transition: transform 0.18s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.15s ease, background-color 0.15s ease;
  }
  .bs-trigger[data-corner="bottom_right"]:hover,
  .bs-trigger[data-corner="top_right"]:hover {
    transform: translateX(-3px);
  }
  .bs-trigger[data-corner="bottom_left"]:hover,
  .bs-trigger[data-corner="top_left"]:hover {
    transform: translateX(3px);
  }
}

.bs-trigger:focus-visible,
.bs-btn:focus-visible,
.bs-mode-btn:focus-visible,
.bs-close-btn:focus-visible,
.bs-retake-btn:focus-visible,
.bs-input:focus-visible,
.bs-textarea:focus-visible,
.bs-select:focus-visible,
.bs-toggle input:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px var(--bs-ring);
}

/* Right-Docked Sidepanel (<dialog>) with Modern Top-Layer Animation */
dialog.bs-dialog {
  position: fixed;
  inset-block: 0;
  inset-inline-start: auto;
  inset-inline-end: 0;
  margin: 0;
  margin-inline-start: auto;
  width: min(440px, 100vw);
  max-width: 100vw;
  height: 100dvh;
  max-height: 100dvh;
  padding: 0;
  border: none;
  border-inline-start: 1px solid var(--bs-border);
  border-radius: 0;
  background: var(--bs-bg);
  color: var(--bs-text);
  box-shadow: var(--bs-shadow-panel);
  overflow: hidden;
  opacity: 0;
  transition-property: opacity, transform, display, overlay;
  transition-duration: 0.24s;
  transition-timing-function: cubic-bezier(0.16, 1, 0.3, 1);
  transition-behavior: allow-discrete;
}

@media (prefers-reduced-motion: no-preference) {
  dialog.bs-dialog {
    transform: translateX(100%);
  }
}

dialog.bs-dialog[open] {
  display: flex;
  flex-direction: column;
  opacity: 1;
}

@starting-style {
  dialog.bs-dialog[open] {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: no-preference) {
  dialog.bs-dialog[open] {
    transform: translateX(0);
  }
  @starting-style {
    dialog.bs-dialog[open] {
      transform: translateX(100%);
    }
  }
}

dialog.bs-dialog:modal {
  overscroll-behavior: contain;
}

dialog.bs-dialog::backdrop {
  background-color: transparent;
  backdrop-filter: blur(0px);
  overflow: hidden;
  overscroll-behavior: contain;
  transition-property: background-color, backdrop-filter, display, overlay;
  transition-duration: 0.24s;
  transition-timing-function: ease-out;
  transition-behavior: allow-discrete;
}

dialog.bs-dialog[open]::backdrop {
  background-color: var(--bs-backdrop);
  backdrop-filter: blur(3px);
}

@starting-style {
  dialog.bs-dialog[open]::backdrop {
    background-color: transparent;
    backdrop-filter: blur(0px);
  }
}

@media (prefers-reduced-motion: reduce) {
  dialog.bs-dialog,
  dialog.bs-dialog::backdrop {
    transition-duration: 0.1s;
  }
}

/* Header */
.bs-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: max(14px, env(safe-area-inset-top, 0px)) 20px 14px;
  border-bottom: 1px solid var(--bs-border);
  background: var(--bs-header-bg);
  flex-shrink: 0;
}

.bs-brand {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.bs-brand-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: linear-gradient(135deg, var(--bs-accent), #3b82f6);
  color: #ffffff;
  flex-shrink: 0;
  box-shadow: 0 4px 12px rgba(20, 184, 166, 0.28);
}

.bs-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.2;
}

.bs-subtitle {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--bs-muted);
  line-height: 1.3;
}

.bs-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1px solid var(--bs-border);
  border-radius: 8px;
  background: var(--bs-bg-elevated);
  color: var(--bs-text-secondary);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.bs-close-btn:hover {
  background: var(--bs-surface-hover);
  border-color: var(--bs-border-strong);
  color: var(--bs-text);
}

/* Form & Scrollable Body */
.bs-form {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  margin: 0;
}

.bs-body {
  flex: 1;
  overflow-y: auto;
  scrollbar-width: thin;
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.bs-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.bs-section-label {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--bs-muted);
}

/* Segmented Capture Control */
.bs-modes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--bs-border);
  border-radius: 10px;
  background: var(--bs-bg-elevated);
}

.bs-mode-btn {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 8px 6px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--bs-text-secondary);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}

.bs-mode-btn:hover {
  color: var(--bs-text);
  background: var(--bs-surface);
}

.bs-mode-btn[aria-pressed="true"] {
  background: var(--bs-accent-soft);
  color: var(--bs-accent);
  border-color: var(--bs-accent-border);
}

.bs-mode-hint {
  margin: 0;
  font-size: 12px;
  color: var(--bs-muted);
  line-height: 1.4;
}

/* Screenshot Preview Card */
.bs-preview {
  position: relative;
  min-height: 148px;
  max-height: 210px;
  border: 1px solid var(--bs-border);
  border-radius: 12px;
  background-color: var(--bs-bg-elevated);
  background-image: radial-gradient(var(--bs-grid-dot) 1px, transparent 1px);
  background-size: 14px 14px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.bs-preview-img {
  width: 100%;
  max-height: 210px;
  object-fit: contain;
  display: block;
}

.bs-preview-placeholder {
  font-size: 12px;
  color: var(--bs-muted);
  padding: 16px;
  text-align: center;
}

.bs-retake-btn {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border: 1px solid var(--bs-border-strong);
  border-radius: 8px;
  background: var(--bs-header-bg);
  backdrop-filter: blur(8px);
  color: var(--bs-text);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.14s ease, background-color 0.14s ease;
}

.bs-retake-btn:hover {
  border-color: var(--bs-accent);
  background: var(--bs-surface);
}

.bs-overlay-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.bs-overlay-marker {
  position: absolute;
  border: 2px solid #f59e0b;
  border-radius: 3px;
  background: rgba(245, 158, 11, 0.18);
  box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.25);
}

/* Telemetry Summary Badges */
.bs-badges {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.bs-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 6px 6px;
  border-radius: 8px;
  border: 1px solid var(--bs-border);
  background: var(--bs-bg-elevated);
  color: var(--bs-text-secondary);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.bs-badge[data-active="true"] {
  background: var(--bs-accent-soft);
  border-color: var(--bs-accent-border);
  color: var(--bs-accent);
}

/* Form Inputs */
.bs-fields {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bs-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bs-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--bs-text-secondary);
}

.bs-input,
.bs-textarea,
.bs-select {
  width: 100%;
  padding: 9px 12px;
  border: 1px solid var(--bs-border-strong);
  border-radius: 9px;
  background: var(--bs-bg-elevated);
  color: var(--bs-text);
  font: inherit;
  font-size: 13.5px;
  line-height: 1.4;
  transition: border-color 0.14s ease, box-shadow 0.14s ease, background-color 0.14s ease;
}

.bs-input::placeholder,
.bs-textarea::placeholder {
  color: var(--bs-muted);
}

.bs-input:focus,
.bs-textarea:focus,
.bs-select:focus {
  border-color: var(--bs-accent);
}

.bs-textarea {
  min-height: 88px;
  resize: vertical;
}

.bs-severity-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.bs-severity-dot {
  position: absolute;
  left: 12px;
  width: 9px;
  height: 9px;
  border-radius: 999px;
  background: var(--bs-info);
  pointer-events: none;
}

.bs-severity-dot[data-severity="critical"] { background: var(--bs-danger); }
.bs-severity-dot[data-severity="high"] { background: var(--bs-warn); }
.bs-severity-dot[data-severity="medium"] { background: var(--bs-info); }
.bs-severity-dot[data-severity="low"] { background: var(--bs-success); }

.bs-select {
  padding-left: 30px;
  cursor: pointer;
}

/* Diagnostics Card Toggles */
.bs-toggles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.bs-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 11px;
  border: 1px solid var(--bs-border);
  border-radius: 9px;
  background: var(--bs-bg-elevated);
  font-size: 12.5px;
  font-weight: 500;
  color: var(--bs-text-secondary);
  cursor: pointer;
  user-select: none;
  transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
}

.bs-toggle:hover {
  border-color: var(--bs-border-strong);
  color: var(--bs-text);
}

.bs-toggle:has(input:checked) {
  border-color: var(--bs-accent-border);
  background: var(--bs-accent-soft);
  color: var(--bs-text);
}

.bs-toggle input {
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--bs-accent);
  cursor: pointer;
  flex-shrink: 0;
}

/* Status Banner */
.bs-status {
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px solid var(--bs-border);
  background: var(--bs-bg-elevated);
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.4;
  word-break: break-word;
}

.bs-status:empty {
  display: none;
}

.bs-status[data-kind="error"] {
  color: var(--bs-danger);
  background: var(--bs-danger-bg);
  border-color: var(--bs-danger-border);
}

.bs-status[data-kind="success"] {
  color: var(--bs-success);
  background: var(--bs-success-bg);
  border-color: var(--bs-success-border);
}

.bs-status[data-kind="progress"] {
  color: var(--bs-muted);
}

/* Sticky Action Footer */
.bs-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 20px max(14px, env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--bs-border);
  background: var(--bs-footer-bg);
  flex-shrink: 0;
}

.bs-footer-hint {
  font-size: 11.5px;
  color: var(--bs-muted);
}

.bs-footer-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.bs-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 9px 14px;
  border-radius: 9px;
  border: 1px solid var(--bs-border-strong);
  background: var(--bs-bg-elevated);
  color: var(--bs-text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease;
}

.bs-btn:hover:not(:disabled) {
  background: var(--bs-surface-hover);
}

.bs-btn-primary {
  background: var(--bs-accent);
  border-color: var(--bs-accent);
  color: var(--bs-accent-text);
}

.bs-btn-primary:hover:not(:disabled) {
  background: var(--bs-accent-hover);
  border-color: var(--bs-accent-hover);
}

.bs-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* Floating Confirmation Toast */
.bs-toast {
  position: fixed;
  right: 16px;
  bottom: calc(68px + env(safe-area-inset-bottom, 0px));
  z-index: 2147483646;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: min(360px, calc(100vw - 32px));
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid var(--bs-success-border);
  background: var(--bs-trigger-bg);
  backdrop-filter: blur(12px);
  color: var(--bs-text);
  font-size: 13px;
  font-weight: 600;
  box-shadow: var(--bs-shadow-trigger);
  pointer-events: auto;
}

.bs-toast[hidden] {
  display: none;
}

.bs-toast-icon {
  color: var(--bs-success);
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}

@media (pointer: coarse) {
  .bs-trigger,
  .bs-close-btn,
  .bs-btn,
  .bs-mode-btn,
  .bs-retake-btn,
  .bs-toggle,
  .bs-input,
  .bs-select {
    min-height: 44px;
  }
  .bs-close-btn {
    min-width: 44px;
  }
}

@media (max-width: 640px) {
  .bs-header,
  .bs-body,
  .bs-footer {
    padding-inline: 14px;
  }
  .bs-input,
  .bs-textarea,
  .bs-select {
    font-size: 16px;
  }
  .bs-badges {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .bs-footer {
    justify-content: flex-end;
  }
  .bs-footer-hint {
    display: none;
  }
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
  private modeHint!: HTMLParagraphElement;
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
  private severityDot!: HTMLSpanElement;
  private includeScreenshotCheckbox!: HTMLInputElement;
  private includeLogsCheckbox!: HTMLInputElement;
  private includeNetworkCheckbox!: HTMLInputElement;
  private includeWasmCheckbox!: HTMLInputElement;
  private statusRegion!: HTMLDivElement;
  private submitBtn!: HTMLButtonElement;
  private toastEl!: HTMLDivElement;
  private toastTextSpan!: HTMLSpanElement;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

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
    this.clearToast();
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

  public setTheme(theme: WidgetTheme): void {
    this.theme = theme;
    this.setAttribute('data-theme', theme);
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
    this.modeHint.textContent = MODE_HINTS[mode];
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
    this.clearToast();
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
    this.clearToast();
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

  private showToast(message: string): void {
    this.clearToast();
    this.toastTextSpan.textContent = message;
    this.toastEl.hidden = false;
    this.toastTimer = setTimeout(() => {
      this.toastEl.hidden = true;
      this.toastTimer = null;
    }, 4500);
  }

  private clearToast(): void {
    if (this.toastTimer !== null) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (this.toastEl) {
      this.toastEl.hidden = true;
    }
  }

  private refreshBadges(): void {
    const objectCount = this.captureTarget?.objects.length ?? 0;
    const logCount = this.client?.getAppLogs().length ?? 0;
    const netCount = this.client?.getNetworkLogs().length ?? 0;
    const wasmCount = this.client?.getWasmDiagnostics().modules.length ?? 0;

    this.objectsBadge.textContent = `Objects: ${objectCount}`;
    this.objectsBadge.setAttribute('data-active', objectCount > 0 ? 'true' : 'false');
    this.logsBadge.textContent = `Logs: ${logCount}`;
    this.logsBadge.setAttribute('data-active', logCount > 0 ? 'true' : 'false');
    this.networkBadge.textContent = `Network: ${netCount}`;
    this.networkBadge.setAttribute('data-active', netCount > 0 ? 'true' : 'false');
    this.wasmBadge.textContent = `WASM: ${wasmCount}`;
    this.wasmBadge.setAttribute('data-active', wasmCount > 0 ? 'true' : 'false');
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
      this.severitySelect.value = BugSeverity.Medium;
      this.severityDot.setAttribute('data-severity', BugSeverity.Medium);
      this.setCaptureMode(WidgetCaptureMode.FullViewport);
      this.onSubmitted?.(result);
      this.close();
      this.showToast(`Submitted! Bug ID: ${result.bugId}`);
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

    // Right-docked edge tab trigger
    this.triggerBtn = doc.createElement('button');
    this.triggerBtn.type = 'button';
    this.triggerBtn.className = 'bs-trigger';
    this.triggerBtn.setAttribute('data-corner', this.corner);
    this.triggerBtn.setAttribute('aria-label', 'Open Bug Smasher report panel');

    const triggerIcon = doc.createElement('span');
    triggerIcon.className = 'bs-trigger-icon';
    triggerIcon.appendChild(createBugSvgIcon(doc, 14));

    this.triggerTextSpan = doc.createElement('span');
    this.triggerTextSpan.textContent = this.triggerLabel;
    this.triggerBtn.append(triggerIcon, this.triggerTextSpan);
    this.triggerBtn.addEventListener('click', () => {
      void this.open();
    });

    // Right-docked native modal <dialog> sidepanel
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

    // Header
    const header = doc.createElement('header');
    header.className = 'bs-header';

    const brand = doc.createElement('div');
    brand.className = 'bs-brand';

    const brandMark = doc.createElement('span');
    brandMark.className = 'bs-brand-mark';
    brandMark.appendChild(createBugSvgIcon(doc, 18));

    const titleWrap = doc.createElement('div');
    const heading = doc.createElement('h1');
    heading.id = 'bs-dialog-title';
    heading.className = 'bs-title';
    heading.textContent = 'Report a Bug';
    const subtitle = doc.createElement('p');
    subtitle.className = 'bs-subtitle';
    subtitle.textContent = 'Live screenshot, logs & WASM snapshot';
    titleWrap.append(heading, subtitle);
    brand.append(brandMark, titleWrap);

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'bs-close-btn';
    closeBtn.setAttribute('aria-label', 'Close bug report panel');
    closeBtn.title = 'Close (Esc)';
    closeBtn.appendChild(createCloseSvgIcon(doc));
    closeBtn.addEventListener('click', () => this.close());

    header.append(brand, closeBtn);

    // Form wrapper spanning scrollable body + sticky footer
    this.formEl = doc.createElement('form');
    this.formEl.className = 'bs-form';
    this.formEl.noValidate = true;
    this.formEl.addEventListener('submit', (event) => {
      void this.handleSubmit(event);
    });

    const body = doc.createElement('div');
    body.className = 'bs-body';

    // 1. Capture Mode Section
    const captureSection = doc.createElement('div');
    captureSection.className = 'bs-section';
    const captureLabel = doc.createElement('span');
    captureLabel.className = 'bs-section-label';
    captureLabel.textContent = 'Capture Scope';

    const modeBar = doc.createElement('div');
    modeBar.className = 'bs-modes';
    modeBar.setAttribute('role', 'group');
    modeBar.setAttribute('aria-label', 'Capture mode');

    const modeDefinitions: readonly [WidgetCaptureMode, string][] = [
      [WidgetCaptureMode.FullViewport, 'Viewport'],
      [WidgetCaptureMode.PickObject, 'Pick Object'],
      [WidgetCaptureMode.GroupMarquee, 'Group'],
    ];

    for (const [mode, label] of modeDefinitions) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'bs-mode-btn';
      btn.setAttribute('data-mode', mode);
      btn.setAttribute('aria-pressed', mode === this.captureMode ? 'true' : 'false');
      btn.appendChild(createModeSvgIcon(doc, mode));
      const text = doc.createElement('span');
      text.textContent = label;
      btn.appendChild(text);
      btn.addEventListener('click', () => {
        void this.triggerInteractivePick(mode);
      });
      this.modeButtons.set(mode, btn);
      modeBar.appendChild(btn);
    }

    this.modeHint = doc.createElement('p');
    this.modeHint.className = 'bs-mode-hint';
    this.modeHint.textContent = MODE_HINTS[this.captureMode];

    captureSection.append(captureLabel, modeBar, this.modeHint);

    // 2. Screenshot Preview Card
    const previewBox = doc.createElement('div');
    previewBox.className = 'bs-preview';

    this.previewImg = doc.createElement('img');
    this.previewImg.className = 'bs-preview-img';
    this.previewImg.alt = 'Captured screenshot preview';
    this.previewImg.hidden = true;

    this.previewPlaceholder = doc.createElement('span');
    this.previewPlaceholder.className = 'bs-preview-placeholder';
    this.previewPlaceholder.textContent = 'Screenshot preview ready on capture';

    this.overlayLayer = doc.createElement('div');
    this.overlayLayer.className = 'bs-overlay-layer';

    const retakeBtn = doc.createElement('button');
    retakeBtn.type = 'button';
    retakeBtn.className = 'bs-retake-btn';
    retakeBtn.title = 'Refresh screenshot preview';
    retakeBtn.appendChild(createRefreshSvgIcon(doc));
    const retakeLabel = doc.createElement('span');
    retakeLabel.textContent = 'Retake';
    retakeBtn.appendChild(retakeLabel);
    retakeBtn.addEventListener('click', () => {
      void this.refreshPreview();
    });

    previewBox.append(this.previewImg, this.previewPlaceholder, this.overlayLayer, retakeBtn);

    // 3. Telemetry Summary Bar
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

    // 4. Report Fields
    const fields = doc.createElement('div');
    fields.className = 'bs-fields';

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

    const severityWrap = doc.createElement('div');
    severityWrap.className = 'bs-severity-wrap';
    this.severityDot = doc.createElement('span');
    this.severityDot.className = 'bs-severity-dot';
    this.severityDot.setAttribute('data-severity', BugSeverity.Medium);
    this.severityDot.setAttribute('aria-hidden', 'true');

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
    this.severitySelect.addEventListener('change', () => {
      this.severityDot.setAttribute('data-severity', this.parseSeverity(this.severitySelect.value));
    });

    severityWrap.append(this.severityDot, this.severitySelect);
    severityField.append(severityLabel, severityWrap);

    fields.append(titleField, descField, severityField);

    // 5. Diagnostic Attachments Section
    const diagSection = doc.createElement('div');
    diagSection.className = 'bs-section';
    const diagLabel = doc.createElement('span');
    diagLabel.className = 'bs-section-label';
    diagLabel.textContent = 'Include Diagnostics';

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

    diagSection.append(diagLabel, togglesGrid);

    this.statusRegion = doc.createElement('div');
    this.statusRegion.className = 'bs-status';
    this.statusRegion.setAttribute('role', 'status');
    this.statusRegion.setAttribute('aria-live', 'polite');

    body.append(captureSection, previewBox, badgesRow, fields, diagSection, this.statusRegion);

    // Sticky Footer
    const footer = doc.createElement('footer');
    footer.className = 'bs-footer';

    const footerHint = doc.createElement('span');
    footerHint.className = 'bs-footer-hint';
    footerHint.textContent = 'Esc to close';

    const footerActions = doc.createElement('div');
    footerActions.className = 'bs-footer-actions';

    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'bs-btn';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => this.close());

    this.submitBtn = doc.createElement('button');
    this.submitBtn.type = 'submit';
    this.submitBtn.className = 'bs-btn bs-btn-primary';
    this.submitBtn.appendChild(createSendSvgIcon(doc));
    const submitText = doc.createElement('span');
    submitText.textContent = 'Submit Bug';
    this.submitBtn.appendChild(submitText);

    footerActions.append(cancelBtn, this.submitBtn);
    footer.append(footerHint, footerActions);

    this.formEl.append(body, footer);
    this.dialogEl.append(header, this.formEl);

    this.toastEl = doc.createElement('div');
    this.toastEl.className = 'bs-toast';
    this.toastEl.setAttribute('role', 'status');
    this.toastEl.setAttribute('aria-live', 'polite');
    this.toastEl.hidden = true;

    const toastIcon = doc.createElement('span');
    toastIcon.className = 'bs-toast-icon';
    toastIcon.appendChild(createCheckSvgIcon(doc));

    this.toastTextSpan = doc.createElement('span');
    this.toastEl.append(toastIcon, this.toastTextSpan);

    if (fallbackStyleEl) {
      this.shadow.replaceChildren(fallbackStyleEl, this.triggerBtn, this.dialogEl, this.toastEl);
    } else {
      this.shadow.replaceChildren(this.triggerBtn, this.dialogEl, this.toastEl);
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
