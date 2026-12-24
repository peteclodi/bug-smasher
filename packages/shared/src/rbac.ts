import { Permission, UserRole } from './enums.js';

export const ROLE_PERMISSIONS: Readonly<Record<UserRole, readonly Permission[]>> = {
  [UserRole.Admin]: [
    Permission.BugsRead,
    Permission.BugsTriage,
    Permission.BugsComment,
    Permission.ProjectsRead,
    Permission.ProjectsWrite,
    Permission.McpKeysRead,
    Permission.McpKeysWrite,
    Permission.McpPlaygroundInvoke,
    Permission.UsersRead,
    Permission.UsersManage,
  ],
  [UserRole.Triager]: [
    Permission.BugsRead,
    Permission.BugsTriage,
    Permission.BugsComment,
    Permission.ProjectsRead,
    Permission.McpPlaygroundInvoke,
  ],
  [UserRole.Viewer]: [Permission.BugsRead, Permission.ProjectsRead],
};

export function getPermissionsForRole(role: UserRole): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function canAccessProject(projectIds: readonly string[] | null, projectId: string): boolean {
  if (projectIds === null) {
    return true;
  }
  return projectIds.includes(projectId);
}
