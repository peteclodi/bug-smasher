import type {
  BugComment,
  BugReport,
  McpKeySummary,
  Project,
  ProjectWithKey,
  WidgetConfig,
} from '@bug-smasher/shared';
import type {
  AuthSessionResponse,
  BugFilterCriteria,
  BugTelemetryBundle,
  CreatedMcpKeySecret,
  CreateMcpKeyInput,
  CreateProjectInput,
  McpPlaygroundExecution,
  McpPlaygroundRequest,
  UpdateBugTriageInput,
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
  abstract rotateIngestKey(projectId: string): Promise<ProjectWithKey>;
}

export abstract class AdminMcpPort {
  abstract listKeys(projectId: string): Promise<McpKeySummary[]>;
  abstract createKey(input: CreateMcpKeyInput): Promise<CreatedMcpKeySecret>;
  abstract revokeKey(keyId: string): Promise<McpKeySummary>;
  abstract invokeTool(request: McpPlaygroundRequest): Promise<McpPlaygroundExecution>;
}
