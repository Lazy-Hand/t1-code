import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProjectAddedFolders, ProjectIconOverride } from "./project.ts";

export const DEFAULT_BOT_MAX_SOUL_BYTES = 8192;
export const DEFAULT_BOT_MAX_MEMORY_BYTES = 8192;

export const BotTemplateId = Schema.Literals([
  "general",
  "architect",
  "reviewer",
  "researcher",
  "ops",
]);
export type BotTemplateId = typeof BotTemplateId.Type;

export const BotMemoryConfig = Schema.Struct({
  maxSoulBytes: PositiveInt,
  maxMemoryBytes: PositiveInt,
  consolidationTaskId: Schema.NullOr(ScheduledTaskId),
});
export type BotMemoryConfig = typeof BotMemoryConfig.Type;

export const BotMetadata = Schema.Struct({
  version: Schema.Literal(1),
  slug: TrimmedNonEmptyString,
  purpose: Schema.String,
  homeThreadId: Schema.NullOr(ThreadId),
  memory: BotMemoryConfig,
});
export type BotMetadata = typeof BotMetadata.Type;

export const BotMemoryFilePath = TrimmedNonEmptyString.check(
  Schema.isMaxLength(240),
  Schema.isPattern(/^[^/\\\0].*\.md$/),
  Schema.makeFilter(
    (value) =>
      (!value.includes("..") && !value.includes("//") && !value.includes("\\")) ||
      "Invalid memory file path.",
  ),
);
export type BotMemoryFilePath = typeof BotMemoryFilePath.Type;

export const BotMemoryFileSummary = Schema.Struct({
  relativePath: BotMemoryFilePath,
  sizeBytes: NonNegativeInt,
  updatedAt: IsoDateTime,
});
export type BotMemoryFileSummary = typeof BotMemoryFileSummary.Type;

export const BotMemoryFile = Schema.Struct({
  ...BotMemoryFileSummary.fields,
  content: Schema.String,
});
export type BotMemoryFile = typeof BotMemoryFile.Type;

export const BotSummary = Schema.Struct({
  projectId: ProjectId,
  slug: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  purpose: Schema.String,
  workspaceRoot: TrimmedNonEmptyString,
  homeThreadId: Schema.NullOr(ThreadId),
  soulBytes: NonNegativeInt,
  memoryBytes: NonNegativeInt,
  memoryFileCount: NonNegativeInt,
  trackedFolderCount: NonNegativeInt,
  projectIcon: Schema.NullOr(ProjectIconOverride),
  updatedAt: IsoDateTime,
});
export type BotSummary = typeof BotSummary.Type;

export const BotDetail = Schema.Struct({
  ...BotSummary.fields,
  soul: Schema.String,
  memory: Schema.String,
  memoryFiles: Schema.Array(BotMemoryFile),
  metadata: BotMetadata,
});
export type BotDetail = typeof BotDetail.Type;

export const BotsListInput = Schema.Struct({});
export type BotsListInput = typeof BotsListInput.Type;

export const BotsListResult = Schema.Struct({
  bots: Schema.Array(BotSummary),
});
export type BotsListResult = typeof BotsListResult.Type;

export const BotsGetInput = Schema.Struct({
  projectId: ProjectId,
});
export type BotsGetInput = typeof BotsGetInput.Type;

export const BotsGetResult = Schema.Struct({
  bot: BotDetail,
});
export type BotsGetResult = typeof BotsGetResult.Type;

export const BotsCreateInput = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  purpose: Schema.optional(Schema.String),
  template: Schema.optional(BotTemplateId),
  icon: Schema.optional(ProjectIconOverride),
  soul: Schema.optional(Schema.String),
  trackedFolders: Schema.optional(ProjectAddedFolders),
  modelSelection: Schema.optional(ModelSelection),
});
export type BotsCreateInput = typeof BotsCreateInput.Type;

export const BotsCreateResult = Schema.Struct({
  bot: BotDetail,
});
export type BotsCreateResult = typeof BotsCreateResult.Type;

export const BotMemoryFilePatch = Schema.Struct({
  relativePath: BotMemoryFilePath,
  content: Schema.NullOr(Schema.String),
});
export type BotMemoryFilePatch = typeof BotMemoryFilePatch.Type;

export const BotsUpdateFilesInput = Schema.Struct({
  projectId: ProjectId,
  purpose: Schema.optional(Schema.String),
  soul: Schema.optional(Schema.String),
  memory: Schema.optional(Schema.String),
  memoryFiles: Schema.optional(Schema.Array(BotMemoryFilePatch)),
  commit: Schema.optional(Schema.Boolean),
});
export type BotsUpdateFilesInput = typeof BotsUpdateFilesInput.Type;

export const BotsUpdateFilesResult = Schema.Struct({
  bot: BotDetail,
});
export type BotsUpdateFilesResult = typeof BotsUpdateFilesResult.Type;

export const BotsEnsureHomeChatInput = Schema.Struct({
  projectId: ProjectId,
});
export type BotsEnsureHomeChatInput = typeof BotsEnsureHomeChatInput.Type;

export const BotsEnsureHomeChatResult = Schema.Struct({
  threadId: ThreadId,
  created: Schema.Boolean,
});
export type BotsEnsureHomeChatResult = typeof BotsEnsureHomeChatResult.Type;

export const BotsConsolidateMemoryInput = Schema.Struct({
  projectId: ProjectId,
  modelSelection: Schema.optional(ModelSelection),
});
export type BotsConsolidateMemoryInput = typeof BotsConsolidateMemoryInput.Type;

export const BotsConsolidateMemoryResult = Schema.Struct({
  threadId: ThreadId,
});
export type BotsConsolidateMemoryResult = typeof BotsConsolidateMemoryResult.Type;

export const BotsDeleteInput = Schema.Struct({
  projectId: ProjectId,
  deleteFiles: Schema.optional(Schema.Boolean),
});
export type BotsDeleteInput = typeof BotsDeleteInput.Type;

export const BotsDeleteResult = Schema.Struct({
  deleted: Schema.Boolean,
});
export type BotsDeleteResult = typeof BotsDeleteResult.Type;
