import { Permission, UserRole } from './enums.js';

export const ROLE_PERMISSIONS: Readonly<Record<UserRole, readonly Permission[]>> = {
  [UserRole.Admin]: [
    Permission.BugsRead,
    Permission.BugsCreate,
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
    Permission.BugsCreate,
    Permission.BugsTriage,
    Permission.BugsComment,
    Permission.ProjectsRead,
    Permission.McpPlaygroundInvoke,
  ],
  [UserRole.Viewer]: [Permission.BugsRead, Permission.BugsCreate, Permission.ProjectsRead],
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

export interface McpKeyScopeCarrier {
  projectId: string;
  projectIds?: readonly string[] | null;
}

export function resolveMcpKeyProjectIds(key: McpKeyScopeCarrier): string[] | null {
  if (key.projectIds !== undefined) {
    return key.projectIds === null ? null : Array.from(new Set(key.projectIds));
  }
  return key.projectId === '*' ? null : [key.projectId];
}

export function canMcpKeyAccessProject(key: McpKeyScopeCarrier, projectId: string): boolean {
  return canAccessProject(resolveMcpKeyProjectIds(key), projectId);
}

export function deriveLegacyMcpProjectId(projectIds: readonly string[] | null): string {
  if (projectIds === null) {
    return '*';
  }
  const unique = Array.from(new Set(projectIds));
  if (unique.length === 1 && unique[0]) {
    return unique[0];
  }
  return 'multi';
}
