import {
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  BUG_PRIORITY_ORDER,
  BugPlatform,
  BugPriority,
  type BugReport,
  getPriorityMeta,
  PriorityShape,
  type Project,
  ReportType,
} from '@bug-smasher/shared/core';
import {
  type AttachedImageInput,
  MAX_ATTACHED_IMAGES,
  validateAttachedImage,
} from '@bug-smasher/web-sdk';
import { AdminStore } from '../../application/admin.store';
import { isModEnter, isPlainEnter } from '../keyboard-shortcuts';

async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (): void => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error('Failed to read file bytes'));
      }
    };
    reader.onerror = (): void => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsArrayBuffer(file);
  });
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

@Component({
  selector: 'bs-create-report-dialog',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog
      #dialogEl
      class="bs-dialog bs-dialog-wide"
      closedby="any"
      aria-labelledby="adhoc-report-title"
      data-testid="create-report-dialog"
      (click)="onBackdropClick($event)"
      (paste)="onPaste($event)"
      (dragenter)="onDragEnter($event)"
      (dragover)="onDragOver($event)"
      (dragleave)="onDragLeave()"
      (drop)="onDrop($event)"
    >
      <div class="bs-row-between bs-mb-sm">
        <div class="bs-stack bs-gap-2xs">
          <div class="bs-row">
            <h2 id="adhoc-report-title" class="bs-page-title bs-title-md">
              {{ reportType() === reportTypes.Feature ? 'New Feature Request' : 'New Bug Report' }}
            </h2>
            <span class="bs-badge bs-badge-source" data-testid="adhoc-source-badge">
              Admin App &bull; Direct
            </span>
          </div>
          <p class="bs-page-subtitle bs-m-0 bs-text-xs">
            Created directly inside Bug Smasher (separate from live-captured widget reports).
          </p>
        </div>
        <button
          type="button"
          class="bs-btn bs-btn-sm"
          aria-label="Close new report dialog"
          (click)="close()"
        >
          &times;
        </button>
      </div>

      <form class="bs-stack" (ngSubmit)="onSubmit()" (keydown)="onFormKeydown($event)">
        <!-- Report Type Toggle (Bug | Feature) -->
        <div
          class="bs-type-toggle"
          role="radiogroup"
          aria-label="Report type"
          (keydown)="onTypeKeydown($event)"
        >
          <button
            type="button"
            role="radio"
            class="bs-type-btn"
            data-type="bug"
            data-testid="adhoc-type-bug"
            [attr.aria-checked]="reportType() === reportTypes.Bug"
            [attr.tabindex]="reportType() === reportTypes.Bug ? 0 : -1"
            (click)="setReportType(reportTypes.Bug)"
          >
            Bug Report
          </button>
          <button
            type="button"
            role="radio"
            class="bs-type-btn"
            data-type="feature"
            data-testid="adhoc-type-feature"
            [attr.aria-checked]="reportType() === reportTypes.Feature"
            [attr.tabindex]="reportType() === reportTypes.Feature ? 0 : -1"
            (click)="setReportType(reportTypes.Feature)"
          >
            Feature Request
          </button>
        </div>

        <!-- Project Selector (only user's allowed projects) -->
        <div class="bs-field">
          <label class="bs-label" for="adhoc-project">Project</label>
          <select
            id="adhoc-project"
            name="projectId"
            class="bs-select"
            required
            data-testid="adhoc-project-select"
            [ngModel]="projectId()"
            (ngModelChange)="onProjectChange($event)"
          >
            @for (proj of store.projects(); track proj.id) {
              <option [value]="proj.id">{{ proj.name }} ({{ proj.platform }})</option>
            }
          </select>
        </div>

        <!-- Project-Aware Target Selector (rendered strictly from selected project's targets) -->
        @if (availableTargets().length > 0) {
          <div class="bs-field" data-testid="adhoc-target-field">
            <label class="bs-label" for="adhoc-target">Target</label>
            <select
              id="adhoc-target"
              name="reportTarget"
              class="bs-select"
              data-testid="adhoc-target-select"
              [ngModel]="reportTarget()"
              (ngModelChange)="reportTarget.set($event)"
            >
              <option value="">General / Unspecified</option>
              @for (target of availableTargets(); track target) {
                <option [value]="target">{{ target }}</option>
              }
            </select>
          </div>
        } @else {
          <p class="bs-muted bs-m-0 bs-text-xs" data-testid="adhoc-target-empty-hint">
            No targets configured for this project yet &mdash; add targets in Projects.
          </p>
        }

        <!-- Prominent Type-Aware P1–P5 Priority Buttons (no visible heading!) -->
        <div class="bs-field bs-gap-xs">
          <div class="bs-priority-picker" role="radiogroup" aria-label="Priority level">
            @for (prio of priorities; track prio) {
              @let meta = priorityMetaFor(prio);
              <button
                type="button"
                role="radio"
                class="bs-priority-choice"
                [attr.data-priority]="prio"
                [attr.data-testid]="'adhoc-priority-' + prio"
                [attr.aria-checked]="priority() === prio"
                [attr.aria-label]="meta.code + ' ' + meta.label + ': ' + meta.description"
                [attr.tabindex]="priority() === prio ? 0 : -1"
                (click)="priority.set(prio)"
                (keydown)="onPriorityKeydown($event, prio)"
              >
                <svg
                  class="bs-priority-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  @switch (meta.shape) {
                    @case (shapes.Octagon) {
                      <polygon
                        points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86"
                      />
                      <path d="M12 8v4" />
                      <path d="M12 16h.01" />
                    }
                    @case (shapes.Triangle) {
                      <polygon points="12 3 22 20 2 20" />
                      <path d="M12 9v4" />
                      <path d="M12 17h.01" />
                    }
                    @case (shapes.Diamond) {
                      <polygon points="12 2 22 12 12 22 2 12" />
                      <path d="M8 12h8" />
                    }
                    @case (shapes.Circle) {
                      <circle cx="12" cy="12" r="9" />
                      <path d="m8.5 11.5 3.5 3.5 3.5-3.5" />
                    }
                    @case (shapes.Square) {
                      <rect x="4" y="4" width="16" height="16" rx="2" />
                      <path d="M12 9v6" />
                      <path d="M9 12h6" />
                    }
                  }
                </svg>
                <strong class="bs-priority-code">{{ meta.code }}</strong>
                <span class="bs-priority-choice-name">{{ meta.shortLabel }}</span>
              </button>
            }
          </div>
          <div
            class="bs-priority-callout"
            [attr.data-priority]="priority()"
            role="note"
            aria-live="polite"
          >
            <strong
              >{{ activePriorityMeta().code }} &middot; {{ activePriorityMeta().label }}:</strong
            >
            {{ activePriorityMeta().description }}
          </div>
        </div>

        <!-- Title (plain Enter blocked; Ctrl/Cmd+Enter submits) -->
        <div class="bs-field">
          <label class="bs-label" for="adhoc-title">Title</label>
          <input
            #titleInput
            id="adhoc-title"
            name="title"
            type="text"
            required
            autocomplete="off"
            class="bs-input bs-input-prominent"
            data-testid="adhoc-title-input"
            [placeholder]="
              reportType() === reportTypes.Feature
                ? 'Summarize the feature or improvement'
                : 'Briefly summarize the issue'
            "
            [ngModel]="title()"
            (ngModelChange)="onTitleChange($event)"
            (keydown)="onTitleKeydown($event)"
            [attr.aria-invalid]="titleError() ? 'true' : null"
          />
          @if (titleError()) {
            <span class="bs-text-danger bs-text-xs" role="alert">
              Please enter a title before submitting.
            </span>
          }
        </div>

        <!-- Description (Ctrl/Cmd+Enter submits) -->
        <div class="bs-field">
          <label class="bs-label" for="adhoc-description">Description</label>
          <textarea
            id="adhoc-description"
            name="description"
            class="bs-textarea"
            data-testid="adhoc-description-input"
            [placeholder]="
              reportType() === reportTypes.Feature
                ? 'Why is this valuable? Describe desired behavior or workflow'
                : 'Steps to reproduce, expected vs actual behavior'
            "
            [ngModel]="description()"
            (ngModelChange)="description.set($event)"
          ></textarea>
        </div>

        <!-- Compact Image Attachments (paste, drop, or browse) -->
        <div class="bs-stack bs-gap-xs">
          <button
            type="button"
            class="bs-attach-bar"
            [attr.data-drag-active]="dragActive()"
            data-testid="adhoc-image-dropzone"
            (click)="fileInput.click()"
          >
            <span>
              Add images (paste, drag &amp; drop, or browse &middot; max {{ maxImages }})
            </span>
          </button>
          <input
            #fileInput
            type="file"
            class="bs-sr-only"
            tabindex="-1"
            aria-hidden="true"
            accept="image/png,image/jpeg,image/webp"
            multiple
            (change)="onFilesSelected($event)"
          />
          @if (attachmentError(); as attErr) {
            <span class="bs-text-danger bs-text-xs" role="alert">{{ attErr }}</span>
          }
          @if (attachments().length > 0) {
            <div class="bs-attach-chip-list" data-testid="adhoc-attachments-list">
              @for (img of attachments(); track img.filename + $index; let idx = $index) {
                <div class="bs-attach-chip">
                  <span class="bs-attach-chip-meta">
                    <span class="bs-item-kind-pill">IMG</span>
                    <span class="bs-attach-chip-name">{{ img.filename }}</span>
                    <span class="bs-muted bs-text-xs">{{ formatSize(img.bytes.byteLength) }}</span>
                  </span>
                  <button
                    type="button"
                    class="bs-chip-dismiss"
                    [attr.aria-label]="'Remove image ' + img.filename"
                    (click)="removeAttachment(idx)"
                  >
                    &times;
                  </button>
                </div>
              }
            </div>
          }
        </div>

        <!-- Compact Optional Tags -->
        <div class="bs-field">
          <label class="bs-label" for="adhoc-tags">Tags (optional, comma-separated)</label>
          <input
            id="adhoc-tags"
            name="tags"
            type="text"
            autocomplete="off"
            spellcheck="false"
            class="bs-input"
            placeholder="ux, mobile, backlog"
            data-testid="adhoc-tags-input"
            [ngModel]="tagsText()"
            (ngModelChange)="tagsText.set($event)"
            (keydown)="onTitleKeydown($event)"
          />
        </div>

        @if (store.reportCreateError(); as err) {
          <div class="bs-banner bs-banner-danger" role="alert">
            <span>{{ err }}</span>
          </div>
        }

        <div class="bs-row-between bs-mt-xs">
          <span class="bs-kbd-hint">
            <kbd class="bs-kbd">Ctrl+Enter</kbd> submit &middot;
            <kbd class="bs-kbd">Esc</kbd> cancel
          </span>
          <div class="bs-row">
            <button type="button" class="bs-btn" (click)="close()">Cancel</button>
            <button
              type="submit"
              class="bs-btn bs-btn-primary"
              data-testid="adhoc-submit-btn"
              [disabled]="store.reportCreateBusy() || !projectId()"
            >
              {{
                store.reportCreateBusy()
                  ? 'Creating...'
                  : reportType() === reportTypes.Feature
                    ? 'Create Feature Request'
                    : 'Create Bug Report'
              }}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  `,
})
export class CreateReportDialogComponent {
  readonly store = inject(AdminStore);
  readonly created = output<BugReport>();

  private readonly dialogRef = viewChild<ElementRef<HTMLDialogElement>>('dialogEl');
  private readonly titleRef = viewChild<ElementRef<HTMLInputElement>>('titleInput');

  readonly reportTypes = ReportType;
  readonly priorities = BUG_PRIORITY_ORDER;
  readonly shapes = PriorityShape;
  readonly maxImages = MAX_ATTACHED_IMAGES;

  readonly reportType = signal<ReportType>(ReportType.Bug);
  readonly projectId = signal<string>('');
  readonly reportTarget = signal<string>('');
  readonly priority = signal<BugPriority>(BugPriority.P3);
  readonly title = signal<string>('');
  readonly description = signal<string>('');
  readonly tagsText = signal<string>('');
  readonly attachments = signal<AttachedImageInput[]>([]);
  readonly attachmentError = signal<string | null>(null);
  readonly titleError = signal<boolean>(false);
  readonly dragActive = signal<boolean>(false);
  private dragDepth = 0;

  readonly selectedProject = computed<Project | null>(
    () => this.store.projects().find((p) => p.id === this.projectId()) ?? null,
  );

  readonly availableTargets = computed<readonly string[]>(
    () => this.selectedProject()?.targets ?? [],
  );

  readonly activePriorityMeta = computed(() => getPriorityMeta(this.priority(), this.reportType()));

  priorityMetaFor(prio: BugPriority) {
    return getPriorityMeta(prio, this.reportType());
  }

  formatSize(bytes: number): string {
    return formatByteSize(bytes);
  }

  open(defaultProjectId?: string): void {
    const projects = this.store.projects();
    const chosen =
      (defaultProjectId && projects.some((p) => p.id === defaultProjectId)
        ? defaultProjectId
        : undefined) ??
      this.store.activeProject()?.id ??
      projects[0]?.id ??
      '';
    this.projectId.set(chosen);
    this.reportTarget.set('');
    this.reportType.set(ReportType.Bug);
    this.priority.set(BugPriority.P3);
    this.title.set('');
    this.description.set('');
    this.tagsText.set('');
    this.attachments.set([]);
    this.attachmentError.set(null);
    this.titleError.set(false);
    this.dragActive.set(false);
    this.dragDepth = 0;
    this.store.reportCreateError.set(null);

    const dlg = this.dialogRef()?.nativeElement;
    if (dlg && !dlg.open) {
      dlg.showModal();
    }
    this.titleRef()?.nativeElement.focus();
  }

  close(): void {
    const dlg = this.dialogRef()?.nativeElement;
    if (dlg?.open) {
      dlg.close();
    }
    this.dragActive.set(false);
    this.dragDepth = 0;
  }

  setReportType(type: ReportType): void {
    this.reportType.set(type);
  }

  onProjectChange(id: string): void {
    this.projectId.set(id);
    const nextTargets = this.store.projects().find((p) => p.id === id)?.targets ?? [];
    if (!nextTargets.includes(this.reportTarget())) {
      this.reportTarget.set('');
    }
  }

  onTitleChange(val: string): void {
    this.title.set(val);
    if (val.trim().length > 0) {
      this.titleError.set(false);
    }
  }

  onBackdropClick(event: MouseEvent): void {
    const dlg = this.dialogRef()?.nativeElement;
    if (dlg && event.target === dlg && dlg.open) {
      this.close();
    }
  }

  onTitleKeydown(event: KeyboardEvent): void {
    // Safeguard: plain Enter inside Title/Tags does nothing; only Ctrl/Cmd+Enter submits.
    if (isPlainEnter(event)) {
      event.preventDefault();
    }
  }

  onFormKeydown(event: KeyboardEvent): void {
    if (isModEnter(event) && !this.store.reportCreateBusy()) {
      event.preventDefault();
      void this.onSubmit();
    }
  }

  onTypeKeydown(event: KeyboardEvent): void {
    if (
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight' ||
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown'
    ) {
      event.preventDefault();
      this.reportType.update((t) => (t === ReportType.Bug ? ReportType.Feature : ReportType.Bug));
    }
  }

  onPriorityKeydown(event: KeyboardEvent, current: BugPriority): void {
    const idx = this.priorities.indexOf(current);
    let nextIdx = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIdx = (idx + 1) % this.priorities.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIdx = (idx - 1 + this.priorities.length) % this.priorities.length;
    } else if (event.key === 'Home') {
      nextIdx = 0;
    } else if (event.key === 'End') {
      nextIdx = this.priorities.length - 1;
    }
    if (nextIdx >= 0) {
      event.preventDefault();
      const next = this.priorities[nextIdx];
      if (next) {
        this.priority.set(next);
        const btn = this.dialogRef()?.nativeElement.querySelector<HTMLButtonElement>(
          `[data-testid="adhoc-priority-${next}"]`,
        );
        btn?.focus();
      }
    }
  }

  onPaste(event: ClipboardEvent): void {
    const dt = event.clipboardData;
    if (!dt) {
      return;
    }
    const files: File[] = [];
    for (const item of Array.from(dt.items ?? [])) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) {
          files.push(f);
        }
      }
    }
    if (files.length > 0) {
      event.preventDefault();
      void this.ingestFiles(files);
    }
  }

  onDragEnter(event: DragEvent): void {
    if (!event.dataTransfer?.types?.includes('Files')) {
      return;
    }
    event.preventDefault();
    this.dragDepth += 1;
    this.dragActive.set(true);
  }

  onDragOver(event: DragEvent): void {
    if (!event.dataTransfer?.types?.includes('Files')) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    this.dragActive.set(true);
  }

  onDragLeave(): void {
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0) {
      this.dragActive.set(false);
    }
  }

  onDrop(event: DragEvent): void {
    const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
    if (files.length === 0) {
      return;
    }
    event.preventDefault();
    this.dragDepth = 0;
    this.dragActive.set(false);
    void this.ingestFiles(files);
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement | null;
    const files = input?.files ? Array.from(input.files) : [];
    if (input) {
      input.value = '';
    }
    void this.ingestFiles(files);
  }

  removeAttachment(index: number): void {
    this.attachments.update((list) => list.filter((_item, idx) => idx !== index));
  }

  private async ingestFiles(files: readonly File[]): Promise<void> {
    this.attachmentError.set(null);
    const current = [...this.attachments()];
    for (const file of files) {
      if (current.length >= MAX_ATTACHED_IMAGES) {
        this.attachmentError.set(`Maximum of ${MAX_ATTACHED_IMAGES} images allowed.`);
        break;
      }
      try {
        const bytes = await readFileBytes(file);
        const result = validateAttachedImage(
          bytes,
          file.type || undefined,
          file.name || undefined,
          current.length + 1,
        );
        if (!result.ok || !result.image) {
          this.attachmentError.set(result.error ?? 'Unsupported image file.');
          continue;
        }
        current.push(result.image);
      } catch {
        this.attachmentError.set(`Could not read ${file.name || 'image file'}.`);
      }
    }
    this.attachments.set(current);
  }

  async onSubmit(): Promise<void> {
    const trimmedTitle = this.title().trim();
    if (!trimmedTitle) {
      this.titleError.set(true);
      this.titleRef()?.nativeElement.focus();
      return;
    }
    const projectId = this.projectId();
    const project = this.store.projects().find((p) => p.id === projectId);
    const tags = this.tagsText()
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0)
      .slice(0, 32);

    const selectedTarget = this.reportTarget().trim();
    const created = await this.store.createAdHocReport({
      projectId,
      reportType: this.reportType(),
      ...(selectedTarget ? { reportTarget: selectedTarget } : {}),
      title: trimmedTitle,
      description: this.description().trim(),
      priority: this.priority(),
      platform: project?.platform ?? BugPlatform.Web,
      tags,
      attachments: this.attachments(),
    });
    if (created) {
      this.created.emit(created);
      this.close();
    }
  }
}
