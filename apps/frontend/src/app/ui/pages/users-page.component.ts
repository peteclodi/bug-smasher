import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { type UserRecord, UserRole, UserStatus } from '@bug-smasher/shared/core';
import { AdminStore } from '../../application/admin.store';
import { maskEmailAddress } from '../../domain/view-models';
import {
  HlmAlertDirective,
  HlmAlertVariant,
  HlmBadgeDirective,
  HlmBadgeVariant,
  HlmButtonDirective,
  HlmButtonSize,
  HlmButtonVariant,
  HlmInputDirective,
} from '../helm';
import { isModEnter } from '../keyboard-shortcuts';

export enum UsersPageTab {
  Pending = 'pending',
  Members = 'members',
  PreApprove = 'pre_approve',
}

interface PendingSelection {
  role: UserRole;
  scope: string;
}

interface UsersTabDefinition {
  id: UsersPageTab;
  label: string;
}

@Component({
  selector: 'bs-users-page',
  imports: [
    FormsModule,
    HlmButtonDirective,
    HlmBadgeDirective,
    HlmInputDirective,
    HlmAlertDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'bs-page-stack',
  },
  template: `
    <header class="bs-page-header">
      <div class="bs-page-heading-group">
        <h1 class="bs-page-title">Users &amp; Roles</h1>
        <p class="bs-page-subtitle">
          Approve access requests, pre-authorize team members, and assign Admin, Triager, or Viewer
          permissions.
        </p>
      </div>
      <button
        hlmBtn
        type="button"
        [variant]="buttonVariants.Outline"
        [size]="buttonSizes.Sm"
        data-testid="refresh-users-btn"
        [disabled]="store.usersBusy()"
        (click)="onRefresh()"
      >
        Refresh
      </button>
    </header>

    @if (store.usersNotice(); as notice) {
      <div hlmAlert [variant]="alertVariants.Default" role="status" data-testid="users-notice">
        <span>{{ notice }}</span>
      </div>
    }

    @if (store.usersError(); as err) {
      <div hlmAlert [variant]="alertVariants.Destructive" role="alert" data-testid="users-error">
        <span>{{ err }}</span>
      </div>
    }

    <div class="bs-tabbed-shell">
      <div
        role="tablist"
        aria-label="User management sections"
        class="bs-tablist bs-page-tablist"
        data-testid="users-tablist"
        (keydown)="onPageTabKeydown($event)"
      >
        @for (tab of pageTabs(); track tab.id) {
          <button
            type="button"
            role="tab"
            class="bs-tab bs-page-tab"
            [id]="'users-tab-' + tab.id"
            [attr.aria-selected]="activeTab() === tab.id"
            [attr.tabindex]="activeTab() === tab.id ? 0 : -1"
            [attr.data-testid]="'users-tab-' + tab.id"
            (click)="onSelectPageTab(tab.id, $event)"
          >
            <span>{{ tab.label }}</span>
            @if (tab.id === usersTabs.Pending) {
              <span
                hlmBadge
                class="bs-tab-count"
                data-testid="users-pending-tab-badge"
                [variant]="
                  store.pendingRequestCount() > 0 ? badgeVariants.Warn : badgeVariants.Secondary
                "
              >
                {{ store.pendingRequestCount() }}
              </span>
            } @else if (tab.id === usersTabs.Members) {
              <span
                hlmBadge
                class="bs-tab-count"
                data-testid="users-members-tab-badge"
                [variant]="badgeVariants.Secondary"
              >
                {{ store.managedUsers().length }}
              </span>
            }
          </button>
        }
      </div>

      <div
        role="tabpanel"
        [attr.aria-labelledby]="'users-tab-' + activeTab()"
        class="bs-tabpanel-body bs-page-tabpanel"
        data-testid="users-tabpanel"
      >
        @switch (activeTab()) {
          @case (usersTabs.Pending) {
            <!-- Pending Access Requests -->
            <section
              class="bs-card bs-stack"
              aria-labelledby="pending-requests-heading"
              data-testid="pending-requests-section"
            >
              <div class="bs-card-header bs-mb-0">
                <div class="bs-row">
                  <h2 id="pending-requests-heading" class="bs-card-title">
                    Pending Access Requests
                  </h2>
                  <span
                    hlmBadge
                    [variant]="
                      store.pendingRequestCount() > 0 ? badgeVariants.Warn : badgeVariants.Secondary
                    "
                  >
                    {{ store.pendingRequestCount() }} pending
                  </span>
                </div>
              </div>

              @if (store.pendingUsers().length === 0) {
                <p class="bs-muted bs-m-0 bs-text-sm">
                  No pending access requests. New users appear here automatically after their first
                  sign-in attempt.
                </p>
              } @else {
                <div class="bs-stack">
                  @for (req of store.pendingUsers(); track req.id) {
                    <article
                      class="bs-log-item flex flex-wrap items-center justify-between gap-3"
                      [attr.data-testid]="'pending-user-row-' + req.id"
                    >
                      <div class="min-w-0">
                        <div class="flex flex-wrap items-center gap-2">
                          <strong class="text-sm">{{ req.displayName }}</strong>
                          <span hlmBadge [variant]="badgeVariants.Warn">pending</span>
                          @if ((req.attemptCount ?? 1) > 1) {
                            <span hlmBadge [variant]="badgeVariants.Secondary">
                              {{ req.attemptCount }} attempts
                            </span>
                          }
                        </div>
                        <div class="bs-mono bs-text-xs bs-muted">{{ req.email }}</div>
                        <div class="bs-text-xs bs-muted">
                          Requested {{ req.requestedAt ?? req.createdAt }}
                        </div>
                      </div>

                      <div class="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                        <label class="bs-sr-only" [for]="'approve-role-' + req.id">Role</label>
                        <select
                          [id]="'approve-role-' + req.id"
                          class="bs-select bs-inline-auto min-w-[110px] flex-1 sm:flex-none"
                          [attr.data-testid]="'approve-role-' + req.id"
                          [ngModel]="getPendingSelection(req.id).role"
                          (ngModelChange)="setPendingRole(req.id, $event)"
                        >
                          @for (role of roles; track role) {
                            <option [value]="role">{{ formatRoleLabel(role) }}</option>
                          }
                        </select>

                        <label class="bs-sr-only" [for]="'approve-scope-' + req.id"
                          >Project scope</label
                        >
                        <select
                          [id]="'approve-scope-' + req.id"
                          class="bs-select bs-inline-auto min-w-[130px] flex-1 sm:flex-none"
                          [attr.data-testid]="'approve-scope-' + req.id"
                          [ngModel]="getPendingSelection(req.id).scope"
                          (ngModelChange)="setPendingScope(req.id, $event)"
                        >
                          <option value="*">All Projects</option>
                          @for (proj of store.projects(); track proj.id) {
                            <option [value]="proj.id">{{ proj.name }}</option>
                          }
                        </select>

                        <button
                          hlmBtn
                          type="button"
                          [size]="buttonSizes.Sm"
                          class="flex-1 sm:flex-none"
                          [attr.data-testid]="'approve-user-' + req.id"
                          [disabled]="store.usersBusy() || !store.canManageUsers()"
                          (click)="onApprove(req)"
                        >
                          Approve
                        </button>
                        <button
                          hlmBtn
                          type="button"
                          [size]="buttonSizes.Sm"
                          [variant]="buttonVariants.Destructive"
                          class="flex-1 sm:flex-none"
                          [attr.data-testid]="'reject-user-' + req.id"
                          [disabled]="store.usersBusy() || !store.canManageUsers()"
                          (click)="onReject(req.id)"
                        >
                          Reject
                        </button>
                      </div>
                    </article>
                  }
                </div>
              }
            </section>
          }

          @case (usersTabs.Members) {
            <!-- Members Directory -->
            <div
              tabindex="0"
              role="region"
              aria-labelledby="users-table-caption"
              class="bs-table-wrapper"
            >
              <table class="bs-table bs-table-users" data-testid="users-table">
                <caption id="users-table-caption">
                  Active, suspended, and rejected workspace members ({{
                    store.managedUsers().length
                  }})
                </caption>
                <thead>
                  <tr>
                    <th scope="col">User</th>
                    <th scope="col">Role</th>
                    <th scope="col">Project Scope</th>
                    <th scope="col">Status</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  @if (store.managedUsers().length === 0) {
                    <tr>
                      <td colspan="5" class="bs-empty-cell bs-muted">No members registered yet.</td>
                    </tr>
                  } @else {
                    @for (user of store.managedUsers(); track user.id) {
                      <tr [attr.data-testid]="'user-row-' + user.id">
                        <th scope="row">
                          <div class="font-semibold">{{ user.displayName }}</div>
                          <div class="bs-mono bs-text-xs bs-muted" [title]="user.email">
                            {{ maskEmail(user.email) }}
                          </div>
                        </th>
                        <td>
                          <select
                            class="bs-select bs-inline-auto"
                            [attr.aria-label]="'Role for ' + user.displayName"
                            [attr.data-testid]="'user-role-select-' + user.id"
                            [disabled]="store.usersBusy() || !store.canManageUsers()"
                            [ngModel]="user.role"
                            (ngModelChange)="onRoleChange(user.id, $event)"
                          >
                            @for (role of roles; track role) {
                              <option [value]="role">{{ formatRoleLabel(role) }}</option>
                            }
                          </select>
                        </td>
                        <td>
                          <select
                            class="bs-select bs-inline-auto"
                            [attr.aria-label]="'Project scope for ' + user.displayName"
                            [attr.data-testid]="'user-scope-select-' + user.id"
                            [disabled]="store.usersBusy() || !store.canManageUsers()"
                            [ngModel]="getScopeValue(user)"
                            (ngModelChange)="onScopeChange(user.id, $event)"
                          >
                            <option value="*">All Projects</option>
                            @for (proj of store.projects(); track proj.id) {
                              <option [value]="proj.id">{{ proj.name }}</option>
                            }
                          </select>
                        </td>
                        <td>
                          <span
                            hlmBadge
                            [variant]="
                              user.status === statuses.Active
                                ? badgeVariants.Success
                                : user.status === statuses.Suspended ||
                                    user.status === statuses.Rejected
                                  ? badgeVariants.Destructive
                                  : badgeVariants.Warn
                            "
                          >
                            {{ user.status }}
                          </span>
                        </td>
                        <td>
                          @if (store.canManageUsers()) {
                            @if (user.status === statuses.Active) {
                              <button
                                hlmBtn
                                type="button"
                                [size]="buttonSizes.Sm"
                                [variant]="buttonVariants.Destructive"
                                [attr.data-testid]="'suspend-user-' + user.id"
                                [disabled]="store.usersBusy()"
                                (click)="onSuspend(user.id)"
                              >
                                Suspend
                              </button>
                            } @else {
                              <button
                                hlmBtn
                                type="button"
                                [size]="buttonSizes.Sm"
                                [variant]="buttonVariants.Outline"
                                [attr.data-testid]="'reactivate-user-' + user.id"
                                [disabled]="store.usersBusy()"
                                (click)="onReactivate(user.id)"
                              >
                                Reactivate
                              </button>
                            }
                          }
                        </td>
                      </tr>
                    }
                  }
                </tbody>
              </table>
            </div>
          }

          @case (usersTabs.PreApprove) {
            <!-- Pre-Add / Invite User -->
            @if (store.canManageUsers()) {
              <section class="bs-card bs-stack" aria-labelledby="invite-user-heading">
                <div class="bs-card-header bs-mb-0">
                  <div>
                    <h2 id="invite-user-heading" class="bs-card-title">Add / Pre-Approve User</h2>
                    <p class="bs-page-subtitle bs-text-xs">
                      Grant immediate access before a teammate signs in with Google SSO or email.
                    </p>
                  </div>
                </div>

                <form
                  class="bs-stack"
                  data-testid="invite-user-form"
                  (ngSubmit)="onPreAddSubmit()"
                  (keydown)="onInviteFormKeydown($event)"
                >
                  <div class="bs-grid-2">
                    <div class="bs-field">
                      <label class="bs-label" for="invite-email">Email Address</label>
                      <input
                        hlmInput
                        id="invite-email"
                        name="inviteEmail"
                        type="email"
                        required
                        autocomplete="email"
                        autocorrect="off"
                        autocapitalize="none"
                        spellcheck="false"
                        placeholder="harry.clodi@gmail.com"
                        data-testid="invite-email-input"
                        [ngModel]="inviteEmail()"
                        (ngModelChange)="inviteEmail.set($event)"
                      />
                    </div>

                    <div class="bs-field">
                      <label class="bs-label" for="invite-name">Display Name (optional)</label>
                      <input
                        hlmInput
                        id="invite-name"
                        name="inviteName"
                        type="text"
                        autocomplete="name"
                        placeholder="Harry Clodi"
                        data-testid="invite-name-input"
                        [ngModel]="inviteName()"
                        (ngModelChange)="inviteName.set($event)"
                      />
                    </div>

                    <div class="bs-field">
                      <label class="bs-label" for="invite-role">Role</label>
                      <select
                        id="invite-role"
                        name="inviteRole"
                        class="bs-select"
                        data-testid="invite-role-select"
                        [ngModel]="inviteRole()"
                        (ngModelChange)="inviteRole.set($event)"
                      >
                        @for (role of roles; track role) {
                          <option [value]="role">{{ formatRoleLabel(role) }}</option>
                        }
                      </select>
                    </div>

                    <div class="bs-field">
                      <label class="bs-label" for="invite-scope">Project Scope</label>
                      <select
                        id="invite-scope"
                        name="inviteScope"
                        class="bs-select"
                        data-testid="invite-scope-select"
                        [ngModel]="inviteScope()"
                        (ngModelChange)="inviteScope.set($event)"
                      >
                        <option value="*">All Projects</option>
                        @for (proj of store.projects(); track proj.id) {
                          <option [value]="proj.id">{{ proj.name }}</option>
                        }
                      </select>
                    </div>
                  </div>

                  <div class="bs-row-between">
                    <span class="bs-kbd-hint">
                      <kbd class="bs-kbd">Ctrl+Enter</kbd> to pre-approve
                    </span>
                    <button
                      hlmBtn
                      type="submit"
                      class="w-full sm:w-auto"
                      data-testid="invite-submit-btn"
                      [disabled]="store.usersBusy() || !inviteEmail().trim()"
                    >
                      Add User
                    </button>
                  </div>
                </form>
              </section>
            } @else {
              <section class="bs-card">
                <p class="bs-muted bs-m-0 bs-text-sm">
                  Administrator permissions are required to pre-approve new workspace members.
                </p>
              </section>
            }
          }
        }
      </div>
    </div>
  `,
})
export class UsersPageComponent {
  readonly store = inject(AdminStore);
  readonly usersTabs = UsersPageTab;
  readonly roles: readonly UserRole[] = [UserRole.Admin, UserRole.Triager, UserRole.Viewer];
  readonly statuses = UserStatus;
  readonly buttonVariants = HlmButtonVariant;
  readonly buttonSizes = HlmButtonSize;
  readonly badgeVariants = HlmBadgeVariant;
  readonly alertVariants = HlmAlertVariant;

  readonly activeTab = signal<UsersPageTab>(UsersPageTab.Pending);
  readonly inviteEmail = signal<string>('');
  readonly inviteName = signal<string>('');
  readonly inviteRole = signal<UserRole>(UserRole.Triager);
  readonly inviteScope = signal<string>('*');
  private readonly pendingSelections = signal<Record<string, PendingSelection>>({});

  readonly pageTabs = computed<ReadonlyArray<UsersTabDefinition>>(() => {
    const tabs: UsersTabDefinition[] = [
      { id: UsersPageTab.Pending, label: 'Pending Requests' },
      { id: UsersPageTab.Members, label: 'Members' },
    ];
    if (this.store.canManageUsers()) {
      tabs.push({ id: UsersPageTab.PreApprove, label: 'Pre-Approve' });
    }
    return tabs;
  });

  onSelectPageTab(tabId: UsersPageTab, event: Event): void {
    this.activeTab.set(tabId);
    (event.currentTarget as HTMLElement | null)?.scrollIntoView?.({
      block: 'nearest',
      inline: 'nearest',
    });
  }

  onPageTabKeydown(event: KeyboardEvent): void {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
      return;
    }
    const tabs = this.pageTabs();
    const currentIndex = tabs.findIndex((t) => t.id === this.activeTab());
    if (currentIndex < 0) {
      return;
    }
    event.preventDefault();
    const len = tabs.length;
    const nextIndex =
      event.key === 'ArrowRight'
        ? (currentIndex + 1) % len
        : event.key === 'ArrowLeft'
          ? (currentIndex - 1 + len) % len
          : event.key === 'Home'
            ? 0
            : len - 1;
    const next = tabs[nextIndex];
    if (!next) {
      return;
    }
    this.activeTab.set(next.id);
    const btn = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLButtonElement>(
      `#users-tab-${next.id}`,
    );
    btn?.focus();
    btn?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  maskEmail(email: string): string {
    return maskEmailAddress(email);
  }

  formatRoleLabel(role: UserRole): string {
    switch (role) {
      case UserRole.Admin:
        return 'Admin';
      case UserRole.Triager:
        return 'Triager';
      case UserRole.Viewer:
        return 'Viewer';
    }
  }

  getScopeValue(user: UserRecord): string {
    if (!user.projectIds || user.projectIds.length === 0) {
      return '*';
    }
    return user.projectIds[0] ?? '*';
  }

  getPendingSelection(userId: string): PendingSelection {
    return this.pendingSelections()[userId] ?? { role: UserRole.Triager, scope: '*' };
  }

  setPendingRole(userId: string, role: UserRole): void {
    const current = this.getPendingSelection(userId);
    this.pendingSelections.update((map) => ({
      ...map,
      [userId]: { ...current, role },
    }));
  }

  setPendingScope(userId: string, scope: string): void {
    const current = this.getPendingSelection(userId);
    this.pendingSelections.update((map) => ({
      ...map,
      [userId]: { ...current, scope },
    }));
  }

  async onRefresh(): Promise<void> {
    await this.store.refreshUsers();
  }

  async onApprove(user: UserRecord): Promise<void> {
    const sel = this.getPendingSelection(user.id);
    const projectIds = sel.scope === '*' ? null : [sel.scope];
    await this.store.approveUser(user.id, sel.role, projectIds);
  }

  async onReject(userId: string): Promise<void> {
    await this.store.rejectUser(userId);
  }

  onInviteFormKeydown(event: KeyboardEvent): void {
    if (isModEnter(event) && !this.store.usersBusy() && this.inviteEmail().trim()) {
      event.preventDefault();
      void this.onPreAddSubmit();
    }
  }

  async onPreAddSubmit(): Promise<void> {
    const email = this.inviteEmail().trim();
    if (!email) {
      return;
    }
    const projectIds = this.inviteScope() === '*' ? null : [this.inviteScope()];
    const ok = await this.store.preAddUser({
      email,
      displayName: this.inviteName().trim() || undefined,
      role: this.inviteRole(),
      projectIds,
    });
    if (ok) {
      this.inviteEmail.set('');
      this.inviteName.set('');
    }
  }

  async onRoleChange(userId: string, role: UserRole): Promise<void> {
    await this.store.updateUserAccess(userId, { role });
  }

  async onScopeChange(userId: string, scope: string): Promise<void> {
    const projectIds = scope === '*' ? null : [scope];
    await this.store.updateUserAccess(userId, { projectIds });
  }

  async onSuspend(userId: string): Promise<void> {
    await this.store.suspendUser(userId);
  }

  async onReactivate(userId: string): Promise<void> {
    await this.store.reactivateUser(userId);
  }
}
