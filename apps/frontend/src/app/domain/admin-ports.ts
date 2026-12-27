import type {
  BugComment,
  BugReport,
  McpKeySummary,
  Project,
  ProjectWithKey,
  UserRecord,
  UserStatus,
  WidgetConfig,
} from '@bug-smasher/shared/core';
import type {
  ApproveUserInput,
  AuthSessionResponse,
  BugFilterCriteria,
  BugTelemetryBundle,
  CreateAdHocReportInput,
  CreatedMcpKeySecret,
  CreateMcpKeyInput,
  CreateProjectInput,
  McpPlaygroundExecution,
  McpPlaygroundRequest,
  PreAddUserInput,
  UpdateBugTriageInput,
  UpdateUserAccessInput,
} from './view-models';

export abstract class AdminAuthPort {
  abstract getSession(): Promise<AuthSessionResponse>;
  abstract signInWithGoogle(): Promise<AuthSessionResponse>;
  abstract signInWithEmailPassword(email: string, password: string): Promise<AuthSessionResponse>;
  abstract signInDevLocal(email: string): Promise<AuthSessionResponse>;
  abstract signOut(): Promise<void>;
  abstract isFirebaseReady(): Promise<boolean>;
}

export abstract class AdminBugsPort {
  abstract listBugs(filters: BugFilterCriteria): Promise<BugReport[]>;
  abstract createAdHocReport(input: CreateAdHocReportInput): Promise<BugReport>;
  abstract getBugById(bugId: string): Promise<BugReport | null>;
  abstract getBugTelemetry(bugId: string): Promise<BugTelemetryBundle>;
  abstract updateBugTriage(input: UpdateBugTriageInput): Promise<BugReport>;
  abstract listComments(bugId: string): Promise<BugComment[]>;
  abstract addComment(bugId: string, body: string): Promise<BugComment>;
  abstract getArtifactDownloadUrl(bugId: string, artifactId: string): string;
}

export abstract class AdminProjectsPort {
  abstract listProjects(): Promise<Project[]>;
  abstract createProject(input: CreateProjectInput): Promise<ProjectWithKey>;
  abstract updateWidgetConfig(projectId: string, widgetConfig: WidgetConfig): Promise<Project>;
  abstract updateProjectTargets(projectId: string, targets: string[]): Promise<Project>;
  abstract rotateIngestKey(projectId: string): Promise<ProjectWithKey>;
}

export abstract class AdminMcpPort {
  abstract listKeys(projectId: string): Promise<McpKeySummary[]>;
  abstract createKey(input: CreateMcpKeyInput): Promise<CreatedMcpKeySecret>;
  abstract revokeKey(keyId: string): Promise<McpKeySummary>;
  abstract invokeTool(request: McpPlaygroundRequest): Promise<McpPlaygroundExecution>;
}

export abstract class AdminUsersPort {
  abstract listUsers(status?: UserStatus): Promise<UserRecord[]>;
  abstract preAddUser(input: PreAddUserInput): Promise<UserRecord>;
  abstract approveUser(input: ApproveUserInput): Promise<UserRecord>;
  abstract rejectUser(userId: string): Promise<UserRecord>;
  abstract updateUser(input: UpdateUserAccessInput): Promise<UserRecord>;
  abstract suspendUser(userId: string): Promise<UserRecord>;
  abstract reactivateUser(userId: string): Promise<UserRecord>;
}
