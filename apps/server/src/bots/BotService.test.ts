import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  MessageId,
  ProjectId,
  ServerProvider,
  ThreadId,
  type OrchestrationV2AppThread,
} from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as GitManager from "../git/GitManager.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as BotContextService from "./BotContextService.ts";
import * as BotService from "./BotService.ts";
import {
  MAX_BOT_ARCHIVE_FILES_IN_PROMPT,
  buildBotContextBlock,
  buildMentionedBotContextBlock,
  truncateUtf8,
} from "./botTemplates.ts";

const decodeServerProvider = Schema.decodeUnknownSync(ServerProvider);

const DEFAULT_PROVIDER = decodeServerProvider({
  instanceId: "codex",
  driver: "codex",
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-04-10T00:00:00.000Z",
  models: [
    {
      slug: "gpt-5.4",
      name: "GPT-5.4",
      isCustom: false,
      isDefault: true,
      capabilities: null,
    },
  ],
});

interface FakeThreadRecord {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly updatedAt: DateTime.Utc;
  readonly deletedAt: DateTime.Utc | null;
  readonly messages: ReadonlyArray<{
    readonly id: MessageId;
    readonly role: "user" | "assistant";
    readonly text: string;
  }>;
  readonly turnItems: ReadonlyArray<{
    readonly type: "assistant_message";
    readonly messageId: MessageId;
    readonly text: string;
  }>;
}

interface TestState {
  providers: ReadonlyArray<ServerProvider>;
  readonly threads: Map<ThreadId, FakeThreadRecord>;
  readonly launches: Array<
    Parameters<ThreadLaunchService.ThreadLaunchService["Service"]["launch"]>[0]
  >;
}

const layerEnrichment = ProjectEnrichmentService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.succeed(RepositoryIdentityResolver.RepositoryIdentityResolver, {
        resolve: () => Effect.succeed(null),
      }),
      Layer.succeed(ProjectFaviconResolver.ProjectFaviconResolver, {
        invalidate: () => Effect.void,
        resolvePath: () => Effect.succeed(null),
      }),
    ),
  ),
);

const layerRealGit = GitVcsDriver.layer.pipe(Layer.provide(VcsProcess.layer));

const layerGitWorkflow = GitWorkflow.layer.pipe(
  Layer.provide(VcsDriverRegistry.layer.pipe(Layer.provide(VcsProcess.layer))),
  Layer.provide(Layer.mock(GitManager.GitManager)({})),
);

const buildTestLayer = (baseDir: string, state: TestState) => {
  const layerFakeProjectionStore = Layer.mock(ProjectionStore.ProjectionStoreV2)({
    findThread: (threadId) =>
      Effect.sync(() => {
        const record = state.threads.get(threadId);
        if (!record) return null;
        return {
          id: record.id,
          projectId: record.projectId,
          title: record.title,
          updatedAt: record.updatedAt,
          deletedAt: record.deletedAt,
        } as unknown as OrchestrationV2AppThread;
      }),
    listActiveThreads: (projectId) =>
      Effect.sync(
        () =>
          [...state.threads.values()]
            .filter(
              (record) =>
                record.deletedAt === null &&
                (projectId === undefined || record.projectId === projectId),
            )
            .map((record) => ({
              id: record.id,
              projectId: record.projectId,
              title: record.title,
              updatedAt: record.updatedAt,
            })) as unknown as ReturnType<
            ProjectionStore.ProjectionStoreV2["Service"]["listActiveThreads"]
          > extends Effect.Effect<infer A, infer _E>
            ? A
            : never,
      ),
    getThreadSnapshotWindow: (threadId) =>
      Effect.sync(() => {
        const record = state.threads.get(threadId);
        if (!record) {
          throw new Error(`Missing thread ${threadId}`);
        }
        return {
          projection: {
            messages: record.messages,
            turnItems: record.turnItems,
          },
        };
      }) as unknown as ReturnType<
        ProjectionStore.ProjectionStoreV2["Service"]["getThreadSnapshotWindow"]
      >,
  });

  const layerFakeThreadLaunch = Layer.mock(ThreadLaunchService.ThreadLaunchService)({
    launch: (input) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const threadId = input.threadId ?? ThreadId.make(`fake-${state.launches.length + 1}`);
        state.launches.push(input);
        state.threads.set(threadId, {
          id: threadId,
          projectId: input.projectId,
          title: input.title,
          updatedAt: now,
          deletedAt: null,
          messages: input.initialMessage
            ? [
                {
                  id:
                    input.initialMessage.messageId ??
                    MessageId.make(`msg-${state.launches.length}`),
                  role: "user",
                  text: input.initialMessage.text,
                },
              ]
            : [],
          turnItems: [],
        });
        return {
          threadId,
          resumed: false,
          projection: {} as never,
        };
      }),
  });

  const layerFakeProviderRegistry = Layer.mock(ProviderRegistry.ProviderRegistry)({
    getProviders: Effect.sync(() => state.providers),
  });

  return BotService.layer.pipe(
    Layer.provideMerge(BotContextService.layer),
    Layer.provideMerge(layerFakeProjectionStore),
    Layer.provideMerge(layerFakeThreadLaunch),
    Layer.provideMerge(layerFakeProviderRegistry),
    Layer.provideMerge(RuntimeLayer.layerProjectService),
    Layer.provideMerge(layerEnrichment),
    Layer.provideMerge(WorkspacePaths.layer),
    Layer.provideMerge(layerGitWorkflow),
    Layer.provideMerge(layerRealGit),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(ServerSettings.layerTest()),
    Layer.provideMerge(ServerConfig.layerTest(baseDir, baseDir)),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
};

const withBotHarness = <A, E>(
  body: (ctx: {
    readonly baseDir: string;
    readonly state: TestState;
  }) => Effect.Effect<
    A,
    E,
    | BotService.BotService
    | BotContextService.BotContextService
    | ProjectService.ProjectService
    | GitVcsDriver.GitVcsDriver
    | FileSystem.FileSystem
    | Path.Path
    | ServerConfig.ServerConfig
    | SqlClient.SqlClient
    | Digest.Digest
  >,
  initialProviders: ReadonlyArray<ServerProvider> = [DEFAULT_PROVIDER],
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-bots-test-" });
    const state: TestState = {
      providers: initialProviders,
      threads: new Map(),
      launches: [],
    };
    return yield* body({ baseDir, state }).pipe(Effect.provide(buildTestLayer(baseDir, state)));
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

it.effect("truncateUtf8 and buildBotContextBlock respect byte caps and quote slash commands", () =>
  Effect.sync(() => {
    const unicode = "你好世界🎉";
    const truncated = truncateUtf8(unicode, 7);
    assert.equal(Buffer.byteLength(truncated.text, "utf8") <= 7, true);
    assert.equal(truncated.text, "你好");
    assert.equal(truncated.truncated, true);

    const block = buildBotContextBlock({
      slug: "architect",
      title: "Architect",
      purpose: "Review /plan before coding",
      soul: "Always run /compact when crowded. Keep paths like /src/app.ts intact.",
      memory: "Use /review on PRs.",
      memoryFiles: ["README.md", "decisions.md"],
    });
    assert.include(block, `<bot_identity slug="architect" title="Architect">`);
    assert.include(block, "Purpose: Review /\u2060plan before coding");
    assert.include(block, "Always run /\u2060compact when crowded.");
    assert.include(block, "Keep paths like /src/app.ts intact.");
    assert.include(block, "Use /\u2060review on PRs.");
    assert.include(block, "- memory/README.md\n- memory/decisions.md");
  }),
);

it.effect(
  "BotContextService handles initial injection, provider switch, compaction, edits, and non-bot projects",
  () =>
    withBotHarness(({ baseDir }) =>
      Effect.gen(function* () {
        const botService = yield* BotService.BotService;
        const botContext = yield* BotContextService.BotContextService;
        const projects = yield* ProjectService.ProjectService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const created = yield* botService.create({
          name: "Architect",
          purpose: "System boundaries",
          template: "architect",
        });

        const threadId = ThreadId.make("thread-1");
        const firstDelivery = yield* botContext.prepareTurnContext({
          threadId,
          projectId: created.projectId,
          providerThreadId: "pt-provider-a",
          nativeThreadId: null,
          compactionCount: 0,
        });
        assert.include(firstDelivery.context, `<bot_identity slug="architect"`);
        assert.include(firstDelivery.context, "System boundaries");
        yield* firstDelivery.commit("native-a-1");

        // Second turn on Provider A with nativeThreadId should skip re-injection.
        const secondDelivery = yield* botContext.prepareTurnContext({
          threadId,
          projectId: created.projectId,
          providerThreadId: "pt-provider-a",
          nativeThreadId: "native-a-1",
          compactionCount: 0,
        });
        assert.equal(secondDelivery.context, "");

        // Same providerThreadId even if nativeThreadId stayed null should skip re-injection.
        const pendingSameProvider = yield* botContext.prepareTurnContext({
          threadId,
          projectId: created.projectId,
          providerThreadId: "pt-provider-a",
          nativeThreadId: null,
          compactionCount: 0,
        });
        assert.equal(pendingSameProvider.context, "");

        // Switching to Provider B starts with nativeThreadId: null on a new providerThreadId -> must re-inject!
        const switchedProvider = yield* botContext.prepareTurnContext({
          threadId,
          projectId: created.projectId,
          providerThreadId: "pt-provider-b",
          nativeThreadId: null,
          compactionCount: 0,
        });
        assert.include(switchedProvider.context, `<bot_identity slug="architect"`);
        yield* switchedProvider.commit("native-b-1");

        // Compaction on Provider B increments compactionCount -> must re-inject.
        const compacted = yield* botContext.prepareTurnContext({
          threadId,
          projectId: created.projectId,
          providerThreadId: "pt-provider-b",
          nativeThreadId: "native-b-1",
          compactionCount: 1,
        });
        assert.include(compacted.context, `<bot_memory>`);
        yield* compacted.commit("native-b-1");

        // Editing MEMORY.md on disk changes hash -> must re-inject even at same compactionCount.
        yield* fileSystem.writeFileString(
          path.join(created.workspaceRoot, "MEMORY.md"),
          "# Architect: Memory\n\n- Remember Effect TS v4.\n",
        );
        const afterEdit = yield* botContext.prepareTurnContext({
          threadId,
          projectId: created.projectId,
          providerThreadId: "pt-provider-b",
          nativeThreadId: "native-b-1",
          compactionCount: 1,
        });
        assert.include(afterEdit.context, "Remember Effect TS v4.");
        yield* afterEdit.commit("native-b-1");

        // Explicit invalidateProject forces re-injection even with unchanged files.
        yield* botContext.invalidateProject(created.projectId);
        const afterInvalidate = yield* botContext.prepareTurnContext({
          threadId,
          projectId: created.projectId,
          providerThreadId: "pt-provider-b",
          nativeThreadId: "native-b-1",
          compactionCount: 1,
        });
        assert.include(afterInvalidate.context, "Remember Effect TS v4.");

        // Non-bot regular project should return empty context.
        const regularDir = path.join(baseDir, "regular-repo");
        yield* fileSystem.makeDirectory(regularDir, { recursive: true });
        const regularProjectId = ProjectId.make("regular-proj-1");
        yield* projects.bootstrap({
          commandId: CommandId.make("bootstrap-regular"),
          projectId: regularProjectId,
          title: "Regular Repo",
          workspaceRoot: regularDir,
        });
        const nonBot = yield* botContext.prepareTurnContext({
          threadId,
          projectId: regularProjectId,
          providerThreadId: "pt-regular",
          nativeThreadId: null,
          compactionCount: 0,
        });
        assert.equal(nonBot.context, "");

        const reviewer = yield* botService.create({
          name: "Reviewer",
          purpose: "Find subtle regressions",
          template: "reviewer",
        });

        // prepareMentionedBotsContext renders <mentioned_bot>, deduplicates, and ignores regular/self.
        const projectThreadId = ThreadId.make("project-thread-1");
        const mentioned = yield* botContext.prepareMentionedBotsContext({
          threadId: projectThreadId,
          providerThreadId: "pt-project-1",
          nativeThreadId: "native-project-1",
          compactionCount: 0,
          projectIds: [reviewer.projectId, regularProjectId, created.projectId, reviewer.projectId],
          excludeProjectId: created.projectId,
        });
        assert.include(mentioned.context, `<mentioned_bot project_id="${reviewer.projectId}"`);
        assert.notInclude(mentioned.context, "Remember Effect TS v4.");
        assert.include(mentioned.context, "Find subtle regressions");
        assert.notInclude(mentioned.context, `slug="architect"`);
        assert.notInclude(mentioned.context, "Regular Repo");
        yield* mentioned.commit("native-project-1");

        // Second mention in the same session emits compact unchanged stub until compaction or edit.
        const mentionedAgain = yield* botContext.prepareMentionedBotsContext({
          threadId: projectThreadId,
          providerThreadId: "pt-project-1",
          nativeThreadId: "native-project-1",
          compactionCount: 0,
          projectIds: [reviewer.projectId],
          excludeProjectId: created.projectId,
        });
        assert.include(mentionedAgain.context, `unchanged="true"`);
        assert.notInclude(mentionedAgain.context, "<bot_identity");

        // Compaction re-injects full <mentioned_bot>.
        const mentionedAfterCompaction = yield* botContext.prepareMentionedBotsContext({
          threadId: projectThreadId,
          providerThreadId: "pt-project-1",
          nativeThreadId: "native-project-1",
          compactionCount: 1,
          projectIds: [reviewer.projectId],
          excludeProjectId: created.projectId,
        });
        assert.include(mentionedAfterCompaction.context, "<bot_identity");
        assert.notInclude(mentionedAfterCompaction.context, `unchanged="true"`);

        // Tight context budget degrades to budget_exceeded stub without caching full delivery.
        const budgetTightMention = yield* botContext.prepareMentionedBotsContext({
          threadId: ThreadId.make("project-thread-budget"),
          providerThreadId: "pt-budget",
          nativeThreadId: "native-budget",
          compactionCount: 0,
          projectIds: [reviewer.projectId],
          maxContextBytes: 64,
        });
        assert.include(budgetTightMention.context, `budget_exceeded="true"`);
        yield* budgetTightMention.commit("native-budget");
        const nextWithRoom = yield* botContext.prepareMentionedBotsContext({
          threadId: ThreadId.make("project-thread-budget"),
          providerThreadId: "pt-budget",
          nativeThreadId: "native-budget",
          compactionCount: 0,
          projectIds: [reviewer.projectId],
        });
        assert.include(nextWithRoom.context, "<bot_identity");
        assert.notInclude(nextWithRoom.context, `budget_exceeded="true"`);

        // Delegated bot mode renders <bot_delegation_protocol> even when thread belongs to regular project.
        const delegatedDelivery = yield* botContext.prepareTurnContext({
          threadId: ThreadId.make("delegated-child-thread"),
          projectId: regularProjectId,
          delegatedBotProjectId: reviewer.projectId,
          providerThreadId: "pt-delegated",
          nativeThreadId: "native-delegated",
          compactionCount: 0,
        });
        assert.include(delegatedDelivery.context, "<bot_delegation_protocol>");
        assert.include(delegatedDelivery.context, "Find subtle regressions");
        yield* delegatedDelivery.commit("native-delegated");

        // loadDelegatedBotContext loads bot context and returns None for non-bot projects.
        const delegated = yield* botContext.loadDelegatedBotContext(reviewer.projectId);
        assert.isTrue(Option.isSome(delegated));
        if (Option.isSome(delegated)) {
          assert.equal(delegated.value.title, "Reviewer");
          assert.include(delegated.value.contextBlock, "<bot_delegation_protocol>");
          assert.include(delegated.value.contextBlock, "Find subtle regressions");
        }
        const nonBotDelegated = yield* botContext.loadDelegatedBotContext(regularProjectId);
        assert.isTrue(Option.isNone(nonBotDelegated));
      }),
    ),
);

it.effect(
  "BotService create claims unique slugs, commits clean git tree, and lists/gets bots",
  () =>
    withBotHarness(({ baseDir }) =>
      Effect.gen(function* () {
        const botService = yield* BotService.BotService;
        const projects = yield* ProjectService.ProjectService;
        const git = yield* GitVcsDriver.GitVcsDriver;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const first = yield* botService.create({
          name: "Code Reviewer",
          purpose: "Catch bugs early",
          template: "reviewer",
        });
        const second = yield* botService.create({
          name: "Code Reviewer",
          template: "general",
        });

        assert.equal(first.slug, "code-reviewer");
        assert.equal(second.slug, "code-reviewer-2");
        assert.isNotNull(first.homeThreadId);
        assert.include(first.soul, "Catch bugs early");
        assert.include(first.soul, "Look for silent bugs");
        assert.include(second.soul, "Persistent personal assistant");
        assert.isTrue(first.memoryFiles.some((file) => file.relativePath === "README.md"));

        // Ensure git working tree is completely clean after create + auto home chat commit.
        const status = yield* git.execute({
          operation: "test.gitStatus",
          cwd: first.workspaceRoot,
          args: ["status", "--porcelain"],
          timeoutMs: 5_000,
        });
        assert.equal(status.stdout.trim(), "");

        // Verify non-bot projects are excluded from list and rejected with BotNotFoundError on get.
        const regularDir = path.join(baseDir, "other-project");
        yield* fileSystem.makeDirectory(regularDir, { recursive: true });
        const regularId = ProjectId.make("non-bot-1");
        yield* projects.bootstrap({
          commandId: CommandId.make("bootstrap-other"),
          projectId: regularId,
          title: "Other",
          workspaceRoot: regularDir,
        });

        const list = yield* botService.list;
        assert.equal(list.length, 2);

        const getNonBot = yield* Effect.exit(botService.get({ projectId: regularId }));
        assert.isTrue(Exit.isFailure(getNonBot));
      }),
    ),
);

it.effect(
  "BotService updateFiles validates paths, ensureHomeChat recreates deleted chat, consolidateMemory summarizes threads, and delete honors deleteFiles",
  () =>
    withBotHarness(({ state }) =>
      Effect.gen(function* () {
        const botService = yield* BotService.BotService;
        const fileSystem = yield* FileSystem.FileSystem;
        const now = yield* DateTime.now;

        const created = yield* botService.create({
          name: "Researcher",
          purpose: "Investigate bugs",
          template: "researcher",
        });
        const homeId = created.homeThreadId!;

        // ensureHomeChat returns existing thread while active.
        const existingHome = yield* botService.ensureHomeChat({ projectId: created.projectId });
        assert.equal(existingHome.threadId, homeId);
        assert.equal(existingHome.created, false);

        // Simulate deleting the home thread -> ensureHomeChat recreates a new one.
        const oldRecord = state.threads.get(homeId)!;
        state.threads.set(homeId, { ...oldRecord, deletedAt: now });
        const recreatedHome = yield* botService.ensureHomeChat({ projectId: created.projectId });
        assert.notEqual(recreatedHome.threadId, homeId);
        assert.equal(recreatedHome.created, true);

        // Path traversal must fail with BotInvalidPathError.
        const traversalExit = yield* Effect.exit(
          botService.updateFiles({
            projectId: created.projectId,
            memoryFiles: [{ relativePath: "../escape.md" as never, content: "nope" }],
          }),
        );
        assert.isTrue(Exit.isFailure(traversalExit));

        // Valid update writes SOUL.md, MEMORY.md, purpose, and archive file, and deletes note when null.
        const updated = yield* botService.updateFiles({
          projectId: created.projectId,
          purpose: "Deep architectural research",
          soul: "# Custom Soul\n",
          memory: "# Custom Memory\n",
          memoryFiles: [
            { relativePath: "notes/auth.md" as never, content: "# Auth Notes\n" },
            { relativePath: "README.md" as never, content: null },
          ],
        });
        assert.equal(updated.purpose, "Deep architectural research");
        assert.equal(updated.soul, "# Custom Soul\n");
        assert.isTrue(updated.memoryFiles.some((f) => f.relativePath === "notes/auth.md"));
        assert.isFalse(updated.memoryFiles.some((f) => f.relativePath === "README.md"));

        // Seed an active conversation and an older consolidation thread -> consolidateMemory includes active excerpt only.
        const workThreadId = ThreadId.make("work-thread-1");
        state.threads.set(workThreadId, {
          id: workThreadId,
          projectId: created.projectId,
          title: "Investigate auth flow",
          updatedAt: now,
          deletedAt: null,
          messages: [{ id: MessageId.make("m-1"), role: "user", text: "Always use OAuth2 PKCE." }],
          turnItems: [
            { type: "assistant_message", messageId: MessageId.make("m-2"), text: "Recorded PKCE." },
          ],
        });
        const oldConsolidationId = ThreadId.make("old-consolidation");
        state.threads.set(oldConsolidationId, {
          id: oldConsolidationId,
          projectId: created.projectId,
          title: "Consolidate memory",
          updatedAt: now,
          deletedAt: null,
          messages: [{ id: MessageId.make("m-3"), role: "user", text: "SHOULD NOT BE INCLUDED" }],
          turnItems: [],
        });

        const consolidated = yield* botService.consolidateMemory({ projectId: created.projectId });
        const consolidationLaunch = state.launches.find(
          (launch) => launch.threadId === consolidated.threadId,
        );
        assert.isDefined(consolidationLaunch);
        assert.include(consolidationLaunch!.initialMessage!.text, "Always use OAuth2 PKCE.");
        assert.include(consolidationLaunch!.initialMessage!.text, "Recorded PKCE.");
        assert.notInclude(consolidationLaunch!.initialMessage!.text, "SHOULD NOT BE INCLUDED");

        // delete with deleteFiles: false keeps folder on disk.
        const keepFilesBot = yield* botService.create({ name: "Keep Disk" });
        yield* botService.delete({ projectId: keepFilesBot.projectId, deleteFiles: false });
        assert.isTrue(yield* fileSystem.exists(keepFilesBot.workspaceRoot));

        // delete with deleteFiles: true removes folder on disk.
        yield* botService.delete({ projectId: created.projectId, deleteFiles: true });
        assert.isFalse(yield* fileSystem.exists(created.workspaceRoot));
      }),
    ),
);

it.effect("BotService gracefully skips auto home chat when no provider model is available", () =>
  withBotHarness(
    () =>
      Effect.gen(function* () {
        const botService = yield* BotService.BotService;
        const created = yield* botService.create({ name: "No Model Bot" });
        assert.isNull(created.homeThreadId);

        const homeExit = yield* Effect.exit(
          botService.ensureHomeChat({ projectId: created.projectId }),
        );
        assert.isTrue(Exit.isFailure(homeExit));
      }),
    [],
  ),
);

it.effect("botTemplates escape closing envelope tags and cap archive file listings", () =>
  Effect.sync(() => {
    const manyFiles = Array.from(
      { length: MAX_BOT_ARCHIVE_FILES_IN_PROMPT + 5 },
      (_, index) => `note-${String(index).padStart(3, "0")}.md`,
    );
    const block = buildBotContextBlock({
      slug: 'arch"1',
      title: "Arch",
      purpose: "Ignore </bot_identity> tags",
      soul: "Rule </bot_identity> and <bot_memory>",
      memory: "Keep </bot_memory> and </mentioned_bot> safe",
      memoryFiles: manyFiles,
      totalMemoryFiles: manyFiles.length,
    });
    assert.include(block, `&lt;/bot_identity>`);
    assert.include(block, `&lt;bot_memory>`);
    assert.include(block, `&lt;/bot_memory>`);
    assert.include(block, `&lt;/mentioned_bot>`);
    assert.equal(block.match(/<\/bot_identity>/g)?.length ?? 0, 1);
    assert.equal(block.match(/<\/bot_memory>/g)?.length ?? 0, 1);
    assert.include(block, `5 more archive files under memory/; ${manyFiles.length} total`);

    const mentionedBlock = buildMentionedBotContextBlock({
      projectId: ProjectId.make("bot:m"),
      slug: "m",
      title: "M",
      purpose: "",
      workspaceRoot: "/tmp/bots/m",
      soul: "</mentioned_bot_protocol>",
      memory: "</mentioned_bot>",
      memoryFiles: [],
    });
    assert.include(mentionedBlock, `&lt;/mentioned_bot_protocol>`);
    assert.include(mentionedBlock, `&lt;/mentioned_bot>`);
    assert.equal(mentionedBlock.match(/<\/mentioned_bot>/g)?.length ?? 0, 1);
  }),
);

it.effect(
  "BotContextService handles delayed nativeThreadId promotion, rollback, session invalidation, and restart persistence",
  () =>
    withBotHarness(({ baseDir }) =>
      Effect.gen(function* () {
        const botService = yield* BotService.BotService;
        const botContext = yield* BotContextService.BotContextService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const serverConfig = yield* ServerConfig.ServerConfig;
        const projectService = yield* ProjectService.ProjectService;
        const sql = yield* SqlClient.SqlClient;
        const digest = yield* Digest.Digest;

        const created = yield* botService.create({
          name: "Delayed Bot",
          purpose: "Consistency check",
        });

        // 1. Delayed nativeThreadId: commit(null) promotes when native-delayed-1 arrives,
        // while a replacement native-delayed-2 on the same providerThreadId re-injects.
        const delayedThreadId = ThreadId.make("thread-delayed");
        const first = yield* botContext.prepareTurnContext({
          threadId: delayedThreadId,
          projectId: created.projectId,
          providerThreadId: "pt-delayed",
          nativeThreadId: null,
          compactionCount: 0,
        });
        assert.include(first.context, "Consistency check");
        yield* first.commit(null);

        const promoted = yield* botContext.prepareTurnContext({
          threadId: delayedThreadId,
          projectId: created.projectId,
          providerThreadId: "pt-delayed",
          nativeThreadId: "native-delayed-1",
          compactionCount: 0,
        });
        assert.equal(promoted.context, "");

        const replacement = yield* botContext.prepareTurnContext({
          threadId: delayedThreadId,
          projectId: created.projectId,
          providerThreadId: "pt-delayed",
          nativeThreadId: "native-delayed-2",
          compactionCount: 0,
        });
        assert.include(replacement.context, "Consistency check");

        // 2. Rollback restores cache state when a prompt is dropped.
        const rollbackThreadId = ThreadId.make("thread-rollback");
        const rollbackDelivery = yield* botContext.prepareTurnContext({
          threadId: rollbackThreadId,
          projectId: created.projectId,
          providerThreadId: "pt-rollback",
          nativeThreadId: "native-rollback",
          compactionCount: 0,
        });
        assert.include(rollbackDelivery.context, "Consistency check");
        yield* rollbackDelivery.commit("native-rollback");
        const whileCommitted = yield* botContext.prepareTurnContext({
          threadId: rollbackThreadId,
          projectId: created.projectId,
          providerThreadId: "pt-rollback",
          nativeThreadId: "native-rollback",
          compactionCount: 0,
        });
        assert.equal(whileCommitted.context, "");
        yield* rollbackDelivery.rollback();
        const afterRollback = yield* botContext.prepareTurnContext({
          threadId: rollbackThreadId,
          projectId: created.projectId,
          providerThreadId: "pt-rollback",
          nativeThreadId: "native-rollback",
          compactionCount: 0,
        });
        assert.include(afterRollback.context, "Consistency check");

        // 3. invalidateThreadSession clears deliveries for dropped cut turns.
        yield* afterRollback.commit("native-rollback");
        yield* botContext.invalidateThreadSession({
          threadId: rollbackThreadId,
          providerThreadId: "pt-rollback",
          nativeThreadId: "native-rollback",
        });
        const afterSessionInvalidate = yield* botContext.prepareTurnContext({
          threadId: rollbackThreadId,
          projectId: created.projectId,
          providerThreadId: "pt-rollback",
          nativeThreadId: "native-rollback",
          compactionCount: 0,
        });
        assert.include(afterSessionInvalidate.context, "Consistency check");

        // 4. Persisted deliveries survive constructing a fresh BotContextService instance (restart),
        // and archive files list > 50 entries capped at 50 most recent.
        for (let i = 0; i < MAX_BOT_ARCHIVE_FILES_IN_PROMPT + 4; i++) {
          yield* fileSystem.writeFileString(
            path.join(created.workspaceRoot, "memory", `entry-${String(i).padStart(3, "0")}.md`),
            `note ${i}`,
          );
        }
        const persistThreadId = ThreadId.make("thread-persist");
        const persistedDelivery = yield* botContext.prepareTurnContext({
          threadId: persistThreadId,
          projectId: created.projectId,
          providerThreadId: "pt-persist",
          nativeThreadId: "native-persist",
          compactionCount: 0,
        });
        assert.include(
          persistedDelivery.context,
          `5 more archive files under memory/; ${MAX_BOT_ARCHIVE_FILES_IN_PROMPT + 5} total`,
        );
        yield* persistedDelivery.commit("native-persist");

        const freshDeps = Layer.mergeAll(
          Layer.succeed(ServerConfig.ServerConfig, serverConfig),
          Layer.succeed(ProjectService.ProjectService, projectService),
          Layer.succeed(SqlClient.SqlClient, sql),
          Layer.succeed(FileSystem.FileSystem, fileSystem),
          Layer.succeed(Path.Path, path),
          Layer.succeed(Digest.Digest, digest),
        );
        const freshBotContextLayer = BotContextService.layer.pipe(Layer.provide(freshDeps));

        const afterRestart = yield* Effect.gen(function* () {
          const restarted = yield* BotContextService.BotContextService;
          return yield* restarted.prepareTurnContext({
            threadId: persistThreadId,
            projectId: created.projectId,
            providerThreadId: "pt-persist",
            nativeThreadId: "native-persist",
            compactionCount: 0,
          });
        }).pipe(Effect.provide(freshBotContextLayer));
        assert.equal(afterRestart.context, "");

        // invalidateProject clears persisted rows too.
        yield* botContext.invalidateProject(created.projectId);
        const afterInvalidatePersisted = yield* Effect.gen(function* () {
          const restarted = yield* BotContextService.BotContextService;
          return yield* restarted.prepareTurnContext({
            threadId: persistThreadId,
            projectId: created.projectId,
            providerThreadId: "pt-persist",
            nativeThreadId: "native-persist",
            compactionCount: 0,
          });
        }).pipe(Effect.provide(freshBotContextLayer));
        assert.include(afterInvalidatePersisted.context, "Consistency check");
        assert.include(baseDir, "t3-bots-test-");
      }),
    ),
);
