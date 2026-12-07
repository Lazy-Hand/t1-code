import {
  BotMemoryFilePath,
  BotMetadata,
  CommandId,
  DEFAULT_BOT_MAX_MEMORY_BYTES,
  DEFAULT_BOT_MAX_SOUL_BYTES,
  MessageId,
  ProjectId,
  ThreadId,
  isProviderAvailable,
  resolveProjectProviderInstanceEnabled,
  type BotDetail,
  type BotMemoryFile,
  type BotSummary,
  type BotsConsolidateMemoryInput,
  type BotsConsolidateMemoryResult,
  type BotsCreateInput,
  type BotsDeleteInput,
  type BotsDeleteResult,
  type BotsEnsureHomeChatInput,
  type BotsEnsureHomeChatResult,
  type BotsGetInput,
  type BotsUpdateFilesInput,
  type ModelSelection,
  type Project,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as BotContextService from "./BotContextService.ts";
import {
  BOT_MEMORY_DIRNAME,
  BOT_MEMORY_FILENAME,
  BOT_MEMORY_README_FILENAME,
  BOT_METADATA_FILENAME,
  BOT_SOUL_FILENAME,
  botIconSvg,
  botSlugFromName,
  buildConsolidationPrompt,
  defaultMemoryReadme,
  defaultMemoryTemplate,
  defaultSoulTemplate,
  isDirectBotWorkspace,
} from "./botTemplates.ts";

const MAX_BOT_FOLDER_ATTEMPTS = 100;
const CONSOLIDATION_MAX_THREADS = 8;
const CONSOLIDATION_MAX_CHARS = 20_000;

const decodeBotMetadata = Schema.decodeUnknownOption(Schema.fromJsonString(BotMetadata));
const decodeMemoryFilePath = Schema.decodeUnknownOption(BotMemoryFilePath);
const encodeBotMetadata = Schema.encodeSync(fromJsonStringPretty(BotMetadata));

export class BotNotFoundError extends Schema.TaggedError<BotNotFoundError>()("BotNotFoundError", {
  projectId: ProjectId,
}) {
  override get message(): string {
    return `Bot project ${this.projectId} was not found.`;
  }
}

export class BotInvalidPathError extends Schema.TaggedError<BotInvalidPathError>()(
  "BotInvalidPathError",
  {
    projectId: ProjectId,
    relativePath: Schema.String,
  },
) {
  override get message(): string {
    return `Invalid bot memory path '${this.relativePath}'.`;
  }
}

export class BotNoModelError extends Schema.TaggedError<BotNoModelError>()("BotNoModelError", {
  projectId: ProjectId,
}) {
  override get message(): string {
    return "No provider model is available to open a bot chat. Configure a default model in Settings first.";
  }
}

export class BotOperationError extends Schema.TaggedError<BotOperationError>()(
  "BotOperationError",
  {
    operation: Schema.Literals([
      "list",
      "get",
      "create",
      "update-files",
      "ensure-home-chat",
      "consolidate-memory",
      "delete",
    ]),
    projectId: Schema.optional(ProjectId),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Bot operation '${this.operation}' failed.`;
  }
}

export type BotServiceError =
  | BotNotFoundError
  | BotInvalidPathError
  | BotNoModelError
  | BotOperationError;

const isBotNotFoundError = Schema.is(BotNotFoundError);
const isBotInvalidPathError = Schema.is(BotInvalidPathError);
const isBotNoModelError = Schema.is(BotNoModelError);
const isBotOperationError = Schema.is(BotOperationError);

const isBotServiceError = (cause: unknown): cause is BotServiceError =>
  isBotNotFoundError(cause) ||
  isBotInvalidPathError(cause) ||
  isBotNoModelError(cause) ||
  isBotOperationError(cause);

const asBotError =
  (operation: BotOperationError["operation"], projectId?: ProjectId) =>
  (cause: unknown): BotServiceError =>
    isBotServiceError(cause)
      ? cause
      : new BotOperationError({
          operation,
          ...(projectId === undefined ? {} : { projectId }),
          cause,
        });

export class BotService extends Context.Service<
  BotService,
  {
    readonly list: Effect.Effect<ReadonlyArray<BotSummary>, BotServiceError>;
    readonly get: (input: BotsGetInput) => Effect.Effect<BotDetail, BotServiceError>;
    readonly create: (input: BotsCreateInput) => Effect.Effect<BotDetail, BotServiceError>;
    readonly updateFiles: (
      input: BotsUpdateFilesInput,
    ) => Effect.Effect<BotDetail, BotServiceError>;
    readonly ensureHomeChat: (
      input: BotsEnsureHomeChatInput,
    ) => Effect.Effect<BotsEnsureHomeChatResult, BotServiceError>;
    readonly consolidateMemory: (
      input: BotsConsolidateMemoryInput,
    ) => Effect.Effect<BotsConsolidateMemoryResult, BotServiceError>;
    readonly delete: (input: BotsDeleteInput) => Effect.Effect<BotsDeleteResult, BotServiceError>;
  }
>()("t3/bots/BotService") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const projects = yield* ProjectService.ProjectService;
  const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
  const launches = yield* ThreadLaunchService.ThreadLaunchService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const botContext = yield* BotContextService.BotContextService;

  const botsRoot = botContext.botsRoot;

  const readOptionalString = (filePath: string) =>
    fileSystem.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));

  const defaultMetadataForProject = (project: Project): BotMetadata => ({
    version: 1,
    slug: botSlugFromName(path.basename(project.workspaceRoot)),
    purpose: "",
    homeThreadId: null,
    memory: {
      maxSoulBytes: DEFAULT_BOT_MAX_SOUL_BYTES,
      maxMemoryBytes: DEFAULT_BOT_MAX_MEMORY_BYTES,
      consolidationTaskId: null,
    },
  });

  const readMetadata = Effect.fn("BotService.readMetadata")(function* (project: Project) {
    const raw = yield* readOptionalString(path.join(project.workspaceRoot, BOT_METADATA_FILENAME));
    return Option.getOrElse(decodeBotMetadata(raw), () => defaultMetadataForProject(project));
  });

  const writeMetadata = Effect.fn("BotService.writeMetadata")(function* (
    botDir: string,
    metadata: BotMetadata,
  ) {
    const serialized = `${encodeBotMetadata(metadata)}\n`;
    yield* fileSystem.writeFileString(path.join(botDir, BOT_METADATA_FILENAME), serialized);
  });

  const readMemoryFiles = Effect.fn("BotService.readMemoryFiles")(function* (botDir: string) {
    const queue: Array<{ readonly dir: string; readonly prefix: string }> = [
      { dir: path.join(botDir, BOT_MEMORY_DIRNAME), prefix: "" },
    ];
    const files: BotMemoryFile[] = [];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const entries = yield* fileSystem
        .readDirectory(current.dir)
        .pipe(Effect.orElseSucceed(() => [] as string[]));
      for (const entry of [...entries].sort()) {
        const fullPath = path.join(current.dir, entry);
        const relPath = current.prefix === "" ? entry : `${current.prefix}/${entry}`;
        const stat = yield* fileSystem.stat(fullPath).pipe(Effect.orElseSucceed(() => null));
        if (stat?.type === "Directory") {
          queue.push({ dir: fullPath, prefix: relPath });
        } else if (stat?.type === "File" && entry.endsWith(".md")) {
          const validPath = Option.getOrUndefined(decodeMemoryFilePath(relPath));
          if (validPath === undefined) continue;
          const content = yield* readOptionalString(fullPath);
          const mtime = Option.getOrUndefined(stat.mtime);
          files.push({
            relativePath: validPath,
            sizeBytes: Buffer.byteLength(content, "utf8"),
            updatedAt: mtime ? mtime.toISOString() : DateTime.formatIso(yield* DateTime.now),
            content,
          });
        }
      }
    }
    return files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  });

  const buildBotDetail = Effect.fn("BotService.buildBotDetail")(function* (project: Project) {
    const [metadata, soul, memory, memoryFiles] = yield* Effect.all(
      [
        readMetadata(project),
        readOptionalString(path.join(project.workspaceRoot, BOT_SOUL_FILENAME)),
        readOptionalString(path.join(project.workspaceRoot, BOT_MEMORY_FILENAME)),
        readMemoryFiles(project.workspaceRoot),
      ],
      { concurrency: "unbounded" },
    );

    const summary: BotSummary = {
      projectId: project.id,
      slug: metadata.slug,
      title: project.title,
      purpose: metadata.purpose,
      workspaceRoot: project.workspaceRoot,
      homeThreadId: metadata.homeThreadId,
      soulBytes: Buffer.byteLength(soul, "utf8"),
      memoryBytes: Buffer.byteLength(memory, "utf8"),
      memoryFileCount: memoryFiles.length,
      trackedFolderCount: (project.trackedFolders ?? []).length,
      projectIcon: project.projectIcon ?? null,
      updatedAt: project.updatedAt,
    };

    const detail: BotDetail = {
      ...summary,
      soul,
      memory,
      memoryFiles: [...memoryFiles],
      metadata,
    };
    return detail;
  });

  const requireBotProject = Effect.fn("BotService.requireBotProject")(function* (
    projectId: ProjectId,
  ) {
    const found = yield* projects.getById(projectId);
    if (Option.isNone(found) || !isDirectBotWorkspace(found.value.workspaceRoot, botsRoot, path)) {
      return yield* new BotNotFoundError({ projectId });
    }
    return found.value;
  });

  const resolveBotModelSelection = Effect.fn("BotService.resolveBotModelSelection")(function* (
    project: Project,
    explicitSelection?: ModelSelection,
  ) {
    if (explicitSelection !== undefined) {
      return explicitSelection;
    }
    const currentSettings = yield* settings.getSettings;
    const { settings: defaults } = resolveProjectSettings(currentSettings, project.id, project);
    const providerList = yield* providers.getProviders;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const resolved = resolveNewThreadModelSelection({
      defaultSelection: defaults.defaultModelSelection,
      fallbackSelection: defaults.fallbackModelSelection,
      providers: providerList,
      settings: defaults,
      projectId: project.id,
      now,
    }).selection;
    if (resolved !== null) {
      return resolved;
    }
    const candidateProvider = providerList.find(
      (provider) =>
        provider.enabled &&
        provider.installed &&
        provider.auth.status !== "unauthenticated" &&
        isProviderAvailable(provider) &&
        resolveProjectProviderInstanceEnabled(defaults, project.id, provider.instanceId) &&
        provider.models.length > 0,
    );
    const candidateModel =
      candidateProvider?.models.find((model) => model.isDefault) ?? candidateProvider?.models[0];
    if (candidateProvider !== undefined && candidateModel !== undefined) {
      return {
        instanceId: candidateProvider.instanceId,
        model: candidateModel.slug,
      } satisfies ModelSelection;
    }
    return yield* new BotNoModelError({ projectId: project.id });
  });

  const commitBotFiles = Effect.fn("BotService.commitBotFiles")(function* (
    cwd: string,
    message: string,
  ) {
    yield* git
      .execute({
        operation: "BotService.gitAdd",
        cwd,
        args: ["-c", "core.safecrlf=false", "add", "--all", "--", "."],
        allowNonZeroExit: true,
        timeoutMs: 10_000,
      })
      .pipe(Effect.ignoreCause);
    yield* git
      .execute({
        operation: "BotService.gitCommit",
        cwd,
        args: ["commit", "--message", message],
        allowNonZeroExit: true,
        timeoutMs: 20_000,
      })
      .pipe(Effect.ignoreCause);
  });

  const claimFreeBotFolder = Effect.fn("BotService.claimFreeBotFolder")(function* (
    baseSlug: string,
  ) {
    yield* fileSystem.makeDirectory(botsRoot, { recursive: true });
    for (let attempt = 1; attempt <= MAX_BOT_FOLDER_ATTEMPTS; attempt++) {
      const slug = attempt === 1 ? baseSlug : `${baseSlug}-${attempt}`;
      const folder = path.join(botsRoot, slug);
      const claimed = yield* fileSystem.makeDirectory(folder).pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => error.reason._tag === "AlreadyExists",
          () => Effect.succeed(false),
        ),
      );
      if (claimed) {
        return { folder, slug };
      }
    }
    return yield* new BotOperationError({
      operation: "create",
      cause: `All bot folder slots for '${baseSlug}' are taken.`,
    });
  });

  const list: BotService["Service"]["list"] = Effect.gen(function* () {
    const snapshot = yield* projects.snapshot;
    const botProjects = snapshot.projects.filter((project) =>
      isDirectBotWorkspace(project.workspaceRoot, botsRoot, path),
    );
    const details = yield* Effect.forEach(botProjects, buildBotDetail, { concurrency: 4 });
    const summaries: BotSummary[] = details.map(
      ({
        soul: _soul,
        memory: _memory,
        memoryFiles: _memoryFiles,
        metadata: _metadata,
        ...summary
      }) => summary,
    );
    return summaries.sort((a, b) => a.title.localeCompare(b.title));
  }).pipe(Effect.withSpan("BotService.list"), Effect.mapError(asBotError("list")));

  const get: BotService["Service"]["get"] = Effect.fn("BotService.get")(
    function* (input) {
      const project = yield* requireBotProject(input.projectId);
      return yield* buildBotDetail(project);
    },
    (effect, input) => Effect.mapError(effect, asBotError("get", input.projectId)),
  );

  const ensureHomeChatInternal = Effect.fn("BotService.ensureHomeChatInternal")(
    function* (project: Project) {
      const metadata = yield* readMetadata(project);
      if (metadata.homeThreadId !== null) {
        const existing = yield* projectionStore.findThread(metadata.homeThreadId);
        if (existing !== null && existing.deletedAt === null) {
          return { threadId: metadata.homeThreadId, created: false };
        }
      }

      const modelSelection = yield* resolveBotModelSelection(project);
      const currentSettings = yield* settings.getSettings;
      const { settings: defaults } = resolveProjectSettings(currentSettings, project.id, project);
      const uuid = yield* random.uuidV4();

      const launched = yield* launches.launch({
        commandId: CommandId.make(`bot-home:${project.id}:${uuid}`),
        threadId: ThreadId.make(uuid),
        projectId: project.id,
        title: `${project.title} · Home`,
        titleRenamed: true,
        modelSelection,
        runtimeMode: defaults.defaultRuntimeMode,
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        createdBy: "user",
        creationSource: "server",
      });

      yield* writeMetadata(project.workspaceRoot, {
        ...metadata,
        homeThreadId: launched.threadId,
      });

      return { threadId: launched.threadId, created: true };
    },
    (effect, project) => Effect.mapError(effect, asBotError("ensure-home-chat", project.id)),
  );

  const create: BotService["Service"]["create"] = Effect.fn("BotService.create")(
    function* (input) {
      const baseSlug = botSlugFromName(input.name);
      const claimed = yield* claimFreeBotFolder(baseSlug);
      const removeFolder = fileSystem
        .remove(claimed.folder, { recursive: true })
        .pipe(Effect.ignoreCause);

      const projectId = ProjectId.make(yield* random.uuidV4());
      const purpose = (input.purpose ?? "").trim();
      const template = input.template ?? "general";
      const soulContent =
        input.soul !== undefined
          ? input.soul
          : defaultSoulTemplate({ name: input.name, purpose, template });
      const memoryContent = defaultMemoryTemplate({ name: input.name, purpose });
      const metadata: BotMetadata = {
        version: 1,
        slug: claimed.slug,
        purpose,
        homeThreadId: null,
        memory: {
          maxSoulBytes: DEFAULT_BOT_MAX_SOUL_BYTES,
          maxMemoryBytes: DEFAULT_BOT_MAX_MEMORY_BYTES,
          consolidationTaskId: null,
        },
      };

      yield* Effect.gen(function* () {
        const branch =
          (yield* git
            .readConfigValue(claimed.folder, "init.defaultBranch")
            .pipe(Effect.orElseSucceed(() => null))) ?? "main";
        yield* git
          .execute({
            operation: "BotService.gitInit",
            cwd: claimed.folder,
            args: ["init", `--initial-branch=${branch}`],
            timeoutMs: 10_000,
          })
          .pipe(Effect.ignoreCause);

        yield* fileSystem.makeDirectory(path.join(claimed.folder, BOT_MEMORY_DIRNAME), {
          recursive: true,
        });
        yield* fileSystem.makeDirectory(path.join(claimed.folder, "assets"), { recursive: true });
        yield* fileSystem.writeFileString(
          path.join(claimed.folder, BOT_SOUL_FILENAME),
          soulContent,
        );
        yield* fileSystem.writeFileString(
          path.join(claimed.folder, BOT_MEMORY_FILENAME),
          memoryContent,
        );
        yield* fileSystem.writeFileString(
          path.join(claimed.folder, BOT_MEMORY_DIRNAME, BOT_MEMORY_README_FILENAME),
          defaultMemoryReadme(),
        );
        yield* fileSystem.writeFileString(
          path.join(claimed.folder, "assets", "icon.svg"),
          botIconSvg(input.name),
        );
        yield* writeMetadata(claimed.folder, metadata);
        yield* commitBotFiles(claimed.folder, "chore(bot): initialize");
      }).pipe(Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : removeFolder)));

      const bootstrapped = yield* projects
        .bootstrap({
          commandId: CommandId.make(`bot-create:${projectId}`),
          projectId,
          title: input.name,
          workspaceRoot: claimed.folder,
          ...(input.modelSelection === undefined
            ? {}
            : { defaultModelSelection: input.modelSelection }),
          ...(input.trackedFolders === undefined ? {} : { trackedFolders: input.trackedFolders }),
        })
        .pipe(
          Effect.onExit((exit) =>
            Exit.isSuccess(exit) ||
            Option.exists(
              Cause.findErrorOption(exit.cause),
              (error) => error._tag === "ProjectConflictError",
            )
              ? Effect.void
              : projects.getByWorkspaceRoot(claimed.folder, { includeDeleted: true }).pipe(
                  Effect.flatMap((owner) => (Option.isNone(owner) ? removeFolder : Effect.void)),
                  Effect.ignoreCause,
                ),
          ),
        );

      let finalProject = bootstrapped.project;
      if (input.icon !== undefined) {
        finalProject = yield* projects.update({
          commandId: CommandId.make(`bot-icon:${finalProject.id}`),
          projectId: finalProject.id,
          projectIcon: input.icon,
        });
      }

      const homeResult = yield* ensureHomeChatInternal(finalProject).pipe(
        Effect.catchTags({
          BotNoModelError: () =>
            Effect.logDebug("Skipped bot home chat creation; no provider model configured", {
              projectId: finalProject.id,
            }).pipe(Effect.as(null)),
        }),
        Effect.catch((error) =>
          Effect.logWarning("Failed to auto-create bot home chat", {
            projectId: finalProject.id,
            error: error._tag,
          }).pipe(Effect.as(null)),
        ),
      );

      if (homeResult?.created === true) {
        yield* commitBotFiles(claimed.folder, "chore(bot): set home chat");
      }

      return yield* buildBotDetail(finalProject);
    },
    (effect) => Effect.mapError(effect, asBotError("create")),
  );

  const updateFiles: BotService["Service"]["updateFiles"] = Effect.fn("BotService.updateFiles")(
    function* (input) {
      const project = yield* requireBotProject(input.projectId);
      const memoryRoot = path.resolve(project.workspaceRoot, BOT_MEMORY_DIRNAME);

      if (input.memoryFiles !== undefined) {
        for (const patch of input.memoryFiles) {
          const targetPath = path.resolve(memoryRoot, patch.relativePath);
          const relFromRoot = path.relative(memoryRoot, targetPath);
          if (relFromRoot === "" || relFromRoot.startsWith("..") || path.isAbsolute(relFromRoot)) {
            return yield* new BotInvalidPathError({
              projectId: project.id,
              relativePath: patch.relativePath,
            });
          }
        }
      }

      if (input.soul !== undefined) {
        yield* fileSystem.writeFileString(
          path.join(project.workspaceRoot, BOT_SOUL_FILENAME),
          input.soul,
        );
      }
      if (input.memory !== undefined) {
        yield* fileSystem.writeFileString(
          path.join(project.workspaceRoot, BOT_MEMORY_FILENAME),
          input.memory,
        );
      }
      if (input.purpose !== undefined) {
        const currentMetadata = yield* readMetadata(project);
        yield* writeMetadata(project.workspaceRoot, {
          ...currentMetadata,
          purpose: input.purpose.trim(),
        });
      }
      if (input.memoryFiles !== undefined) {
        for (const patch of input.memoryFiles) {
          const targetPath = path.resolve(memoryRoot, patch.relativePath);
          if (patch.content === null) {
            yield* fileSystem.remove(targetPath).pipe(
              Effect.catchIf(
                (error) => error.reason._tag === "NotFound",
                () => Effect.void,
              ),
            );
          } else {
            yield* fileSystem.makeDirectory(path.dirname(targetPath), { recursive: true });
            yield* fileSystem.writeFileString(targetPath, patch.content);
          }
        }
      }

      yield* botContext.invalidateProject(project.id);

      if (input.commit !== false) {
        yield* commitBotFiles(project.workspaceRoot, "chore(bot): update persona and memory");
      }

      return yield* buildBotDetail(project);
    },
    (effect, input) => Effect.mapError(effect, asBotError("update-files", input.projectId)),
  );

  const ensureHomeChat: BotService["Service"]["ensureHomeChat"] = Effect.fn(
    "BotService.ensureHomeChat",
  )(
    function* (input) {
      const project = yield* requireBotProject(input.projectId);
      return yield* ensureHomeChatInternal(project);
    },
    (effect, input) => Effect.mapError(effect, asBotError("ensure-home-chat", input.projectId)),
  );

  const consolidateMemory: BotService["Service"]["consolidateMemory"] = Effect.fn(
    "BotService.consolidateMemory",
  )(
    function* (input) {
      const project = yield* requireBotProject(input.projectId);
      const detail = yield* buildBotDetail(project);
      const modelSelection = yield* resolveBotModelSelection(project, input.modelSelection);

      const activeThreads = yield* projectionStore.listActiveThreads(project.id);
      const recentThreads = [...activeThreads]
        .filter((thread) => thread.title !== "Consolidate memory")
        .sort((a, b) => DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt))
        .slice(0, CONSOLIDATION_MAX_THREADS);

      const threadSections: string[] = [];
      let totalChars = 0;
      for (const thread of recentThreads) {
        if (totalChars >= CONSOLIDATION_MAX_CHARS) break;
        const snapshot = yield* projectionStore
          .getThreadSnapshotWindow(thread.id, {
            rowLimit: 30,
            userTurnLimit: 6,
            deferWork: true,
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (snapshot === null) continue;

        const lines: string[] = [];
        const seenMessageIds = new Set<string>();
        for (const message of snapshot.projection.messages) {
          if (message.role !== "user" && message.role !== "assistant") continue;
          const trimmed = message.text.trim();
          if (trimmed.length === 0) continue;
          seenMessageIds.add(message.id);
          lines.push(`[${message.role}] ${trimmed.slice(0, 1200)}`);
        }
        for (const item of snapshot.projection.turnItems) {
          if (item.type !== "assistant_message") continue;
          if (seenMessageIds.has(item.messageId)) continue;
          const trimmed = item.text.trim();
          if (trimmed.length === 0) continue;
          seenMessageIds.add(item.messageId);
          lines.push(`[assistant] ${trimmed.slice(0, 1200)}`);
        }
        if (lines.length === 0) continue;

        const section = `### Thread: ${thread.title} (${thread.id})\n${lines.slice(-10).join("\n")}`;
        const remaining = CONSOLIDATION_MAX_CHARS - totalChars;
        const clipped = section.slice(0, remaining);
        threadSections.push(clipped);
        totalChars += clipped.length;
      }

      const prompt = buildConsolidationPrompt({
        botTitle: project.title,
        maxMemoryBytes: detail.metadata.memory.maxMemoryBytes,
        memoryFiles: detail.memoryFiles.map((file) => file.relativePath),
        recentThreadsSummary: threadSections.join("\n\n"),
      });

      const currentSettings = yield* settings.getSettings;
      const { settings: defaults } = resolveProjectSettings(currentSettings, project.id, project);
      const uuid = yield* random.uuidV4();

      const launched = yield* launches.launch({
        commandId: CommandId.make(`bot-consolidate:${project.id}:${uuid}`),
        threadId: ThreadId.make(uuid),
        projectId: project.id,
        title: "Consolidate memory",
        titleRenamed: true,
        modelSelection,
        runtimeMode: defaults.defaultRuntimeMode,
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        initialMessage: {
          messageId: MessageId.make(`bot-consolidate-msg:${uuid}`),
          text: prompt,
          attachments: [],
        },
        createdBy: "user",
        creationSource: "server",
      });

      return { threadId: launched.threadId };
    },
    (effect, input) => Effect.mapError(effect, asBotError("consolidate-memory", input.projectId)),
  );

  const deleteBot: BotService["Service"]["delete"] = Effect.fn("BotService.delete")(
    function* (input) {
      const project = yield* requireBotProject(input.projectId);
      const uuid = yield* random.uuidV4();

      yield* projects.delete({
        commandId: CommandId.make(`bot-delete:${project.id}:${uuid}`),
        projectId: project.id,
        force: true,
      });

      yield* botContext.invalidateProject(project.id);

      if (
        input.deleteFiles === true &&
        isDirectBotWorkspace(project.workspaceRoot, botsRoot, path)
      ) {
        yield* fileSystem
          .remove(project.workspaceRoot, { recursive: true })
          .pipe(Effect.ignoreCause);
      }

      return { deleted: true };
    },
    (effect, input) => Effect.mapError(effect, asBotError("delete", input.projectId)),
  );

  return BotService.of({
    list,
    get,
    create,
    updateFiles,
    ensureHomeChat,
    consolidateMemory,
    delete: deleteBot,
  });
});

export const layer = Layer.effect(BotService, make);
