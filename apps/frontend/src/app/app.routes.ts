import { inject } from '@angular/core';
import { type CanActivateFn, Router, type Routes } from '@angular/router';
import { Permission } from '@bug-smasher/shared/core';
import { AdminStore } from './application/admin.store';
import { AdminRoute } from './domain/view-models';
import { AppShellComponent } from './ui/components/app-shell.component';

export const requireAdminAuthGuard: CanActivateFn = async () => {
  const store = inject(AdminStore);
  const router = inject(Router);

  if (!store.sessionChecked()) {
    await store.initializeSession();
  }

  if (store.isAuthenticated()) {
    return true;
  }
  return router.createUrlTree(['/', AdminRoute.Login]);
};

export function requirePermissionGuard(permission: Permission): CanActivateFn {
  return async () => {
    const store = inject(AdminStore);
    const router = inject(Router);

    if (!store.sessionChecked()) {
      await store.initializeSession();
    }
    if (!store.isAuthenticated()) {
      return router.createUrlTree(['/', AdminRoute.Login]);
    }
    if (store.hasPermission(permission)) {
      return true;
    }
    return router.createUrlTree(['/', AdminRoute.Bugs]);
  };
}

export const loginPageGuard: CanActivateFn = async () => {
  const store = inject(AdminStore);
  const router = inject(Router);

  if (!store.sessionChecked()) {
    await store.initializeSession();
  }

  if (store.isAuthenticated()) {
    return router.createUrlTree(['/', AdminRoute.Bugs]);
  }
  return true;
};

export const APP_ROUTES: Routes = [
  {
    path: AdminRoute.Login,
    title: 'Sign In | Bug Smasher',
    canActivate: [loginPageGuard],
    loadComponent: () =>
      import('./ui/pages/login-page.component').then((m) => m.LoginPageComponent),
  },
  {
    path: '',
    component: AppShellComponent,
    canActivate: [requireAdminAuthGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: AdminRoute.Bugs,
      },
      {
        path: AdminRoute.Bugs,
        title: 'Bug Queue | Bug Smasher',
        loadComponent: () =>
          import('./ui/pages/bug-queue-page.component').then((m) => m.BugQueuePageComponent),
      },
      {
        path: `${AdminRoute.Bugs}/:id`,
        title: 'Bug Detail | Bug Smasher',
        loadComponent: () =>
          import('./ui/pages/bug-detail-page.component').then((m) => m.BugDetailPageComponent),
      },
      {
        path: AdminRoute.Projects,
        title: 'Projects & Widgets | Bug Smasher',
        loadComponent: () =>
          import('./ui/pages/projects-page.component').then((m) => m.ProjectsPageComponent),
      },
      {
        path: AdminRoute.McpConsole,
        title: 'MCP Console | Bug Smasher',
        loadComponent: () =>
          import('./ui/pages/mcp-console-page.component').then((m) => m.McpConsolePageComponent),
      },
      {
        path: AdminRoute.Users,
        title: 'Users & Roles | Bug Smasher',
        canActivate: [requirePermissionGuard(Permission.UsersRead)],
        loadComponent: () =>
          import('./ui/pages/users-page.component').then((m) => m.UsersPageComponent),
      },
      {
        path: AdminRoute.Settings,
        title: 'Settings | Bug Smasher',
        loadComponent: () =>
          import('./ui/pages/settings-page.component').then((m) => m.SettingsPageComponent),
      },
    ],
  },
  {
    path: '**',
    redirectTo: AdminRoute.Bugs,
  },
];
