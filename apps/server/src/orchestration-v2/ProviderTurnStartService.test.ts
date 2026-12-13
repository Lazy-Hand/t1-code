import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, vi } from "vite-plus/test";
import { it as effectIt } from "@effect/vitest";
import {
  CheckpointScopeId,
  ContextHandoffId,
  ContextTransferId,
  EnvironmentId,
  MessageId,
  NodeId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunAttemptId,
  RunId,
  ThreadId,
  TurnItemId,
  ProjectId,
  type OrchestrationV2ContextHandoff,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import { ThreadWorktreeRestore } from "../workspace/restoreMissingWorktree.ts";
import { layerNoTaskFolders } from "./ProviderTurnStartService.testkit.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as ProviderAuthService from "../provider/ProviderAuthService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ContextHandoffService from "./ContextHandoffService.ts";
import {
  botContextRecord,
  formatComposerContextReference,
} from "@t3tools/shared/composerContextReferences";
import * as EventSink from "./EventSink.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as ProviderTurnStart from "./ProviderTurnStartService.ts";
import * as BotContextService from "../bots/BotContextService.ts";
import * as BackgroundCompactionService from "./BackgroundCompactionService.ts";
import * as RunExecutionService from "./RunExecutionService.ts";
import * as ProviderUsageAnalytics from "../telemetry/ProviderUsageAnalytics.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";
import * as TurnItemPositionStore from "./TurnItemPositionStore.ts";

const managedWorktreesDir = "/tmp/provider-turn-start-worktrees";
const layerWorktreeLocation = (worktreesDir = managedWorktreesDir) =>
  Layer.mergeAll(
    Path.layer,
    NodeCrypto.layer,
    Layer.mock(ServerConfig.ServerConfig)({
      worktreesDir,
      stateDir: "/tmp/provider-turn-start-state",
    } as ServerConfig.ServerConfig["Service"]),
    ServerSettings.layerTest(),
  );

function makeBotTurnStartHarness(input: {
  readonly text: string;
  readonly messageContext?: OrchestrationV2ThreadProjection["messages"][number]["context"];
  readonly delegatedBotProjectId?: ProjectId;
  readonly compactionCount?: number;
  readonly turnContext?: string;
  readonly mentionedContext?: string;
  readonly handoffs?: ReadonlyArray<OrchestrationV2ContextHandoff>;
  readonly modelContextWindow?: number;
  readonly nativeTurnKept?: boolean;
  readonly withCutPreviousTurn?: boolean;
  readonly onRootRun?: (
    runInput: RunExecutionService.RunExecutionServiceV2StartRootRunInput,
  ) => Effect.Effect<void>;
}) {
  const now = DateTime.makeUnsafe("2026-09-04T12:00:00Z");
  const threadId = ThreadId.make("thread-bot-turn-start");
  const projectId = ProjectId.make("project-bot-turn-start");
  const runId = RunId.make("run-bot-turn-start");
  const rootNodeId = NodeId.make("root-bot-turn-start");
  const attemptId = RunAttemptId.make("attempt-bot-turn-start");
  const providerThreadId = ProviderThreadId.make("pt-bot-turn-start");
  const providerSessionId = ProviderSessionId.make("ps-bot-turn-start");
  const instanceId = ProviderInstanceId.make("codex-personal");
  const checkpointScopeId = CheckpointScopeId.make("scope-bot-turn-start");
  const messageId = MessageId.make("message-bot-turn-start");
  const nativeId = "native-bot-session";
  const cutRunId = RunId.make("run-cut-bot-turn-start");
  const cutAttemptId = RunAttemptId.make("attempt-cut-bot-turn-start");
  const cutNodeId = NodeId.make("node-cut-bot-turn-start");
  const cutTurnId = ProviderTurnId.make("pturn-cut-bot-turn-start");

  const run: OrchestrationV2ThreadProjection["runs"][number] = {
    id: runId,
    threadId,
    ordinal: 2,
    providerInstanceId: instanceId,
    modelSelection: { instanceId, model: "gpt-5.4" },
    providerThreadId,
    userMessageId: messageId,
    rootNodeId,
    activeAttemptId: attemptId,
    status: "starting",
    requestedAt: now,
    startedAt: null,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  const providerThread: OrchestrationV2ThreadProjection["providerThreads"][number] = {
    id: providerThreadId,
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: instanceId,
    providerSessionId,
    appThreadId: threadId,
    ownerNodeId: null,
    nativeThreadRef: {
      driver: ProviderDriverKind.make("codex"),
      nativeId,
      strength: "strong",
    },
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal: 1,
    handoffIds: [],
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
  };

  let projection: OrchestrationV2ThreadProjection = {
    thread: {
      id: threadId,
      projectId,
      title: "Bot Thread",
      providerInstanceId: instanceId,
      modelSelection: { instanceId, model: "gpt-5.4" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: providerThreadId,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
      forkedFrom: null,
      ...(input.delegatedBotProjectId === undefined
        ? {}
        : { delegatedBotProjectId: input.delegatedBotProjectId }),
      createdBy: "user",
      creationSource: "web",
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    } as OrchestrationV2ThreadProjection["thread"],
    runs: [
      ...(input.withCutPreviousTurn
        ? [
            {
              ...run,
              id: cutRunId,
              ordinal: 1,
              rootNodeId: cutNodeId,
              activeAttemptId: cutAttemptId,
              status: "interrupted" as const,
              startedAt: now,
              completedAt: now,
            },
          ]
        : []),
      run,
    ],
    attempts: [
      ...(input.withCutPreviousTurn
        ? [
            {
              id: cutAttemptId,
              runId: cutRunId,
              rootNodeId: cutNodeId,
              attemptOrdinal: 1,
              providerInstanceId: instanceId,
              providerThreadId,
              providerTurnId: cutTurnId,
              nativeThreadId: nativeId,
              reason: "initial" as const,
              status: "interrupted" as const,
              startedAt: now,
              completedAt: now,
            },
          ]
        : []),
      {
        id: attemptId,
        runId,
        rootNodeId,
        attemptOrdinal: 1,
        providerInstanceId: instanceId,
        providerThreadId,
        providerTurnId: null,
        reason: "initial",
        status: "pending",
        startedAt: null,
        completedAt: null,
      },
    ],
    nodes: [
      {
        id: rootNodeId,
        threadId,
        runId,
        parentNodeId: null,
        rootNodeId,
        kind: "root_turn",
        status: "pending",
        countsForRun: true,
        providerThreadId,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: null,
        checkpointScopeId,
        startedAt: null,
        completedAt: null,
      },
    ],
    providerThreads: [providerThread],
    messages: [
      {
        id: messageId,
        threadId,
        runId,
        nodeId: rootNodeId,
        role: "user",
        text: input.text,
        attachments: [],
        ...(input.messageContext === undefined ? {} : { context: input.messageContext }),
        streaming: false,
        createdBy: "user",
        creationSource: "web",
        createdAt: now,
        updatedAt: now,
      },
    ],
    checkpointScopes: [
      {
        id: checkpointScopeId,
        threadId,
        runId,
        nodeId: rootNodeId,
        parentScopeId: null,
        providerThreadId,
        kind: "root_run",
        ordinalWithinParent: 0,
        advancesAppRunCount: true,
        cwd: "/tmp/bot-turn-project",
        createdAt: now,
      },
    ],
    providerSessions: [],
    providerTurns: input.withCutPreviousTurn
      ? [
          {
            id: cutTurnId,
            providerThreadId,
            nodeId: cutNodeId,
            runAttemptId: cutAttemptId,
            ordinal: 1,
            nativeTurnRef: {
              driver: ProviderDriverKind.make("codex"),
              nativeId: "cut-native-turn",
              strength: "strong",
            },
            status: "interrupted",
            startedAt: now,
            completedAt: now,
          },
        ]
      : [],
    contextHandoffs: [...(input.handoffs ?? [])],
    contextTransfers: [],
    turnItems: [],
    visibleTurnItems: [],
    runtimeRequests: [],
    subagents: [],
    plans: [],
    checkpoints: [],
    updatedAt: now,
  };

  const startedTurns: Array<ProviderAdapter.ProviderAdapterV2TurnInput> = [];
  const prepareTurnCalls: Array<Record<string, unknown>> = [];
  const prepareMentionCalls: Array<Record<string, unknown>> = [];
  const commits: Array<{ kind: "turn" | "mention"; nativeId: string | null | undefined }> = [];
  const rollbacks: Array<"turn" | "mention"> = [];
  const sessionInvalidations: Array<{
    threadId: ThreadId;
    providerThreadId: string;
    nativeThreadId?: string | null;
  }> = [];

  const providerSession = {
    id: providerSessionId,
    driver: providerThread.driver,
    providerInstanceId: instanceId,
    status: "ready" as const,
    cwd: "/tmp/bot-turn-project",
    model: null,
    capabilities: CodexProviderCapabilitiesV2,
    createdAt: now,
    updatedAt: now,
    lastError: null,
  };

  const sessionRuntime = {
    driver: providerThread.driver,
    providerSession,
    ensureThread: () => Effect.succeed(providerThread),
    resumeThread: () => Effect.succeed(providerThread),
    ...(input.nativeTurnKept === undefined
      ? {}
      : { nativeTurnKept: () => Effect.succeed(input.nativeTurnKept!) }),
    ...(input.modelContextWindow === undefined
      ? {}
      : { getModelContextWindow: () => input.modelContextWindow! }),
    startTurn: vi.fn((turnInput: ProviderAdapter.ProviderAdapterV2TurnInput) =>
      Effect.sync(() => void startedTurns.push(turnInput)),
    ),
  };

  const writeIfRunCurrent = vi.fn<EventSink.EventSinkV2["Service"]["writeIfRunCurrent"]>(
    ({ events: incoming, activeAttemptId, expectedStatus }) =>
      Effect.sync(() => {
        const current = projection.runs.find((candidate) => candidate.id === runId);
        const committed =
          current !== undefined &&
          current.activeAttemptId === activeAttemptId &&
          current.status === expectedStatus;
        if (committed) {
          for (const event of incoming) {
            projection = ProjectionStore.applyToProjection(projection, event);
          }
        }
        return { committed, storedEvents: [] };
      }),
  );

  const startRootRun = vi.fn<
    (
      runInput: RunExecutionService.RunExecutionServiceV2StartRootRunInput,
    ) => Effect.Effect<void, RunExecutionService.RunExecutionServiceV2Error>
  >((runInput) =>
    Effect.gen(function* () {
      yield* runInput.session
        .startTurn({
          ...runInput,
          providerThread: runInput.providerThread,
          modelSelection: runInput.modelSelection,
          runtimePolicy: runInput.runtimePolicy,
          providerTurnOrdinal: runInput.providerTurnOrdinal,
          attemptId: runInput.attemptId,
          rootNodeId: runInput.rootNode.id,
        } as never)
        .pipe(Effect.orDie);
      if (input.onRootRun !== undefined) {
        yield* input.onRootRun(runInput);
      }
    }),
  );

  const layer = ProviderTurnStart.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ContextHandoffService.ContextHandoffServiceV2)({}),
        Layer.mock(EventSink.EventSinkV2)({
          writeIfRunCurrent,
          write: ({ events: incoming }) =>
            Effect.sync(() => {
              for (const event of incoming) {
                projection = ProjectionStore.applyToProjection(projection, event);
              }
              return [];
            }),
        }),
        IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layerSecureRandom)),
        Layer.mock(TurnItemPositionStore.TurnItemPositionStoreV2)({}),
        Layer.mock(ProjectSetupScriptRunner.ProjectSetupScriptRunner)({
          runForThread: () => Effect.succeed({ status: "no-script" }),
        }),
        Layer.mock(ThreadWorktreeRestore)({
          markSetupPending: () => Effect.void,
          setupDone: () => Effect.void,
          runSetupOnce: (_worktreePath, setup) => setup,
          pendingSetup: () => Effect.undefined,
        }),
        layerWorktreeLocation(),
        BackgroundCompactionService.layer,
        NodeCrypto.layer,
        layerNoTaskFolders,
        FileSystem.layerNoop({ exists: () => Effect.succeed(true) }),
        Layer.mock(GitWorkflow.GitWorkflowService)({
          pruneWorktrees: () => Effect.void,
          listLocalBranchNames: () => Effect.succeed([]),
        }),
        Layer.mock(ProjectService.ProjectService)({
          getById: () => Effect.succeedSome({ workspaceRoot: "/tmp/bot-turn-project" } as never),
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getForkSourceRunIds: () =>
            Effect.succeed(projection.runs.map((candidate) => candidate.id)),
          getThreadRecords: () => Effect.succeed(projection),
          getTurnStartContext: () =>
            Effect.succeed({
              ...projection,
              routableSubagents: [],
              hasConversation: true,
              compactionCount: input.compactionCount ?? 0,
            }),
          getTurnStartHistory: () => Effect.succeed([]),
          getTurnItem: () => Effect.succeed(null),
          getInheritedBackgroundTurnItems: () => Effect.succeed([]),
          getThread: () => Effect.succeed(projection.thread),
          getRun: (_threadId, id) =>
            Effect.succeed(projection.runs.find((candidate) => candidate.id === id)),
        }),
        Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({
          open: () => Effect.succeed(sessionRuntime as never),
          get: () => Effect.succeedNone,
        }),
        Layer.mock(ProviderAuthService.ProviderAuthService)({
          tryHandlePromptCommand: () => Effect.succeed(false),
        }),
        Layer.mock(RunExecutionService.RunExecutionServiceV2)({
          startRootRun,
          forkBaseline: () => Effect.succeed(Effect.void),
        }),
        Layer.succeed(ProviderUsageAnalytics.ProviderTurnAnalytics, {
          runStarted: () => Effect.void,
          turnCompleted: () => Effect.void,
          runSettled: () => Effect.void,
        }),
        Layer.mock(RuntimePolicy.RuntimePolicyV2)({
          resolve: () =>
            Effect.succeed({
              cwd: "/tmp/bot-turn-project",
              runtimeMode: "full-access",
            } as never),
        }),
        Layer.mock(BotContextService.BotContextService)({
          botsRoot: "/tmp/bots",
          prepareTurnContext: (call) => {
            prepareTurnCalls.push(call);
            if (!input.turnContext) {
              return Effect.succeed(BotContextService.NO_BOT_DELIVERY);
            }
            const deliveryText = input.turnContext;
            return Effect.succeed({
              context: deliveryText,
              commit: (id) => Effect.sync(() => void commits.push({ kind: "turn", nativeId: id })),
              rollback: () => Effect.sync(() => void rollbacks.push("turn")),
            });
          },
          prepareMentionedBotsContext: (call) => {
            prepareMentionCalls.push(call);
            if (!input.mentionedContext) {
              return Effect.succeed(BotContextService.NO_BOT_DELIVERY);
            }
            const deliveryText = input.mentionedContext;
            return Effect.succeed({
              context: deliveryText,
              commit: (id) =>
                Effect.sync(() => void commits.push({ kind: "mention", nativeId: id })),
              rollback: () => Effect.sync(() => void rollbacks.push("mention")),
            });
          },
          loadDelegatedBotContext: () => Effect.succeedNone,
          invalidateProject: () => Effect.void,
          invalidateThreadSession: (call) =>
            Effect.sync(() => {
              sessionInvalidations.push(call);
            }),
        }),
      ),
    ),
  );

  return {
    threadId,
    runId,
    providerThreadId,
    nativeId,
    startedTurns,
    prepareTurnCalls,
    prepareMentionCalls,
    commits,
    rollbacks,
    sessionInvalidations,
    start: Effect.gen(function* () {
      yield* (yield* ProviderTurnStart.ProviderTurnStartServiceV2).start({ threadId, runId });
    }).pipe(Effect.provide(layer)),
  };
}

effectIt.effect(
  "injects bot identity/memory, compactionCount, @Bot mentions, and delegated bot context without pending handoffs",
  () =>
    Effect.gen(function* () {
      // 1. Bot thread with zero pending handoffs forwards projection.compactionCount and commits.
      const botHarness = makeBotTurnStartHarness({
        text: "Summarize design tradeoffs",
        compactionCount: 2,
        turnContext: "<bot_identity>Architect SOUL</bot_identity>",
      });
      yield* botHarness.start;
      expect(botHarness.prepareTurnCalls[0]).toMatchObject({ compactionCount: 2 });
      expect(botHarness.startedTurns).toHaveLength(1);
      expect(botHarness.startedTurns[0]!.message.text).toBe(
        "<bot_identity>Architect SOUL</bot_identity>\n\nUser message:\nSummarize design tradeoffs",
      );
      expect(
        botHarness.startedTurns[0]!.message.text.slice(
          botHarness.startedTurns[0]!.inlineContextLength,
        ),
      ).toBe("Summarize design tradeoffs");
      expect(botHarness.commits).toEqual([{ kind: "turn", nativeId: botHarness.nativeId }]);

      // 2. Regular thread @-mentioning a bot with zero pending handoffs injects <mentioned_bot>.
      const botProjectId = ProjectId.make("bot:reviewer");
      const mentionRecord = botContextRecord(
        { environmentId: EnvironmentId.make("env-local"), projectId: botProjectId },
        "Reviewer",
      );
      const mentionHarness = makeBotTurnStartHarness({
        text: `Ask ${formatComposerContextReference({
          kind: "bot",
          contextId: mentionRecord.contextId,
          label: mentionRecord.label,
        })} to check auth`,
        messageContext: {
          version: 1,
          records: [mentionRecord],
        },
        mentionedContext: "<mentioned_bot>Reviewer persona</mentioned_bot>",
      });
      yield* mentionHarness.start;
      expect(mentionHarness.prepareMentionCalls[0]).toMatchObject({
        projectIds: [botProjectId],
        compactionCount: 0,
      });
      expect(mentionHarness.startedTurns).toHaveLength(1);
      expect(mentionHarness.startedTurns[0]!.message.text).toContain(
        "<mentioned_bot>Reviewer persona</mentioned_bot>\n\nUser message:\n",
      );
      expect(mentionHarness.commits).toEqual([
        { kind: "mention", nativeId: mentionHarness.nativeId },
      ]);

      // 3. Delegated bot thread forwards delegatedBotProjectId to prepareTurnContext.
      const delegatedHarness = makeBotTurnStartHarness({
        text: "Audit auth.ts",
        delegatedBotProjectId: botProjectId,
        turnContext: "<bot_delegation_protocol>Reviewer delegation</bot_delegation_protocol>",
      });
      yield* delegatedHarness.start;
      expect(delegatedHarness.prepareTurnCalls[0]).toMatchObject({
        delegatedBotProjectId: botProjectId,
      });
      expect(delegatedHarness.startedTurns[0]!.message.text).toContain(
        "<bot_delegation_protocol>Reviewer delegation</bot_delegation_protocol>",
      );
    }),
);

effectIt.effect(
  "deducts bot context bytes from handoffBudget and rolls back / invalidates dropped turns",
  () =>
    Effect.gen(function* () {
      const now = DateTime.makeUnsafe("2026-09-04T12:00:00Z");
      const historyItems = Array.from({ length: 12 }, (_, index) => ({
        itemId: TurnItemId.make(`hist-${index}`),
        threadId: ThreadId.make("thread-bot-turn-start"),
        runId: RunId.make("prev-run"),
        providerThreadId: ProviderThreadId.make("pt-bot-turn-start"),
        status: "completed",
        kind: index % 2 === 0 ? "user_message" : "assistant_message",
        role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        text: `History entry ${index}: ` + "h".repeat(700),
      }));
      const pendingHandoff: OrchestrationV2ContextHandoff = {
        id: ContextHandoffId.make("bot-budget-handoff"),
        transferId: ContextTransferId.make("bot-budget-transfer"),
        threadId: ThreadId.make("thread-bot-turn-start"),
        targetRunId: RunId.make("run-bot-turn-start"),
        fromProviderThreadIds: [],
        toProviderThreadId: ProviderThreadId.make("pt-bot-turn-start"),
        coveredRunOrdinals: { from: 1, to: 1 },
        strategy: "full_thread_summary",
        status: "ready",
        summaryMessageId: null,
        summaryText: "SUMMARY",
        history: {
          coverage: "Runs 1-1",
          omittedItems: 0,
          messages: historyItems,
        },
        createdByProviderInstanceId: null,
        createdAt: now,
        updatedAt: now,
      };

      const withoutBot = makeBotTurnStartHarness({
        text: "Continue",
        handoffs: [pendingHandoff],
        modelContextWindow: 22_000,
      });
      yield* withoutBot.start;
      const withLargeBot = makeBotTurnStartHarness({
        text: "Continue",
        handoffs: [pendingHandoff],
        modelContextWindow: 22_000,
        turnContext: `<bot_identity>${"b".repeat(5_000)}</bot_identity>`,
      });
      yield* withLargeBot.start;

      const withoutBotHandoffTail = withoutBot.startedTurns[0]!.message.text;
      const withLargeBotHandoffOnly = withLargeBot.startedTurns[0]!.message.text.slice(
        `<bot_identity>${"b".repeat(5_000)}</bot_identity>`.length,
      );
      expect(withLargeBotHandoffOnly.length).toBeLessThan(withoutBotHandoffTail.length);

      // loadDroppedInlineHandoffs rolls back committed bot deliveries.
      const droppedHarness = makeBotTurnStartHarness({
        text: "Run turn",
        turnContext: "<bot_identity>Rollback Bot</bot_identity>",
        onRootRun: (runInput) => runInput.loadDroppedInlineHandoffs!().pipe(Effect.asVoid),
      });
      yield* droppedHarness.start;
      expect(droppedHarness.rollbacks).toContain("turn");

      // droppedCutTurns invalidates thread session before retrying startup.
      const cutHarness = makeBotTurnStartHarness({
        text: "After cut turn",
        turnContext: "<bot_identity>Cut Bot</bot_identity>",
        withCutPreviousTurn: true,
        nativeTurnKept: false,
      });
      yield* cutHarness.start;
      expect(cutHarness.sessionInvalidations).toEqual([
        {
          threadId: cutHarness.threadId,
          providerThreadId: cutHarness.providerThreadId,
          nativeThreadId: cutHarness.nativeId,
        },
      ]);
      expect(cutHarness.startedTurns).toHaveLength(1);
    }),
);
