import { z } from 'zod';
import {
  BugPlatform,
  BugPriority,
  BugSeverity,
  BugStatus,
  LogLevel,
  McpScope,
  ReportSource,
  ReportType,
  UserRole,
  UserStatus,
} from '@bug-smasher/shared/core';
import {
  ProjectTargetsSchema,
  ReportTargetSchema,
  WidgetConfigSchema,
} from '@bug-smasher/shared/schemas';
import { SnippetTarget } from '../domain/ports.js';

export const CreateSessionBodySchema = z
  .object({
    idToken: z.string().min(1).max(8192),
  })
  .strict();

export const CreateProjectBodySchema = z
  .object({
    name: z.string().min(1).max(128),
    slug: z.string().min(1).max(64).optional(),
    platform: z.enum(BugPlatform),
    widgetConfig: WidgetConfigSchema.partial().optional(),
    targets: ProjectTargetsSchema.optional(),
  })
  .strict();

export const UpdateProjectBodySchema = z
  .object({
    name: z.string().min(1).max(128).optional(),
    platform: z.enum(BugPlatform).optional(),
    widgetConfig: WidgetConfigSchema.partial().optional(),
    targets: ProjectTargetsSchema.optional(),
  })
  .strict();

export const SnippetQuerySchema = z
  .object({
    target: z.enum(SnippetTarget).default(SnippetTarget.Web),
  })
  .strict();

export const BugSearchQuerySchema = z
  .object({
    projectId: z.string().min(1).max(128).optional(),
    reportType: z.enum(ReportType).optional(),
    reportSource: z.enum(ReportSource).optional(),
    reportTarget: ReportTargetSchema.optional(),
    platform: z.enum(BugPlatform).optional(),
    status: z.enum(BugStatus).optional(),
    severity: z.enum(BugSeverity).optional(),
    priority: z.enum(BugPriority).optional(),
    hasWasmError: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    query: z.string().max(256).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  })
  .strict();

export const UpdateBugBodySchema = z
  .object({
    title: z.string().min(1).max(256).optional(),
    description: z.string().max(32768).optional(),
    status: z.enum(BugStatus).optional(),
    severity: z.enum(BugSeverity).optional(),
    priority: z.enum(BugPriority).optional(),
    tags: z.array(z.string().min(1).max(64)).max(32).optional(),
    assignee: z.string().max(128).nullable().optional(),
  })
  .strict();

export const CreateCommentBodySchema = z
  .object({
    body: z.string().min(1).max(16384),
  })
  .strict();

export const CreateMcpKeyBodySchema = z
  .object({
    projectId: z.string().min(1).max(128).optional(),
    projectIds: z.array(z.string().min(1).max(128)).min(1).max(100).nullable().optional(),
    name: z.string().min(1).max(128),
    scopes: z.array(z.enum(McpScope)).min(1),
  })
  .strict()
  .refine((body) => body.projectIds !== undefined || body.projectId !== undefined, {
    message: 'Either projectIds or projectId is required',
    path: ['projectIds'],
  });

export const McpKeyQuerySchema = z
  .object({
    projectId: z.string().min(1).max(128).optional(),
  })
  .strict();

export const McpPlaygroundInvokeSchema = z
  .object({
    toolName: z.string().min(1).max(128),
    arguments: z.unknown().optional(),
  })
  .strict();

export const ListUsersQuerySchema = z
  .object({
    status: z.enum(UserStatus).optional(),
  })
  .strict();

export const PreAddUserBodySchema = z
  .object({
    email: z.string().email().max(256),
    displayName: z.string().min(1).max(128).optional(),
    role: z.enum(UserRole),
    projectIds: z.array(z.string().min(1).max(128)).max(100).nullable().optional(),
  })
  .strict();

export const ApproveUserBodySchema = z
  .object({
    role: z.enum(UserRole),
    projectIds: z.array(z.string().min(1).max(128)).max(100).nullable().optional(),
  })
  .strict();

export const UpdateUserBodySchema = z
  .object({
    role: z.enum(UserRole).optional(),
    projectIds: z.array(z.string().min(1).max(128)).max(100).nullable().optional(),
  })
  .strict();

export const DevClientLogEntrySchema = z
  .object({
    timestamp: z.string().max(64),
    level: z.enum(LogLevel),
    source: z.string().min(1).max(128),
    message: z.string().max(8000),
    stack: z.string().max(16000).optional(),
    url: z.string().max(2048).optional(),
    attributes: z
      .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
      .optional(),
  })
  .strict();

export const DevClientLogsBodySchema = z
  .object({
    entries: z.array(DevClientLogEntrySchema).min(1).max(50),
  })
  .strict();
