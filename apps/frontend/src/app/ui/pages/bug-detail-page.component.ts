import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  linkedSignal,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  ArtifactKind,
  ArtifactMimeType,
  type ArtifactRef,
  type BoundingBox,
  BUG_PRIORITY_ORDER,
  BugPriority,
  type BugReport,
  BugStatus,
  CommentAuthorType,
  getPriorityMeta,
  LogLevel,
  redactHeaders,
  redactUrl,
  ReportSource,
  ReportType,
  resolveBugPriority,
  resolveReportSource,
  resolveReportType,
  sanitizeAttributes,
} from '@bug-smasher/shared/core';
import { AdminStore } from '../../application/admin.store';
import {
  AdminRoute,
  FilterAllOption,
  formatBytes,
  InspectorTab,
  maskEmailAddress,
} from '../../domain/view-models';
import { PriorityBadgeComponent } from '../components/priority-badge.component';
import { isModEnter } from '../keyboard-shortcuts';

interface OverlayRectPercent {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface KeyValuePair {
  key: string;
  value: string;
}

@Component({
  selector: 'bs-bug-detail-page',
  imports: [FormsModule, RouterLink, PriorityBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'bs-page-stack',
  },
  template: `
    @if (store.selectedBug(); as bug) {
      <header class="bs-page-header">
        <div class="bs-stack bs-gap-xs">
          <div class="bs-row">
            <a [routerLink]="['/', routes.Bugs]" class="bs-mono bs-text-sm bs-back-link">
              &larr; Back to Bug Queue
            </a>
            <span
              class="bs-badge"
              [class.bs-badge-feature]="bugReportType(bug) === reportTypes.Feature"
              [class.bs-badge-bug]="bugReportType(bug) === reportTypes.Bug"
              data-testid="detail-report-type-badge"
            >
              {{ bugReportType(bug) === reportTypes.Feature ? 'Feature' : 'Bug' }}
            </span>
            <span class="bs-badge bs-badge-source" data-testid="detail-report-source-badge">
              Source: {{ formatSourceLabel(bugReportSource(bug)) }}
            </span>
            @if (bug.reportTarget; as reportTarget) {
              <span class="bs-badge bs-badge-accent" data-testid="detail-report-target-badge">
                Target: {{ reportTarget }}
              </span>
            }
            <span class="bs-badge">{{ bug.id }}</span>
            <span class="bs-badge bs-badge-info">{{ bug.platform }}</span>
            @if ((bug.wasmDiagnostics?.panicCount ?? 0) > 0) {
              <span class="bs-badge bs-badge-wasm">
                WASM Panic ({{ bug.wasmDiagnostics?.panicCount }})
              </span>
            }
          </div>
          <h1 class="bs-page-title" data-testid="bug-detail-title">{{ bug.title }}</h1>
          <div class="bs-row bs-muted bs-text-sm">
            <span>Created: {{ bug.createdAt }}</span>
            @if (bug.reporterEmail; as email) {
              <span>&bull; Reporter: {{ maskEmail(email) }}</span>
            }
          </div>
        </div>

        <div class="bs-triage-controls">
          <div class="bs-field">
            <div class="bs-row-between bs-gap-sm">
              <label class="bs-label" for="detail-priority">Priority (P1–P5)</label>
              <bs-priority-badge [priority]="bugPriority(bug)" [reportType]="bugReportType(bug)" />
            </div>
            <select
              id="detail-priority"
              class="bs-select"
              data-testid="detail-priority-select"
              [disabled]="!store.canTriageBugs()"
              [ngModel]="bugPriority(bug)"
              (ngModelChange)="onPriorityChange(bug.id, $event)"
            >
              @for (prio of priorities; track prio) {
                <option [value]="prio">{{ priorityOptionLabel(prio, bugReportType(bug)) }}</option>
              }
            </select>
            <span class="bs-text-xs bs-muted bs-triage-desc">{{
              priorityDescription(bugPriority(bug), bugReportType(bug))
            }}</span>
          </div>

          <div class="bs-field">
            <label class="bs-label" for="detail-status">Status</label>
            <select
              id="detail-status"
              class="bs-select"
              data-testid="detail-status-select"
              [disabled]="!store.canTriageBugs()"
              [ngModel]="bug.status"
              (ngModelChange)="onStatusChange(bug.id, $event)"
            >
              @for (st of statuses; track st) {
                <option [value]="st">{{ st }}</option>
              }
            </select>
          </div>
        </div>
      </header>

      <!-- Interactive Screenshot + Captured Object Inspector -->
      <section class="bs-detail-split" aria-label="Captured visual frame and object inspector">
        <div class="bs-card">
          <div class="bs-card-header">
            <h2 class="bs-card-title">Captured Frame &amp; Interactive Object Overlays</h2>
            @if (bug.captureTarget; as target) {
              <span class="bs-badge bs-badge-accent">
                {{ target.kind }} &bull; {{ target.objects.length }} captured objects
              </span>
            }
          </div>

          @if (store.bugTelemetry(); as telemetry) {
            @if (activeImageUrl() && !imageLoadError()) {
              <div class="bs-screenshot-stage" data-testid="screenshot-stage">
                <img
                  class="bs-screenshot-img"
                  data-testid="active-preview-img"
                  [src]="activeImageUrl()"
                  [alt]="activeImageAlt(bug)"
                  (load)="onPreviewImageLoad($event)"
                  (error)="onPreviewImageError()"
                />

                @if (isViewingPrimaryScreenshot()) {
                  @if (
                    bug.captureTarget?.boundingBox && (bug.captureTarget?.objects?.length ?? 0) > 1
                  ) {
                    @let marquee =
                      toPercentRect(
                        bug.captureTarget?.boundingBox,
                        effectiveStageWidth(telemetry),
                        effectiveStageHeight(telemetry)
                      );
                    <div
                      class="bs-marquee-bounds"
                      aria-hidden="true"
                      [style.left.%]="marquee.left"
                      [style.top.%]="marquee.top"
                      [style.width.%]="marquee.width"
                      [style.height.%]="marquee.height"
                    ></div>
                  }

                  @for (obj of store.capturedObjects(); track obj.id; let idx = $index) {
                    @if (obj.boundingBox) {
                      @let rect =
                        toPercentRect(
                          obj.boundingBox,
                          effectiveStageWidth(telemetry),
                          effectiveStageHeight(telemetry)
                        );
                      <button
                        type="button"
                        class="bs-overlay-box"
                        [style.left.%]="rect.left"
                        [style.top.%]="rect.top"
                        [style.width.%]="rect.width"
                        [style.height.%]="rect.height"
                        [attr.aria-pressed]="store.selectedOverlayObject()?.id === obj.id"
                        [attr.aria-label]="
                          '#' +
                          (idx + 1) +
                          ' ' +
                          (obj.tagName ?? obj.kind) +
                          ' — inspect captured object ' +
                          (obj.label ?? obj.id)
                        "
                        [attr.data-testid]="'overlay-box-' + obj.id"
                        (click)="store.selectOverlayObject(obj.id)"
                      >
                        <span class="bs-overlay-tag"
                          >#{{ idx + 1 }} {{ obj.tagName ?? obj.kind }}</span
                        >
                      </button>
                    }
                  }
                }
              </div>
            } @else {
              <div class="bs-screenshot-fallback" data-testid="screenshot-fallback">
                <span>
                  {{
                    imageLoadError()
                      ? 'Image preview could not be loaded.'
                      : bugReportSource(bug) === reportSources.AdminApp
                        ? 'Created directly in Bug Smasher Admin (no live host DOM capture).'
                        : 'No screenshot or image preview attached to this report.'
                  }}
                </span>
                @if (activeImageArtifact(); as activeArt) {
                  <a
                    class="bs-btn bs-btn-sm"
                    [href]="store.getArtifactDownloadUrl(bug.id, activeArt.artifactId)"
                    [attr.download]="activeArt.filename"
                  >
                    Download {{ activeArt.filename }}
                  </a>
                }
              </div>
            }

            @if (activeImageArtifact(); as activeArt) {
              <div class="bs-stage-toolbar">
                <span class="bs-mono bs-muted bs-text-xs">
                  {{ activeArt.filename }} &bull; {{ bytesLabel(activeArt.sizeBytes) }}
                </span>
                <a
                  class="bs-btn bs-btn-sm"
                  [href]="store.getArtifactDownloadUrl(bug.id, activeArt.artifactId)"
                  [attr.download]="activeArt.filename"
                  [attr.data-testid]="'preview-download-' + activeArt.artifactId"
                >
                  Download Image
                </a>
              </div>
            }

            @if (imageArtifacts().length > 1) {
              <div
                class="bs-attachment-gallery"
                data-testid="attachment-gallery"
                role="group"
                aria-label="Captured and attached images"
              >
                @for (imgArt of imageArtifacts(); track imgArt.artifactId) {
                  <button
                    type="button"
                    class="bs-attachment-thumb"
                    [attr.aria-pressed]="selectedImageId() === imgArt.artifactId"
                    [attr.data-testid]="'gallery-thumb-' + imgArt.artifactId"
                    (click)="selectImageArtifact(imgArt.artifactId)"
                  >
                    <img
                      class="bs-attachment-thumb-img"
                      [src]="thumbnailUrlFor(bug.id, imgArt, telemetry.screenshotDataUrl)"
                      [alt]="imgArt.filename"
                    />
                    <span class="bs-attachment-thumb-label">{{ imgArt.filename }}</span>
                  </button>
                }
              </div>
            }
          } @else {
            <p class="bs-muted">Loading captured screenshot frame...</p>
          }
        </div>

        <aside class="bs-card" data-testid="object-inspector" aria-label="Captured object details">
          <div class="bs-card-header">
            <h2 class="bs-card-title">Captured Object Inspector</h2>
            <span class="bs-badge">{{ store.capturedObjects().length }} items</span>
          </div>

          @if (store.capturedObjects().length > 0) {
            <div class="bs-row bs-mb-md">
              @for (obj of store.capturedObjects(); track obj.id; let idx = $index) {
                <button
                  type="button"
                  class="bs-btn bs-btn-sm"
                  [class.bs-btn-primary]="store.selectedOverlayObject()?.id === obj.id"
                  [attr.data-testid]="'inspector-pill-' + obj.id"
                  (click)="store.selectOverlayObject(obj.id)"
                >
                  #{{ idx + 1 }} {{ obj.label ?? obj.id }}
                </button>
              }
            </div>
          }

          @if (store.selectedOverlayObject(); as selectedObj) {
            <div class="bs-stack">
              <dl class="bs-kv-list">
                <dt>Object ID</dt>
                <dd data-testid="inspector-object-id">{{ selectedObj.id }}</dd>

                <dt>Target Kind</dt>
                <dd data-testid="inspector-object-kind">{{ selectedObj.kind }}</dd>

                @if (selectedObj.label) {
                  <dt>Label</dt>
                  <dd data-testid="inspector-object-label">{{ selectedObj.label }}</dd>
                }

                @if (selectedObj.tagName) {
                  <dt>Tag / Surface</dt>
                  <dd>{{ selectedObj.tagName }}</dd>
                }

                @if (selectedObj.selector) {
                  <dt>Selector</dt>
                  <dd data-testid="inspector-object-selector">{{ selectedObj.selector }}</dd>
                }

                @if (selectedObj.boundingBox; as box) {
                  <dt>Bounding Box</dt>
                  <dd>{{ box.x }}, {{ box.y }} ({{ box.width }}&times;{{ box.height }} px)</dd>
                }
              </dl>

              <div>
                <div class="bs-label bs-mb-sm">Captured DOM / Canvas / 3D Scene Attributes</div>
                <dl class="bs-kv-list" data-testid="inspector-attributes">
                  @for (pair of selectedObjectAttributes(); track pair.key) {
                    <dt>{{ pair.key }}</dt>
                    <dd>{{ pair.value }}</dd>
                  } @empty {
                    <dt>Attributes</dt>
                    <dd class="bs-muted">None recorded</dd>
                  }
                </dl>
              </div>

              @if (selectedObjectComputedStyles().length > 0) {
                <div>
                  <div class="bs-label bs-mb-sm">Computed CSS Styles</div>
                  <dl class="bs-kv-list" data-testid="inspector-computed-styles">
                    @for (pair of selectedObjectComputedStyles(); track pair.key) {
                      <dt>{{ pair.key }}</dt>
                      <dd class="bs-mono">{{ pair.value }}</dd>
                    }
                  </dl>
                </div>
              }

              @if (selectedObj.canvasContext; as canvasCtx) {
                <div>
                  <div class="bs-label bs-mb-sm">Canvas / WebGL Surface</div>
                  <dl class="bs-kv-list" data-testid="inspector-canvas-context">
                    <dt>Context Type</dt>
                    <dd class="bs-mono">{{ canvasCtx.contextType }}</dd>
                    <dt>Dimensions</dt>
                    <dd>{{ canvasCtx.width }}&times;{{ canvasCtx.height }} px</dd>
                    @if (canvasCtx.renderer) {
                      <dt>Renderer</dt>
                      <dd>{{ canvasCtx.renderer }}</dd>
                    }
                    <dt>Object Provider</dt>
                    <dd>{{ canvasCtx.hasObjectProvider ? 'Registered' : 'None' }}</dd>
                  </dl>
                </div>
              }
            </div>
          } @else {
            <p class="bs-muted">No individual DOM or canvas objects attached to this capture.</p>
          }
        </aside>
      </section>

      <!-- Accessible Tabbed Diagnostics Panel -->
      <section class="bs-card" aria-label="Telemetry and diagnostics">
        <div
          role="tablist"
          aria-label="Bug diagnostics tabs"
          class="bs-tablist"
          (keydown)="onTablistKeydown($event)"
        >
          @for (tab of tabDefinitions; track tab.id) {
            <button
              type="button"
              role="tab"
              class="bs-tab"
              [id]="'tab-' + tab.id"
              [attr.aria-selected]="store.activeInspectorTab() === tab.id"
              [attr.tabindex]="store.activeInspectorTab() === tab.id ? 0 : -1"
              [attr.data-testid]="'tab-' + tab.id"
              (click)="onSelectTab(tab.id, $event)"
            >
              {{ tab.label }}
            </button>
          }
        </div>

        <div
          role="tabpanel"
          [attr.aria-labelledby]="'tab-' + store.activeInspectorTab()"
          class="bs-tabpanel-body"
          data-testid="active-tabpanel"
        >
          @switch (store.activeInspectorTab()) {
            @case (tabs.Overview) {
              <div class="bs-grid-2">
                <div class="bs-stack">
                  <h3 class="bs-card-title">Report Summary</h3>
                  <p class="bs-m-0 bs-text-secondary">{{ bug.description }}</p>

                  <h3 class="bs-card-title bs-mt-sm">Environment Metadata</h3>
                  <dl class="bs-kv-list">
                    <dt>Type</dt>
                    <dd>
                      {{
                        bugReportType(bug) === reportTypes.Feature
                          ? 'Feature Request'
                          : 'Bug Report'
                      }}
                    </dd>
                    <dt>Source</dt>
                    <dd>{{ formatSourceLabel(bugReportSource(bug)) }}</dd>
                    @if (bug.reportTarget; as reportTarget) {
                      <dt>Target</dt>
                      <dd data-testid="overview-report-target">{{ reportTarget }}</dd>
                    }
                    <dt>Platform</dt>
                    <dd>{{ bug.environment.platform }}</dd>
                    <dt>App Version</dt>
                    <dd>{{ bug.environment.appVersion ?? 'n/a' }}</dd>
                    <dt>OS</dt>
                    <dd>
                      {{ bug.environment.osName ?? 'Unknown' }}
                      {{ bug.environment.osVersion ?? '' }}
                    </dd>
                    <dt>Viewport</dt>
                    <dd>
                      {{ bug.environment.viewportWidth ?? 0 }}&times;{{
                        bug.environment.viewportHeight ?? 0
                      }}
                      @ {{ bug.environment.devicePixelRatio ?? 1 }}x
                    </dd>
                    <dt>GPU Renderer</dt>
                    <dd>{{ bug.environment.gpuRenderer ?? 'n/a' }}</dd>
                    <dt>URL</dt>
                    <dd>{{ safeUrl(bug.environment.url ?? '') || 'n/a' }}</dd>
                  </dl>

                  @if (bug.environment.hostProfile; as hostProfile) {
                    <div class="bs-stack bs-gap-xs bs-mt-sm" data-testid="host-profile-card">
                      <h3 class="bs-card-title">Detected Host App Profile</h3>
                      <div class="bs-text-sm">{{ hostProfile.summary }}</div>
                      <div class="bs-cap-chip-row">
                        @for (cap of hostProfile.capabilities; track cap) {
                          <span class="bs-cap-chip">{{ cap }}</span>
                        }
                      </div>
                    </div>
                  }
                </div>

                <div class="bs-stack">
                  <h3 class="bs-card-title">Verified GCS Artifacts (Attachment Download)</h3>
                  @for (art of bug.artifacts; track art.artifactId) {
                    <div class="bs-log-item bs-row-between">
                      <div class="bs-stack bs-gap-2xs">
                        <strong class="bs-mono">{{ art.filename }}</strong>
                        <span class="bs-muted bs-text-xs">
                          {{ art.kind }} &bull; {{ art.mimeType }} &bull;
                          {{ bytesLabel(art.sizeBytes) }} &bull; sha256:{{
                            art.sha256.slice(0, 12)
                          }}&hellip;
                        </span>
                      </div>
                      <a
                        class="bs-btn bs-btn-sm"
                        [href]="store.getArtifactDownloadUrl(bug.id, art.artifactId)"
                        [attr.download]="art.filename"
                        [attr.data-testid]="'download-artifact-' + art.artifactId"
                      >
                        Download
                      </a>
                    </div>
                  } @empty {
                    <p class="bs-muted">No binary artifacts attached.</p>
                  }
                </div>
              </div>
            }

            @case (tabs.AppLogs) {
              <div class="bs-stack">
                <div class="bs-row-between">
                  <h3 class="bs-card-title">Captured Application &amp; Console Logs</h3>
                  <div class="bs-row">
                    <label class="bs-label" for="log-level-select">Level Filter</label>
                    <select
                      id="log-level-select"
                      class="bs-select bs-inline-auto"
                      data-testid="log-level-filter"
                      [ngModel]="store.logLevelFilter()"
                      (ngModelChange)="store.setLogLevelFilter($event)"
                    >
                      <option [value]="allOption">All Levels</option>
                      @for (lvl of logLevels; track lvl) {
                        <option [value]="lvl">{{ lvl }}</option>
                      }
                    </select>
                  </div>
                </div>

                <div class="bs-log-list" data-testid="app-logs-list">
                  @for (entry of store.filteredAppLogs(); track entry.timestamp + entry.message) {
                    <div class="bs-log-item bs-stack bs-gap-xs">
                      <div class="bs-row-between">
                        <div class="bs-row">
                          <span class="bs-badge" [class]="'bs-badge bs-badge-' + entry.level">
                            {{ entry.level }}
                          </span>
                          <strong class="bs-mono">{{ entry.source }}</strong>
                        </div>
                        <span class="bs-mono bs-muted bs-text-xs">
                          {{ entry.timestamp }}
                        </span>
                      </div>
                      <div>{{ entry.message }}</div>
                      @if (entry.stack) {
                        <pre tabindex="0" class="bs-code-block">{{ entry.stack }}</pre>
                      }
                    </div>
                  } @empty {
                    <p class="bs-muted">No log entries match the selected severity level.</p>
                  }
                </div>
              </div>
            }

            @case (tabs.Network) {
              <div class="bs-stack" data-testid="network-timeline">
                <div class="bs-row-between">
                  <h3 class="bs-card-title">Redacted Network Timeline</h3>
                  <span class="bs-badge bs-badge-ok">Auth &amp; Token Headers Redacted</span>
                </div>

                @for (
                  req of store.bugTelemetry()?.networkLogs ?? [];
                  track req.timestamp + req.url
                ) {
                  <div class="bs-log-item bs-stack bs-gap-xs">
                    <div class="bs-row-between">
                      <div class="bs-row">
                        <span class="bs-badge bs-badge-info">{{ req.method }}</span>
                        <code class="bs-break-all">{{ safeUrl(req.url) }}</code>
                      </div>
                      <div class="bs-row">
                        <span
                          class="bs-badge"
                          [class.bs-badge-error]="req.status >= 400"
                          [class.bs-badge-ok]="req.status >= 200 && req.status < 400"
                        >
                          HTTP {{ req.status }}
                        </span>
                        <span class="bs-mono bs-muted">{{ req.durationMs }} ms</span>
                      </div>
                    </div>

                    @if (req.errorMessage) {
                      <div class="bs-text-danger bs-text-sm">
                        {{ req.errorMessage }}
                      </div>
                    }

                    @if (req.requestHeaders) {
                      <dl class="bs-kv-list">
                        @for (hdr of toHeaderPairs(req.requestHeaders); track hdr.key) {
                          <dt>{{ hdr.key }}</dt>
                          <dd>{{ hdr.value }}</dd>
                        }
                      </dl>
                    }
                  </div>
                } @empty {
                  <p class="bs-muted">No network spans recorded.</p>
                }
              </div>
            }

            @case (tabs.Wasm) {
              @if (bug.wasmDiagnostics; as wasm) {
                <div class="bs-stack" data-testid="wasm-diagnostics-panel">
                  <div class="bs-grid-3">
                    <div class="bs-log-item">
                      <div class="bs-label">Total Linear Memory</div>
                      <div class="bs-stat-value">
                        {{ bytesLabel(wasm.totalMemoryBytes) }}
                      </div>
                    </div>
                    <div class="bs-log-item">
                      <div class="bs-label">Rust / WASM Panics</div>
                      <div class="bs-stat-value bs-text-danger">
                        {{ wasm.panicCount }}
                      </div>
                    </div>
                    <div class="bs-log-item">
                      <div class="bs-label">Loaded WASM Modules</div>
                      <div class="bs-stat-value">
                        {{ wasm.modules.length }}
                      </div>
                    </div>
                  </div>

                  <div class="bs-grid-2">
                    @for (mod of wasm.modules; track mod.name) {
                      <div class="bs-log-item bs-stack">
                        <div class="bs-row-between">
                          <strong class="bs-mono">{{ mod.name }}</strong>
                          <span class="bs-badge bs-badge-wasm">v{{ mod.version ?? '0.0.0' }}</span>
                        </div>
                        <dl class="bs-kv-list">
                          <dt>Linear Pages</dt>
                          <dd>{{ mod.memoryPages }} pages ({{ bytesLabel(mod.memoryBytes) }})</dd>
                          <dt>Func Table</dt>
                          <dd>{{ mod.tableLength ?? 0 }} slots</dd>
                          @if (mod.lastPanicLocation) {
                            <dt>Panic Location</dt>
                            <dd class="bs-text-warn">{{ mod.lastPanicLocation }}</dd>
                          }
                        </dl>
                        @if (mod.lastPanicMessage) {
                          <pre tabindex="0" class="bs-code-block">{{ mod.lastPanicMessage }}</pre>
                        }
                      </div>
                    }
                  </div>

                  @if (wasm.customState) {
                    <div>
                      <h4 class="bs-card-title bs-mb-sm">Registered WASM Custom State Snapshot</h4>
                      <dl class="bs-kv-list">
                        @for (entry of toCustomStatePairs(wasm.customState); track entry.key) {
                          <dt>{{ entry.key }}</dt>
                          <dd>{{ entry.value }}</dd>
                        }
                      </dl>
                    </div>
                  }
                </div>
              } @else {
                <p class="bs-muted">No WebAssembly runtime diagnostics attached to this report.</p>
              }
            }

            @case (tabs.Native) {
              @if (store.bugTelemetry()?.nativeDiagnostics; as nativeDiag) {
                <div class="bs-stack" data-testid="native-diagnostics-panel">
                  <dl class="bs-kv-list">
                    <dt>Host OS</dt>
                    <dd>{{ nativeDiag.osName }} ({{ nativeDiag.osVersion }})</dd>
                    <dt>wgpu Backend</dt>
                    <dd>{{ nativeDiag.gpuBackend }}</dd>
                    <dt>GPU Adapter</dt>
                    <dd>{{ nativeDiag.adapterName }}</dd>
                    @if (nativeDiag.exceptionCode) {
                      <dt>Exception Code</dt>
                      <dd class="bs-text-danger">{{ nativeDiag.exceptionCode }}</dd>
                    }
                    @if (nativeDiag.crashingThread) {
                      <dt>Crashing Thread</dt>
                      <dd>{{ nativeDiag.crashingThread }}</dd>
                    }
                  </dl>

                  @if (nativeDiag.minidumpArtifactId; as dmpId) {
                    <div>
                      <a
                        class="bs-btn bs-btn-sm"
                        [href]="store.getArtifactDownloadUrl(bug.id, dmpId)"
                        download
                      >
                        Download Windows MiniDump (.dmp)
                      </a>
                    </div>
                  }

                  <div>
                    <h4 class="bs-card-title bs-mb-sm">
                      Native Framebuffer &amp; wgpu Breadcrumbs
                    </h4>
                    <div class="bs-log-list">
                      @for (crumb of nativeDiag.breadcrumbs; track crumb) {
                        <div class="bs-log-item bs-mono">{{ crumb }}</div>
                      }
                    </div>
                  </div>
                </div>
              } @else {
                <p class="bs-muted">No native crash dump diagnostics attached.</p>
              }
            }

            @case (tabs.Comments) {
              <div class="bs-stack" data-testid="comments-panel">
                <div class="bs-log-list">
                  @for (cmt of store.bugComments(); track cmt.id) {
                    <div class="bs-log-item bs-stack bs-gap-xs">
                      <div class="bs-row-between">
                        <div class="bs-row">
                          <strong>{{ cmt.authorName }}</strong>
                          @if (cmt.authorType === authorTypes.Agent) {
                            <span class="bs-badge bs-badge-agent">MCP AI Agent</span>
                          } @else {
                            <span class="bs-badge">{{ cmt.authorType }}</span>
                          }
                        </div>
                        <span class="bs-mono bs-muted bs-text-xs">
                          {{ cmt.createdAt }}
                        </span>
                      </div>
                      <p class="bs-m-0">{{ cmt.body }}</p>
                    </div>
                  } @empty {
                    <p class="bs-muted">No triage notes or AI MCP annotations yet.</p>
                  }
                </div>

                @if (store.canCommentBugs()) {
                  <form class="bs-stack" (ngSubmit)="onCommentSubmit()">
                    <div class="bs-field">
                      <label class="bs-label" for="new-comment-body">
                        Add Triage Comment / Engineering Note
                      </label>
                      <textarea
                        id="new-comment-body"
                        name="commentBody"
                        class="bs-textarea"
                        data-testid="comment-input"
                        placeholder="Document reproduction findings or fix PR..."
                        [ngModel]="draftComment()"
                        (ngModelChange)="draftComment.set($event)"
                        (keydown)="onCommentKeydown($event)"
                      ></textarea>
                    </div>
                    <div class="bs-row bs-gap-md">
                      <button
                        type="submit"
                        class="bs-btn bs-btn-primary w-full sm:w-auto"
                        data-testid="comment-submit-btn"
                        [disabled]="store.commentSubmitting() || !draftComment().trim()"
                      >
                        Post Triage Comment
                      </button>
                      <span class="bs-kbd-hint">
                        <kbd class="bs-kbd">Ctrl+Enter</kbd> to post
                      </span>
                    </div>
                  </form>
                }
              </div>
            }
          }
        </div>
      </section>
    } @else {
      <section class="bs-card bs-stack">
        <h1 class="bs-page-title">Bug Report</h1>
        <p class="bs-muted bs-m-0">Select a bug report from the queue to inspect live telemetry.</p>
        <div>
          <a [routerLink]="['/', routes.Bugs]" class="bs-btn bs-btn-sm">Return to Bug Queue</a>
        </div>
      </section>
    }
  `,
})
export class BugDetailPageComponent implements OnInit {
  readonly store = inject(AdminStore);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  readonly routes = AdminRoute;
  readonly tabs = InspectorTab;
  readonly reportTypes = ReportType;
  readonly reportSources = ReportSource;
  readonly allOption = FilterAllOption.All;
  readonly authorTypes = CommentAuthorType;
  readonly draftComment = signal<string>('');

  readonly priorities: readonly BugPriority[] = BUG_PRIORITY_ORDER;

  readonly statuses: readonly BugStatus[] = [
    BugStatus.Open,
    BugStatus.InProgress,
    BugStatus.Resolved,
    BugStatus.Closed,
    BugStatus.WontFix,
  ];

  readonly logLevels: readonly LogLevel[] = [
    LogLevel.Trace,
    LogLevel.Debug,
    LogLevel.Info,
    LogLevel.Warn,
    LogLevel.Error,
    LogLevel.Fatal,
  ];

  readonly tabDefinitions: ReadonlyArray<{ id: InspectorTab; label: string }> = [
    { id: InspectorTab.Overview, label: 'Overview & Env' },
    { id: InspectorTab.AppLogs, label: 'App Logs' },
    { id: InspectorTab.Network, label: 'Network' },
    { id: InspectorTab.Wasm, label: 'WASM Diagnostics' },
    { id: InspectorTab.Native, label: 'Native Diagnostics' },
    { id: InspectorTab.Comments, label: 'Comments & AI Notes' },
  ];

  readonly selectedObjectAttributes = computed<KeyValuePair[]>(() => {
    const obj = this.store.selectedOverlayObject();
    if (!obj) {
      return [];
    }
    const sanitized = sanitizeAttributes(obj.attributes);
    return Object.entries(sanitized).map(([key, value]) => ({
      key,
      value: String(value),
    }));
  });

  readonly selectedObjectComputedStyles = computed<KeyValuePair[]>(() => {
    const styles = this.store.selectedOverlayObject()?.computedStyles;
    if (!styles) {
      return [];
    }
    return Object.entries(styles).map(([key, value]) => ({ key, value }));
  });

  readonly imageArtifacts = computed<ArtifactRef[]>(() => {
    const bug = this.store.selectedBug();
    if (!bug) {
      return [];
    }
    const allowed = new Set<string>([
      ArtifactMimeType.Png,
      ArtifactMimeType.Jpeg,
      ArtifactMimeType.Webp,
    ]);
    return bug.artifacts.filter((art) => art.verified && allowed.has(art.mimeType));
  });

  readonly selectedImageId = linkedSignal<ArtifactRef[], string | null>({
    source: () => this.imageArtifacts(),
    computation: (images) => {
      const primary = images.find((art) => art.kind === ArtifactKind.Screenshot);
      return primary?.artifactId ?? images[0]?.artifactId ?? null;
    },
  });

  readonly activeImageArtifact = computed<ArtifactRef | null>(() => {
    const images = this.imageArtifacts();
    const id = this.selectedImageId();
    if (!id) {
      return images[0] ?? null;
    }
    return images.find((art) => art.artifactId === id) ?? images[0] ?? null;
  });

  readonly isViewingPrimaryScreenshot = computed<boolean>(() => {
    const active = this.activeImageArtifact();
    if (!active) {
      return Boolean(this.store.bugTelemetry()?.screenshotDataUrl);
    }
    return active.kind === ArtifactKind.Screenshot;
  });

  readonly activeImageUrl = computed<string>(() => {
    const bug = this.store.selectedBug();
    const telemetry = this.store.bugTelemetry();
    const active = this.activeImageArtifact();
    if (!bug || !telemetry) {
      return '';
    }
    if (!active) {
      return telemetry.screenshotDataUrl;
    }
    if (
      active.kind === ArtifactKind.Screenshot &&
      telemetry.screenshotDataUrl.startsWith('data:')
    ) {
      return telemetry.screenshotDataUrl;
    }
    return this.store.getArtifactDownloadUrl(bug.id, active.artifactId);
  });

  readonly imageLoadError = signal<boolean>(false);
  private readonly loadedNaturalWidth = signal<number>(0);
  private readonly loadedNaturalHeight = signal<number>(0);

  constructor() {
    effect(() => {
      this.activeImageUrl();
      this.imageLoadError.set(false);
    });
  }

  selectImageArtifact(artifactId: string): void {
    this.selectedImageId.set(artifactId);
  }

  thumbnailUrlFor(bugId: string, art: ArtifactRef, primaryTelemetryUrl: string): string {
    if (art.kind === ArtifactKind.Screenshot && primaryTelemetryUrl.startsWith('data:')) {
      return primaryTelemetryUrl;
    }
    return this.store.getArtifactDownloadUrl(bugId, art.artifactId);
  }

  activeImageAlt(bug: BugReport): string {
    const active = this.activeImageArtifact();
    if (active && active.kind !== ArtifactKind.Screenshot) {
      return `Attached image ${active.filename} for ${bug.title}`;
    }
    return `Captured application frame for ${bug.title}`;
  }

  onPreviewImageLoad(event: Event): void {
    const img = event.target as HTMLImageElement | null;
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      this.loadedNaturalWidth.set(img.naturalWidth);
      this.loadedNaturalHeight.set(img.naturalHeight);
    }
  }

  onPreviewImageError(): void {
    this.imageLoadError.set(true);
  }

  effectiveStageWidth(telemetry: { screenshotWidth: number }): number {
    return telemetry.screenshotWidth > 0 ? telemetry.screenshotWidth : this.loadedNaturalWidth();
  }

  effectiveStageHeight(telemetry: { screenshotHeight: number }): number {
    return telemetry.screenshotHeight > 0 ? telemetry.screenshotHeight : this.loadedNaturalHeight();
  }

  bugPriority(bug: BugReport): BugPriority {
    return resolveBugPriority(bug.priority, bug.severity);
  }

  bugReportType(bug: BugReport): ReportType {
    return resolveReportType(bug.reportType);
  }

  bugReportSource(bug: BugReport): ReportSource {
    return resolveReportSource(bug.reportSource);
  }

  formatSourceLabel(source: ReportSource): string {
    switch (source) {
      case ReportSource.AdminApp:
        return 'Admin App';
      case ReportSource.NativeSdk:
        return 'Native SDK';
      case ReportSource.Api:
        return 'API';
      case ReportSource.Widget:
      default:
        return 'Widget';
    }
  }

  priorityOptionLabel(prio: BugPriority, reportType: ReportType = ReportType.Bug): string {
    const meta = getPriorityMeta(prio, reportType);
    return `${meta.code} · ${meta.label}`;
  }

  priorityDescription(prio: BugPriority, reportType: ReportType = ReportType.Bug): string {
    return getPriorityMeta(prio, reportType).description;
  }

  ngOnInit(): void {
    const sub = this.route.paramMap.subscribe((params) => {
      const id = params.get('id');
      if (id) {
        void this.store.openBugDetail(id);
      } else if (!this.store.selectedBugId() && this.store.allBugs()[0]) {
        void this.store.openBugDetail(this.store.allBugs()[0].id);
      }
    });
    this.destroyRef.onDestroy(() => sub.unsubscribe());
  }

  maskEmail(email: string): string {
    return maskEmailAddress(email);
  }

  bytesLabel(bytes: number): string {
    return formatBytes(bytes);
  }

  safeUrl(url: string): string {
    return redactUrl(url);
  }

  toHeaderPairs(headers: Record<string, string>): KeyValuePair[] {
    const clean = redactHeaders(headers);
    return Object.entries(clean).map(([key, value]) => ({ key, value }));
  }

  toCustomStatePairs(state: Record<string, string | number | boolean | null>): KeyValuePair[] {
    const clean = sanitizeAttributes(state);
    return Object.entries(clean).map(([key, value]) => ({ key, value: String(value) }));
  }

  toPercentRect(
    box: BoundingBox | undefined,
    stageWidth: number,
    stageHeight: number,
  ): OverlayRectPercent {
    if (!box || stageWidth <= 0 || stageHeight <= 0) {
      return { left: 0, top: 0, width: 0, height: 0 };
    }
    const clamp = (val: number): number => Math.max(0, Math.min(100, val));
    return {
      left: clamp((box.x / stageWidth) * 100),
      top: clamp((box.y / stageHeight) * 100),
      width: clamp((box.width / stageWidth) * 100),
      height: clamp((box.height / stageHeight) * 100),
    };
  }

  onSelectTab(tabId: InspectorTab, event: Event): void {
    this.store.setInspectorTab(tabId);
    const el = event.currentTarget as HTMLElement | null;
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  onTablistKeydown(event: KeyboardEvent): void {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(event.key)) {
      return;
    }
    const currentIndex = this.tabDefinitions.findIndex(
      (tab) => tab.id === this.store.activeInspectorTab(),
    );
    if (currentIndex < 0) {
      return;
    }
    event.preventDefault();
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % this.tabDefinitions.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + this.tabDefinitions.length) % this.tabDefinitions.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = this.tabDefinitions.length - 1;
    }
    const nextTab = this.tabDefinitions[nextIndex];
    if (!nextTab) {
      return;
    }
    this.store.setInspectorTab(nextTab.id);
    const tablist = event.currentTarget as HTMLElement | null;
    const targetBtn = tablist?.querySelector<HTMLButtonElement>(`#tab-${nextTab.id}`);
    targetBtn?.focus();
    targetBtn?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  async onPriorityChange(bugId: string, priority: BugPriority): Promise<void> {
    await this.store.triageBug(bugId, { priority });
  }

  async onStatusChange(bugId: string, status: BugStatus): Promise<void> {
    await this.store.triageBug(bugId, { status });
  }

  onCommentKeydown(event: KeyboardEvent): void {
    if (isModEnter(event) && !this.store.commentSubmitting() && this.draftComment().trim()) {
      event.preventDefault();
      void this.onCommentSubmit();
    }
  }

  async onCommentSubmit(): Promise<void> {
    const text = this.draftComment();
    if (!text.trim()) {
      return;
    }
    await this.store.submitComment(text);
    this.draftComment.set('');
  }
}
