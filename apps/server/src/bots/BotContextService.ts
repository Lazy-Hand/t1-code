import {
  BotMetadata,
  DEFAULT_BOT_MAX_MEMORY_BYTES,
  DEFAULT_BOT_MAX_SOUL_BYTES,
  ProjectId,
  ThreadId,
  type Project,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";
import {
  BOT_MEMORY_DIRNAME,
  BOT_MEMORY_FILENAME,
  BOT_METADATA_FILENAME,
  BOT_SOUL_FILENAME,
  MAX_BOT_ARCHIVE_FILES_IN_PROMPT,
  botSlugFromName,
  botsFolderRoot,
  buildBotContextBlock,
  buildDelegatedBotContextBlock,
  buildMentionedBotContextBlock,
  buildMentionedBotStubBlock,
  isDirectBotWorkspace,
} from "./botTemplates.ts";

const MAX_MENTIONED_BOTS_PER_TURN = 5;
const MAX_DELIVERED_CACHE_ENTRIES = 2_048;
const MAX_PERSISTED_DELIVERIES = 10_000;
const PRUNE_PERSISTED_EVERY_N_WRITES = 256;

const decodeBotMetadata = Schema.decodeUnknownOption(Schema.fromJsonString(BotMetadata));

interface DeliveredBotEntry {
  readonly cacheKey: string;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly providerThreadId: string;
  readonly nativeThreadId: string | null;
  readonly compactionCount: number;
  readonly kind: "turn" | "mention";
  readonly hash: string;
  readonly updatedAt: number;
}

interface DeliveryRow {
  readonly cache_key: string;
  readonly thread_id: string;
  readonly project_id: string;
  readonly provider_thread_id: string;
  readonly native_thread_id: string | null;
  readonly compaction_count: number;
  readonly kind: string;
  readonly content_hash: string;
  readonly updated_at: number;
}

interface DeliveryWriteSpec {
  readonly ptKey: string;
  readonly nativeKeyFor: (nativeThreadId: string) => string;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly providerThreadId: string;
  readonly compactionCount: number;
  readonly kind: "turn" | "mention";
  readonly hash: string;
}

interface LoadedBotWorkspace {
  readonly project: Project;
  readonly workspaceRoot: string;
  readonly slug: string;
  readonly purpose: string;
  readonly soul: string;
  readonly memory: string;
  readonly memoryFiles: ReadonlyArray<string>;
  readonly displayMemoryFiles: ReadonlyArray<string>;
  readonly maxSoulBytes: number;
  readonly maxMemoryBytes: number;
}

export interface BotTurnContextDelivery {
  readonly context: string;
  readonly commit: (acceptedNativeThreadId?: string | null) => Effect.Effect<void>;
  readonly rollback: () => Effect.Effect<void>;
}

export interface DelegatedBotContext {
  readonly project: Project;
  readonly slug: string;
  readonly title: string;
  readonly purpose: string;
  readonly contextBlock: string;
}

export const NO_BOT_DELIVERY: BotTurnContextDelivery = {
  context: "",
  commit: () => Effect.void,
  rollback: () => Effect.void,
};

const normalizeNativeThreadId = (nativeThreadId: string | null | undefined): string | null =>
  nativeThreadId != null && nativeThreadId.length > 0 ? nativeThreadId : null;

export class BotContextService extends Context.Service<
  BotContextService,
  {
    readonly botsRoot: string;
    readonly prepareTurnContext: (input: {
      readonly threadId: ThreadId;
      readonly projectId: ProjectId;
      readonly delegatedBotProjectId?: ProjectId | null;
      readonly providerThreadId: string;
      readonly nativeThreadId: string | null;
      readonly compactionCount: number;
      readonly forceFreshNativeSession?: boolean;
    }) => Effect.Effect<BotTurnContextDelivery>;
    readonly prepareMentionedBotsContext: (input: {
      readonly threadId: ThreadId;
      readonly providerThreadId: string;
      readonly nativeThreadId: string | null;
      readonly compactionCount: number;
      readonly projectIds: ReadonlyArray<ProjectId>;
      readonly excludeProjectId?: ProjectId | null;
      readonly maxContextBytes?: number;
      readonly forceFreshNativeSession?: boolean;
    }) => Effect.Effect<BotTurnContextDelivery>;
    readonly loadDelegatedBotContext: (
      projectId: ProjectId,
    ) => Effect.Effect<Option.Option<DelegatedBotContext>>;
    readonly invalidateProject: (projectId: ProjectId) => Effect.Effect<void>;
    readonly invalidateThreadSession: (input: {
      readonly threadId: ThreadId;
      readonly providerThreadId: string;
      readonly nativeThreadId?: string | null;
    }) => Effect.Effect<void>;
  }
>()("t3/bots/BotContextService") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const digest = yield* Digest.Digest;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projects = yield* ProjectService.ProjectService;
  const sqlOption = yield* Effect.serviceOption(SqlClient.SqlClient);

  const botsRoot = botsFolderRoot(config.baseDir, path);
  const deliveredCache = new Map<string, DeliveredBotEntry>();
  let persistedWrites = 0;

  const turnNativeKey = (threadId: ThreadId, nativeThreadId: string, compactionCount: number) =>
    `turn:${threadId}:native:${nativeThreadId}:${compactionCount}`;

  const turnProviderThreadKey = (
    threadId: ThreadId,
    providerThreadId: string,
    compactionCount: number,
  ) => `turn:${threadId}:pt:${providerThreadId}:${compactionCount}`;

  const mentionNativeKey = (
    threadId: ThreadId,
    nativeThreadId: string,
    compactionCount: number,
    projectId: ProjectId,
  ) => `mention:${threadId}:native:${nativeThreadId}:${compactionCount}:${projectId}`;

  const mentionProviderThreadKey = (
    threadId: ThreadId,
    providerThreadId: string,
    compactionCount: number,
    projectId: ProjectId,
  ) => `mention:${threadId}:pt:${providerThreadId}:${compactionCount}:${projectId}`;

  const lruGet = (key: string): DeliveredBotEntry | undefined => {
    const entry = deliveredCache.get(key);
    if (entry === undefined) return undefined;
    deliveredCache.delete(key);
    deliveredCache.set(key, entry);
    return entry;
  };

  const lruSet = (key: string, entry: DeliveredBotEntry) => {
    if (deliveredCache.has(key)) {
      deliveredCache.delete(key);
    }
    deliveredCache.set(key, entry);
    while (deliveredCache.size > MAX_DELIVERED_CACHE_ENTRIES) {
      const oldestKey = deliveredCache.keys().next().value;
      if (oldestKey === undefined) break;
      deliveredCache.delete(oldestKey);
    }
  };

  const rowToEntry = (row: DeliveryRow): DeliveredBotEntry | undefined => {
    if (row.kind !== "turn" && row.kind !== "mention") return undefined;
    return {
      cacheKey: row.cache_key,
      threadId: ThreadId.make(row.thread_id),
      projectId: ProjectId.make(row.project_id),
      providerThreadId: row.provider_thread_id,
      nativeThreadId: row.native_thread_id,
      compactionCount: row.compaction_count,
      kind: row.kind,
      hash: row.content_hash,
      updatedAt: row.updated_at,
    };
  };

  const getCacheEntry = Effect.fn("BotContextService.getCacheEntry")(function* (key: string) {
    const cached = lruGet(key);
    if (cached !== undefined) return cached;
    if (Option.isNone(sqlOption)) return undefined;
    const rows = yield* sqlOption.value<DeliveryRow>`
      SELECT
        cache_key,
        thread_id,
        project_id,
        provider_thread_id,
        native_thread_id,
        compaction_count,
        kind,
        content_hash,
        updated_at
      FROM bot_context_deliveries
      WHERE cache_key = ${key}
    `.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<DeliveryRow>));
    const row = rows[0];
    if (row === undefined) return undefined;
    const entry = rowToEntry(row);
    if (entry === undefined) return undefined;
    lruSet(key, entry);
    return entry;
  });

  const writeCacheEntry = Effect.fn("BotContextService.writeCacheEntry")(function* (
    entry: DeliveredBotEntry,
  ) {
    lruSet(entry.cacheKey, entry);
    if (Option.isNone(sqlOption)) return;
    const sql = sqlOption.value;
    yield* sql`
      INSERT INTO bot_context_deliveries (
        cache_key,
        thread_id,
        project_id,
        provider_thread_id,
        native_thread_id,
        compaction_count,
        kind,
        content_hash,
        updated_at
      ) VALUES (
        ${entry.cacheKey},
        ${entry.threadId},
        ${entry.projectId},
        ${entry.providerThreadId},
        ${entry.nativeThreadId},
        ${entry.compactionCount},
        ${entry.kind},
        ${entry.hash},
        ${entry.updatedAt}
      )
      ON CONFLICT(cache_key) DO UPDATE SET
        thread_id = excluded.thread_id,
        project_id = excluded.project_id,
        provider_thread_id = excluded.provider_thread_id,
        native_thread_id = excluded.native_thread_id,
        compaction_count = excluded.compaction_count,
        kind = excluded.kind,
        content_hash = excluded.content_hash,
        updated_at = excluded.updated_at
    `.pipe(Effect.ignoreCause);
    persistedWrites += 1;
    if (persistedWrites >= PRUNE_PERSISTED_EVERY_N_WRITES) {
      persistedWrites = 0;
      yield* sql`
        DELETE FROM bot_context_deliveries
        WHERE cache_key NOT IN (
          SELECT cache_key FROM bot_context_deliveries
          ORDER BY updated_at DESC
          LIMIT ${MAX_PERSISTED_DELIVERIES}
        )
      `.pipe(Effect.ignoreCause);
    }
  });

  const deleteCacheEntry = Effect.fn("BotContextService.deleteCacheEntry")(function* (key: string) {
    deliveredCache.delete(key);
    if (Option.isNone(sqlOption)) return;
    yield* sqlOption.value`
      DELETE FROM bot_context_deliveries
      WHERE cache_key = ${key}
    `.pipe(Effect.ignoreCause);
  });

  const checkCacheHit = Effect.fn("BotContextService.checkCacheHit")(function* (input: {
    readonly ptKey: string;
    readonly nativeKey: string | null;
    readonly nativeThreadId: string | null;
    readonly hash: string;
  }) {
    if (input.nativeKey !== null && input.nativeThreadId !== null) {
      const nativeEntry = yield* getCacheEntry(input.nativeKey);
      if (nativeEntry !== undefined) {
        return nativeEntry.hash === input.hash;
      }
      // A provider that assigned nativeThreadId after startTurn promoted its initial ptKey entry.
      const ptEntry = yield* getCacheEntry(input.ptKey);
      if (ptEntry !== undefined && ptEntry.nativeThreadId === null && ptEntry.hash === input.hash) {
        const updatedAt = yield* Clock.currentTimeMillis;
        yield* writeCacheEntry({
          ...ptEntry,
          nativeThreadId: input.nativeThreadId,
          updatedAt,
        });
        yield* writeCacheEntry({
          ...ptEntry,
          cacheKey: input.nativeKey,
          nativeThreadId: input.nativeThreadId,
          updatedAt,
        });
        return true;
      }
      return false;
    }
    const ptEntry = yield* getCacheEntry(input.ptKey);
    return ptEntry !== undefined && ptEntry.hash === input.hash;
  });

  const makeDelivery = (
    context: string,
    specs: ReadonlyArray<DeliveryWriteSpec>,
  ): BotTurnContextDelivery => {
    let committedSnapshot: Array<{
      readonly key: string;
      readonly prev: DeliveredBotEntry | undefined;
    }> | null = null;
    return {
      context,
      commit: Effect.fn("BotContextService.deliveryCommit")(function* (acceptedNativeThreadId) {
        if (specs.length === 0 || committedSnapshot !== null) return;
        const boundNativeId = normalizeNativeThreadId(acceptedNativeThreadId);
        const updatedAt = yield* Clock.currentTimeMillis;
        const snapshot: Array<{
          readonly key: string;
          readonly prev: DeliveredBotEntry | undefined;
        }> = [];
        const seenKeys = new Set<string>();
        for (const spec of specs) {
          const keysToWrite =
            boundNativeId === null ? [spec.ptKey] : [spec.ptKey, spec.nativeKeyFor(boundNativeId)];
          for (const key of keysToWrite) {
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              snapshot.push({ key, prev: yield* getCacheEntry(key) });
            }
            yield* writeCacheEntry({
              cacheKey: key,
              threadId: spec.threadId,
              projectId: spec.projectId,
              providerThreadId: spec.providerThreadId,
              nativeThreadId: boundNativeId,
              compactionCount: spec.compactionCount,
              kind: spec.kind,
              hash: spec.hash,
              updatedAt,
            });
          }
        }
        committedSnapshot = snapshot;
      }),
      rollback: Effect.fn("BotContextService.deliveryRollback")(function* () {
        if (committedSnapshot === null) return;
        const snapshot = committedSnapshot;
        committedSnapshot = null;
        for (const item of snapshot) {
          if (item.prev === undefined) {
            yield* deleteCacheEntry(item.key);
          } else {
            yield* writeCacheEntry(item.prev);
          }
        }
      }),
    };
  };

  const readOptionalText = (filePath: string) =>
    fileSystem.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));

  const listMemoryFiles = Effect.fn("BotContextService.listMemoryFiles")(function* (
    botDir: string,
  ) {
    const queue: Array<{ readonly dir: string; readonly prefix: string }> = [
      { dir: path.join(botDir, BOT_MEMORY_DIRNAME), prefix: "" },
    ];
    const files: Array<{ readonly relPath: string; readonly mtimeMs: number }> = [];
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
          const mtimeMs = Option.match(stat.mtime, {
            onNone: () => 0,
            onSome: (mtime) => mtime.getTime(),
          });
          files.push({ relPath, mtimeMs });
        }
      }
    }
    const sortedAlpha = [...files].sort((a, b) => a.relPath.localeCompare(b.relPath));
    const memoryFiles = sortedAlpha.map((entry) => entry.relPath);
    const displayMemoryFiles =
      sortedAlpha.length <= MAX_BOT_ARCHIVE_FILES_IN_PROMPT
        ? memoryFiles
        : [...sortedAlpha]
            .sort((a, b) => b.mtimeMs - a.mtimeMs || a.relPath.localeCompare(b.relPath))
            .slice(0, MAX_BOT_ARCHIVE_FILES_IN_PROMPT)
            .map((entry) => entry.relPath);
    return { memoryFiles, displayMemoryFiles };
  });

  const invalidateProject: BotContextService["Service"]["invalidateProject"] = Effect.fn(
    "BotContextService.invalidateProject",
  )(function* (projectId) {
    for (const [key, entry] of deliveredCache) {
      if (entry.projectId === projectId) {
        deliveredCache.delete(key);
      }
    }
    if (Option.isSome(sqlOption)) {
      yield* sqlOption.value`
        DELETE FROM bot_context_deliveries
        WHERE project_id = ${projectId}
      `.pipe(Effect.ignoreCause);
    }
  });

  const invalidateThreadSession: BotContextService["Service"]["invalidateThreadSession"] =
    Effect.fn("BotContextService.invalidateThreadSession")(function* (input) {
      const normalizedNativeId = normalizeNativeThreadId(input.nativeThreadId);
      for (const [key, entry] of deliveredCache) {
        if (
          entry.threadId === input.threadId &&
          (entry.providerThreadId === input.providerThreadId ||
            (normalizedNativeId !== null && entry.nativeThreadId === normalizedNativeId))
        ) {
          deliveredCache.delete(key);
        }
      }
      if (Option.isSome(sqlOption)) {
        yield* (
          normalizedNativeId === null
            ? sqlOption.value`
              DELETE FROM bot_context_deliveries
              WHERE thread_id = ${input.threadId}
                AND provider_thread_id = ${input.providerThreadId}
            `
            : sqlOption.value`
              DELETE FROM bot_context_deliveries
              WHERE thread_id = ${input.threadId}
                AND (
                  provider_thread_id = ${input.providerThreadId}
                  OR native_thread_id = ${normalizedNativeId}
                )
            `
        ).pipe(Effect.ignoreCause);
      }
    });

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

    const [metadataRaw, soul, memory, { memoryFiles, displayMemoryFiles }] = yield* Effect.all(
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
      displayMemoryFiles,
      maxSoulBytes,
      maxMemoryBytes,
    });
  });

  const hashBotWorkspace = (bot: LoadedBotWorkspace) => {
    const hashBytes = new TextEncoder().encode(
      `${bot.project.title}\0${bot.soul}\0${bot.memory}\0${bot.purpose}\0${bot.maxSoulBytes}\0${bot.maxMemoryBytes}\0${bot.memoryFiles.join("\0")}`,
    );
    return digest.digest(Digest.sha256, hashBytes).pipe(Effect.map(Hex.encode));
  };

  const prepareTurnContext: BotContextService["Service"]["prepareTurnContext"] = Effect.fn(
    "BotContextService.prepareTurnContext",
  )(function* (input) {
    const targetProjectId = input.delegatedBotProjectId ?? input.projectId;
    const loaded = yield* readBotWorkspace(targetProjectId);
    if (Option.isNone(loaded)) {
      return NO_BOT_DELIVERY;
    }
    const bot = loaded.value;
    const hash = yield* hashBotWorkspace(bot);

    const normalizedNativeId = normalizeNativeThreadId(input.nativeThreadId);
    const ptKey = turnProviderThreadKey(
      input.threadId,
      input.providerThreadId,
      input.compactionCount,
    );
    const nKey =
      normalizedNativeId === null
        ? null
        : turnNativeKey(input.threadId, normalizedNativeId, input.compactionCount);

    if (
      !input.forceFreshNativeSession &&
      (yield* checkCacheHit({
        ptKey,
        nativeKey: nKey,
        nativeThreadId: normalizedNativeId,
        hash,
      }))
    ) {
      return NO_BOT_DELIVERY;
    }

    const templateInput = {
      slug: bot.slug,
      title: bot.project.title,
      purpose: bot.purpose,
      soul: bot.soul,
      memory: bot.memory,
      memoryFiles: bot.displayMemoryFiles,
      totalMemoryFiles: bot.memoryFiles.length,
      maxSoulBytes: bot.maxSoulBytes,
      maxMemoryBytes: bot.maxMemoryBytes,
    };
    const context =
      input.delegatedBotProjectId != null
        ? buildDelegatedBotContextBlock({
            ...templateInput,
            projectId: bot.project.id,
            workspaceRoot: bot.workspaceRoot,
          })
        : buildBotContextBlock(templateInput);

    return makeDelivery(context, [
      {
        ptKey,
        nativeKeyFor: (nativeId) => turnNativeKey(input.threadId, nativeId, input.compactionCount),
        threadId: input.threadId,
        projectId: bot.project.id,
        providerThreadId: input.providerThreadId,
        compactionCount: input.compactionCount,
        kind: "turn",
        hash,
      },
    ]);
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
      if (uniqueIds.length === 0) return NO_BOT_DELIVERY;
      const loaded = yield* Effect.forEach(uniqueIds, readBotWorkspace, {
        concurrency: "unbounded",
      });

      const normalizedNativeId = normalizeNativeThreadId(input.nativeThreadId);
      const blocks: string[] = [];
      const specs: DeliveryWriteSpec[] = [];
      let usedBytes = 0;

      for (const entry of loaded) {
        if (Option.isNone(entry)) continue;
        const bot = entry.value;
        const hash = yield* hashBotWorkspace(bot);
        const ptKey = mentionProviderThreadKey(
          input.threadId,
          input.providerThreadId,
          input.compactionCount,
          bot.project.id,
        );
        const nKey =
          normalizedNativeId === null
            ? null
            : mentionNativeKey(
                input.threadId,
                normalizedNativeId,
                input.compactionCount,
                bot.project.id,
              );
        const separator = blocks.length > 0 ? "\n\n" : "";

        if (
          !input.forceFreshNativeSession &&
          (yield* checkCacheHit({
            ptKey,
            nativeKey: nKey,
            nativeThreadId: normalizedNativeId,
            hash,
          }))
        ) {
          const stub = buildMentionedBotStubBlock({
            projectId: bot.project.id,
            slug: bot.slug,
            title: bot.project.title,
            workspaceRoot: bot.workspaceRoot,
            reason: "already_provided",
          });
          blocks.push(stub);
          usedBytes += Buffer.byteLength(separator + stub, "utf8");
          continue;
        }

        const fullBlock = buildMentionedBotContextBlock({
          projectId: bot.project.id,
          slug: bot.slug,
          title: bot.project.title,
          purpose: bot.purpose,
          workspaceRoot: bot.workspaceRoot,
          soul: bot.soul,
          memory: bot.memory,
          memoryFiles: bot.displayMemoryFiles,
          totalMemoryFiles: bot.memoryFiles.length,
          maxSoulBytes: bot.maxSoulBytes,
          maxMemoryBytes: bot.maxMemoryBytes,
        });
        const fullBytes = Buffer.byteLength(separator + fullBlock, "utf8");
        if (input.maxContextBytes !== undefined && usedBytes + fullBytes > input.maxContextBytes) {
          const stub = buildMentionedBotStubBlock({
            projectId: bot.project.id,
            slug: bot.slug,
            title: bot.project.title,
            workspaceRoot: bot.workspaceRoot,
            reason: "budget_exceeded",
          });
          blocks.push(stub);
          usedBytes += Buffer.byteLength(separator + stub, "utf8");
          continue;
        }

        blocks.push(fullBlock);
        usedBytes += fullBytes;
        specs.push({
          ptKey,
          nativeKeyFor: (nativeId) =>
            mentionNativeKey(input.threadId, nativeId, input.compactionCount, bot.project.id),
          threadId: input.threadId,
          projectId: bot.project.id,
          providerThreadId: input.providerThreadId,
          compactionCount: input.compactionCount,
          kind: "mention",
          hash,
        });
      }

      if (blocks.length === 0) return NO_BOT_DELIVERY;
      return makeDelivery(blocks.join("\n\n"), specs);
    });

  const loadDelegatedBotContext: BotContextService["Service"]["loadDelegatedBotContext"] =
    Effect.fn("BotContextService.loadDelegatedBotContext")(function* (projectId) {
      const loaded = yield* readBotWorkspace(projectId);
      if (Option.isNone(loaded)) {
        return Option.none();
      }
      const bot = loaded.value;
      return Option.some({
        project: bot.project,
        slug: bot.slug,
        title: bot.project.title,
        purpose: bot.purpose,
        contextBlock: buildDelegatedBotContextBlock({
          projectId: bot.project.id,
          slug: bot.slug,
          title: bot.project.title,
          purpose: bot.purpose,
          workspaceRoot: bot.workspaceRoot,
          soul: bot.soul,
          memory: bot.memory,
          memoryFiles: bot.displayMemoryFiles,
          totalMemoryFiles: bot.memoryFiles.length,
          maxSoulBytes: bot.maxSoulBytes,
          maxMemoryBytes: bot.maxMemoryBytes,
        }),
      });
    });

  return BotContextService.of({
    botsRoot,
    prepareTurnContext,
    prepareMentionedBotsContext,
    loadDelegatedBotContext,
    invalidateProject,
    invalidateThreadSession,
  });
});

export const layer = Layer.effect(BotContextService, make);
