import {
  BotMetadata,
  DEFAULT_BOT_MAX_MEMORY_BYTES,
  DEFAULT_BOT_MAX_SOUL_BYTES,
  type Project,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";
import {
  BOT_MEMORY_DIRNAME,
  BOT_MEMORY_FILENAME,
  BOT_METADATA_FILENAME,
  BOT_SOUL_FILENAME,
  botSlugFromName,
  botsFolderRoot,
  buildBotContextBlock,
  buildDelegatedBotContextBlock,
  buildMentionedBotContextBlock,
  isDirectBotWorkspace,
} from "./botTemplates.ts";

const MAX_MENTIONED_BOTS_PER_TURN = 5;

const decodeBotMetadata = Schema.decodeUnknownOption(Schema.fromJsonString(BotMetadata));

interface DeliveredBotEntry {
  readonly projectId: ProjectId;
  readonly hash: string;
}

export interface BotTurnContextDelivery {
  readonly context: string;
  readonly commit: (acceptedNativeThreadId?: string | null) => Effect.Effect<void>;
}

export interface DelegatedBotContext {
  readonly project: Project;
  readonly slug: string;
  readonly title: string;
  readonly purpose: string;
  readonly contextBlock: string;
}

const NO_BOT_DELIVERY: BotTurnContextDelivery = {
  context: "",
  commit: () => Effect.void,
};

export class BotContextService extends Context.Service<
  BotContextService,
  {
    readonly botsRoot: string;
    readonly prepareTurnContext: (input: {
      readonly threadId: ThreadId;
      readonly projectId: ProjectId;
      readonly providerThreadId: string;
      readonly nativeThreadId: string | null;
      readonly compactionCount: number;
    }) => Effect.Effect<BotTurnContextDelivery>;
    readonly prepareMentionedBotsContext: (input: {
      readonly projectIds: ReadonlyArray<ProjectId>;
      readonly excludeProjectId?: ProjectId | null;
    }) => Effect.Effect<string>;
    readonly loadDelegatedBotContext: (
      projectId: ProjectId,
    ) => Effect.Effect<Option.Option<DelegatedBotContext>>;
    readonly invalidateProject: (projectId: ProjectId) => Effect.Effect<void>;
  }
>()("t3/bots/BotContextService") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const digest = yield* Digest.Digest;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projects = yield* ProjectService.ProjectService;

  const botsRoot = botsFolderRoot(config.baseDir, path);
  const deliveredCache = new Map<string, DeliveredBotEntry>();

  const nativeKey = (threadId: ThreadId, nativeThreadId: string, compactionCount: number) =>
    `${threadId}:native:${nativeThreadId}:${compactionCount}`;

  const providerThreadKey = (
    threadId: ThreadId,
    providerThreadId: string,
    compactionCount: number,
  ) => `${threadId}:pt:${providerThreadId}:${compactionCount}`;

  const readOptionalText = (filePath: string) =>
    fileSystem.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));

  const listMemoryFiles = Effect.fn("BotContextService.listMemoryFiles")(function* (
    botDir: string,
  ) {
    const queue: Array<{ readonly dir: string; readonly prefix: string }> = [
      { dir: path.join(botDir, BOT_MEMORY_DIRNAME), prefix: "" },
    ];
    const files: string[] = [];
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
          files.push(relPath);
        }
      }
    }
    return files.sort((a, b) => a.localeCompare(b));
  });

  const invalidateProject: BotContextService["Service"]["invalidateProject"] = (projectId) =>
    Effect.sync(() => {
      for (const [key, entry] of deliveredCache) {
        if (entry.projectId === projectId) {
          deliveredCache.delete(key);
        }
      }
    }).pipe(Effect.withSpan("BotContextService.invalidateProject"));

  const readBotWorkspace = Effect.fn("BotContextService.readBotWorkspace")(function* (
    projectId: ProjectId,
  ) {
    const project = yield* projects
      .getById(projectId)
      .pipe(Effect.orElseSucceed(() => Option.none()));
    if (Option.isNone(project)) {
      return Option.none();
    }
    const workspaceRoot = project.value.workspaceRoot;
    if (!isDirectBotWorkspace(workspaceRoot, botsRoot, path)) {
      return Option.none();
    }

    const [metadataRaw, soul, memory, memoryFiles] = yield* Effect.all(
      [
        readOptionalText(path.join(workspaceRoot, BOT_METADATA_FILENAME)),
        readOptionalText(path.join(workspaceRoot, BOT_SOUL_FILENAME)),
        readOptionalText(path.join(workspaceRoot, BOT_MEMORY_FILENAME)),
        listMemoryFiles(workspaceRoot),
      ],
      { concurrency: "unbounded" },
    );

    const parsedMetadata = Option.getOrUndefined(decodeBotMetadata(metadataRaw));
    const slug = parsedMetadata?.slug ?? botSlugFromName(path.basename(workspaceRoot));
    const purpose = parsedMetadata?.purpose ?? "";
    const maxSoulBytes = parsedMetadata?.memory.maxSoulBytes ?? DEFAULT_BOT_MAX_SOUL_BYTES;
    const maxMemoryBytes = parsedMetadata?.memory.maxMemoryBytes ?? DEFAULT_BOT_MAX_MEMORY_BYTES;
    return Option.some({
      project: project.value,
      workspaceRoot,
      slug,
      purpose,
      soul,
      memory,
      memoryFiles,
      maxSoulBytes,
      maxMemoryBytes,
    });
  });

  const prepareTurnContext: BotContextService["Service"]["prepareTurnContext"] = Effect.fn(
    "BotContextService.prepareTurnContext",
  )(function* (input) {
    const loaded = yield* readBotWorkspace(input.projectId);
    if (Option.isNone(loaded)) {
      return NO_BOT_DELIVERY;
    }
    const { project, slug, purpose, soul, memory, memoryFiles, maxSoulBytes, maxMemoryBytes } =
      loaded.value;

    const hashBytes = new TextEncoder().encode(
      `${soul}\0${memory}\0${purpose}\0${memoryFiles.join(",")}`,
    );
    const hash = yield* digest.digest(Digest.sha256, hashBytes).pipe(Effect.map(Hex.encode));

    const preTurnKey =
      input.nativeThreadId != null && input.nativeThreadId.length > 0
        ? nativeKey(input.threadId, input.nativeThreadId, input.compactionCount)
        : providerThreadKey(input.threadId, input.providerThreadId, input.compactionCount);
    const cached = deliveredCache.get(preTurnKey);
    if (cached !== undefined && cached.hash === hash) {
      return NO_BOT_DELIVERY;
    }

    const context = buildBotContextBlock({
      slug,
      title: project.title,
      purpose,
      soul,
      memory,
      memoryFiles,
      maxSoulBytes,
      maxMemoryBytes,
    });

    return {
      context,
      commit: (acceptedNativeThreadId) =>
        Effect.sync(() => {
          const entry: DeliveredBotEntry = { projectId: input.projectId, hash };
          deliveredCache.set(preTurnKey, entry);
          if (acceptedNativeThreadId != null && acceptedNativeThreadId.length > 0) {
            deliveredCache.set(
              nativeKey(input.threadId, acceptedNativeThreadId, input.compactionCount),
              entry,
            );
          }
        }),
    };
  });

  const prepareMentionedBotsContext: BotContextService["Service"]["prepareMentionedBotsContext"] =
    Effect.fn("BotContextService.prepareMentionedBotsContext")(function* (input) {
      const uniqueIds: ProjectId[] = [];
      const seen = new Set<ProjectId>();
      for (const projectId of input.projectIds) {
        if (input.excludeProjectId != null && projectId === input.excludeProjectId) continue;
        if (seen.has(projectId)) continue;
        seen.add(projectId);
        uniqueIds.push(projectId);
        if (uniqueIds.length >= MAX_MENTIONED_BOTS_PER_TURN) break;
      }
      if (uniqueIds.length === 0) return "";
      const loaded = yield* Effect.forEach(uniqueIds, readBotWorkspace, {
        concurrency: "unbounded",
      });
      return loaded
        .flatMap((entry) =>
          Option.isNone(entry)
            ? []
            : [
                buildMentionedBotContextBlock({
                  projectId: entry.value.project.id,
                  slug: entry.value.slug,
                  title: entry.value.project.title,
                  purpose: entry.value.purpose,
                  workspaceRoot: entry.value.workspaceRoot,
                  soul: entry.value.soul,
                  memory: entry.value.memory,
                  memoryFiles: entry.value.memoryFiles,
                  maxSoulBytes: entry.value.maxSoulBytes,
                  maxMemoryBytes: entry.value.maxMemoryBytes,
                }),
              ],
        )
        .join("\n\n");
    });

  const loadDelegatedBotContext: BotContextService["Service"]["loadDelegatedBotContext"] =
    Effect.fn("BotContextService.loadDelegatedBotContext")(function* (projectId) {
      const loaded = yield* readBotWorkspace(projectId);
      if (Option.isNone(loaded)) {
        return Option.none();
      }
      const {
        project,
        workspaceRoot,
        slug,
        purpose,
        soul,
        memory,
        memoryFiles,
        maxSoulBytes,
        maxMemoryBytes,
      } = loaded.value;
      return Option.some({
        project,
        slug,
        title: project.title,
        purpose,
        contextBlock: buildDelegatedBotContextBlock({
          projectId: project.id,
          slug,
          title: project.title,
          purpose,
          workspaceRoot,
          soul,
          memory,
          memoryFiles,
          maxSoulBytes,
          maxMemoryBytes,
        }),
      });
    });

  return BotContextService.of({
    botsRoot,
    prepareTurnContext,
    prepareMentionedBotsContext,
    loadDelegatedBotContext,
    invalidateProject,
  });
});

export const layer = Layer.effect(BotContextService, make);
