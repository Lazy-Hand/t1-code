import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import {
  AuthOrchestrationOperateScope,
  isListedThreadLineage,
  type ContextMenuItem,
  type ThreadId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages } from "gt-react";
import { BotIcon, BrainIcon, ChevronRightIcon, ExternalLinkIcon, PlusIcon } from "lucide-react";
import {
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { ProjectFavicon } from "~/components/ProjectFavicon";
import { canShareWithGuestAtom } from "~/components/chat/guestShareAvailability";
import { ThreadRenameInput } from "~/components/sidebar/SidebarThreadRow";
import { Button } from "~/components/ui/button";
import { CollapsibleSectionHeader } from "~/components/ui/collapsible-section-header";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useSidebarMobile } from "~/components/ui/sidebar";
import { toastManager } from "~/components/ui/toast";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useThreadActionMenu } from "~/hooks/useThreadActionMenu";
import { m, type MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useQuietThreadShells } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { isThreadRoutePathname } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { BotDeleteDialog } from "./BotDeleteDialog";
import { BotMemoryDrawer } from "./BotMemoryDrawer";
import { CreateBotDialog } from "./CreateBotDialog";
import { EditBotDialog } from "./EditBotDialog";
import {
  formatFailureMessage,
  useBotCapableEnvironmentIds,
  useBotCommands,
  useBotProjects,
} from "./useBots";

const EMPTY_SESSIONS: ReadonlyArray<EnvironmentThreadShell> = [];
const COLLAPSED_BOT_KEYS_SCHEMA = Schema.Array(Schema.String);

type BotActionMenuId = "home-chat" | "memory" | "edit" | "consolidate" | "settings" | "delete";

function buildBotActionMenuItems(
  state: {
    readonly canConsolidate: boolean;
    readonly canEdit: boolean;
    readonly canDelete: boolean;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<ContextMenuItem<BotActionMenuId>> {
  return [
    { id: "home-chat", label: resolve(msg("Home chat")), icon: "message-square" },
    { id: "memory", label: resolve(msg("Persona & memory")), icon: "brain" },
    {
      id: "edit",
      label: resolve(msg("Edit bot")),
      icon: "pencil",
      disabled: !state.canEdit,
    },
    {
      id: "consolidate",
      label: resolve(msg("Consolidate memory")),
      icon: "layers",
      disabled: !state.canConsolidate,
    },
    {
      id: "settings",
      label: resolve(msg("Open bot settings")),
      icon: "settings",
      separatorBefore: true,
    },
    {
      id: "delete",
      label: resolve(msg("Delete bot")),
      icon: "trash",
      destructive: true,
      disabled: !state.canDelete,
    },
  ];
}

function BotSessionRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly bot: EnvironmentProject;
  readonly active: boolean;
  readonly working: boolean;
  readonly timeLabel: string;
  readonly onOpen: () => void;
}) {
  const { thread, bot } = props;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const { getBot } = useBotCommands();
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [renaming, setRenaming] = useState(false);
  const [renameTitle, setRenameTitle] = useState(thread.title);
  // Undefined until the bot's metadata answers; the menu then knows whether this is the home chat.
  const homeThreadIdRef = useRef<ThreadId | null | undefined>(undefined);

  const { openMenu } = useThreadActionMenu({
    threadRef,
    projectCwd: bot.workspaceRoot,
    onStartRename: () => {
      setRenameTitle(thread.title);
      setRenaming(true);
    },
    canShareWithGuest: appAtomRegistry.get(canShareWithGuestAtom(thread.environmentId)),
    botChatKind: () => (homeThreadIdRef.current === thread.id ? "home" : "session"),
  });

  const handleContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
    event.preventDefault();
    const position = { x: event.clientX, y: event.clientY };
    const source = contextMenuSourceOf(event);
    void (async () => {
      if (homeThreadIdRef.current === undefined) {
        const result = await getBot({
          environmentId: thread.environmentId,
          input: { projectId: bot.id },
        });
        homeThreadIdRef.current = AsyncResult.isSuccess(result)
          ? result.value.bot.homeThreadId
          : null;
      }
      openMenu(position, source);
    })();
  };

  const commitRename = async () => {
    const trimmed = renameTitle.trim();
    setRenaming(false);
    if (trimmed.length === 0) {
      toastManager.add({ type: "warning", title: m(msg("Thread title cannot be empty")) });
      return;
    }
    if (trimmed === thread.title) return;
    const result = await updateThreadMetadata({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, title: trimmed },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: m(msg("Failed to rename thread")),
        description: formatFailureMessage(squashAtomCommandFailure(result)),
      });
    }
  };

  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        onClick={props.onOpen}
        onContextMenu={handleContextMenu}
        onKeyDown={(event: ReactKeyboardEvent) => {
          if (event.target !== event.currentTarget) return;
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          props.onOpen();
        }}
        aria-current={props.active ? "page" : undefined}
        className={cn(
          "flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-1.5 text-left text-xs text-sidebar-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          props.active
            ? "bg-sidebar-row-hover font-medium text-sidebar-foreground"
            : "hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            props.working ? "bg-primary" : "bg-sidebar-border",
          )}
        />
        {props.working ? (
          <span className="sr-only">
            <T>Working</T>
          </span>
        ) : null}
        {renaming ? (
          <ThreadRenameInput
            title={renameTitle}
            className="-mx-1 min-w-0 flex-1"
            onTitleChange={setRenameTitle}
            onCommit={() => void commitRename()}
            onCancel={() => setRenaming(false)}
          />
        ) : (
          <span className="min-w-0 flex-1 truncate">{thread.title}</span>
        )}
        {props.timeLabel.length > 0 ? (
          <span className="shrink-0 text-2xs tabular-nums text-sidebar-muted-foreground">
            {props.timeLabel}
          </span>
        ) : null}
      </div>
    </li>
  );
}

export function SidebarBotsSection() {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const now = useNowMinute();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const bots = useBotProjects();
  const threads = useQuietThreadShells();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const capableEnvIds = useBotCapableEnvironmentIds();
  const { openBotHomeChat, openThread, consolidateBotMemory } = useBotCommands();

  const defaultBotEnvId =
    (primaryEnvironmentId && capableEnvIds.includes(primaryEnvironmentId)
      ? primaryEnvironmentId
      : capableEnvIds[0]) ?? null;
  const canCreateBot = useAtomValue(serverEnvironment.createBot.permissionAtom(defaultBotEnvId));

  const [expanded, setExpanded] = useLocalStorage(
    "t3code:sidebar-bots-expanded",
    true,
    Schema.Boolean,
  );
  const [collapsedBotKeys, setCollapsedBotKeys] = useLocalStorage(
    "t3code:sidebar-bots-collapsed",
    [] as ReadonlyArray<string>,
    COLLAPSED_BOT_KEYS_SCHEMA,
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [memoryTarget, setMemoryTarget] = useState<EnvironmentProject | null>(null);
  const [editTarget, setEditTarget] = useState<EnvironmentProject | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EnvironmentProject | null>(null);

  if (capableEnvIds.length === 0 && bots.length === 0) {
    return null;
  }

  const botKeys = new Set(bots.map((bot) => `${bot.environmentId}:${bot.id}`));
  const sessionsByBotKey = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of threads) {
    const key = `${thread.environmentId}:${thread.projectId}`;
    if (!botKeys.has(key) || thread.archivedAt !== null || !isListedThreadLineage(thread.lineage)) {
      continue;
    }
    const sessions = sessionsByBotKey.get(key);
    if (sessions === undefined) {
      sessionsByBotKey.set(key, [thread]);
    } else {
      sessions.push(thread);
    }
  }
  for (const sessions of sessionsByBotKey.values()) {
    sessions.sort((left, right) =>
      (resolveThreadActivityTimestamp(right) ?? right.createdAt).localeCompare(
        resolveThreadActivityTimestamp(left) ?? left.createdAt,
      ),
    );
  }
  const nowMs = Date.parse(`${now}:00.000Z`);
  const toggleBot = (botKey: string) =>
    setCollapsedBotKeys((current) =>
      current.includes(botKey) ? current.filter((key) => key !== botKey) : [...current, botKey],
    );

  const openBot = (bot: EnvironmentProject) => {
    void openBotHomeChat(
      { environmentId: bot.environmentId, projectId: bot.id },
      {
        onNavigate: () => {
          if (isMobile) setOpenMobile(false);
        },
      },
    );
  };

  const consolidate = async (bot: EnvironmentProject) => {
    const result = await consolidateBotMemory({
      environmentId: bot.environmentId,
      input: { projectId: bot.id },
    });
    if (AsyncResult.isSuccess(result)) {
      openThread(bot.environmentId, result.value.threadId);
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: m(msg("Could not start memory consolidation")),
        description: formatFailureMessage(squashAtomCommandFailure(result)),
      });
    }
  };

  const handleBotContextMenu = (event: ReactMouseEvent<HTMLElement>, bot: EnvironmentProject) => {
    event.preventDefault();
    void (async () => {
      const api = readLocalApi();
      if (!api) return;
      const clicked = await settlePromise(() =>
        api.contextMenu.show(
          buildBotActionMenuItems(
            {
              canConsolidate: appAtomRegistry.get(
                serverEnvironment.consolidateBotMemory.permissionAtom(bot.environmentId),
              ),
              canEdit: readEnvironmentScope(bot.environmentId, AuthOrchestrationOperateScope),
              canDelete: appAtomRegistry.get(
                serverEnvironment.deleteBot.permissionAtom(bot.environmentId),
              ),
            },
            messages,
          ),
          { x: event.clientX, y: event.clientY },
          contextMenuSourceOf(event),
        ),
      );
      if (clicked._tag === "Failure" || clicked.value === null) return;
      switch (clicked.value) {
        case "home-chat":
          openBot(bot);
          return;
        case "memory":
          setMemoryTarget(bot);
          return;
        case "edit":
          setEditTarget(bot);
          return;
        case "consolidate":
          void consolidate(bot);
          return;
        case "settings":
          if (isMobile) setOpenMobile(false);
          void navigate({ to: "/settings/bots" });
          return;
        case "delete":
          setDeleteTarget(bot);
          return;
      }
    })();
  };

  return (
    <div className="mb-1 flex flex-col gap-0.5" data-testid="sidebar-bots-section">
      <div className="flex items-center gap-0.5">
        <div className="min-w-0 flex-1">
          <CollapsibleSectionHeader
            expanded={expanded}
            tone={bots.length > 0 ? "emphasized" : "muted"}
            data-testid="sidebar-bots-toggle"
            onClick={() => setExpanded((prev) => !prev)}
            accessory={<span className="font-normal tabular-nums">{bots.length}</span>}
          >
            <T context="sidebar section">Bots</T>
          </CollapsibleSectionHeader>
        </div>
        <div className="flex shrink-0 items-center">
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                disabled={!canCreateBot}
                aria-label={gt`New bot`}
                onClick={() => setCreateOpen(true)}
              />
            }
            label={gt`New bot`}
          >
            <PlusIcon className="size-3.5" />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Open bots`}
                onClick={() => {
                  if (isMobile) setOpenMobile(false);
                  void navigate({ to: "/settings/bots" });
                }}
              />
            }
            label={gt`Open bots`}
          >
            <ExternalLinkIcon className="size-3" />
          </SharedTooltipTrigger>
        </div>
      </div>

      {expanded ? (
        bots.length === 0 ? (
          <div className="px-1.5 pb-1">
            <button
              type="button"
              disabled={!canCreateBot}
              onClick={() => setCreateOpen(true)}
              className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-md border border-dashed border-sidebar-border px-2 text-xs text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            >
              <BotIcon className="size-3.5 shrink-0" />
              <span className="truncate">
                <T>Create a bot</T>
              </span>
            </button>
          </div>
        ) : (
          <ul className="flex flex-col gap-px pb-1" role="list" aria-label={gt`Bots`}>
            {bots.map((bot) => {
              const botKey = `${bot.environmentId}:${bot.id}`;
              const sessions = sessionsByBotKey.get(botKey) ?? EMPTY_SESSIONS;
              const botExpanded = sessions.length > 0 && !collapsedBotKeys.includes(botKey);
              const botActive = sessions.some((thread) =>
                isThreadRoutePathname(pathname, {
                  environmentId: thread.environmentId,
                  threadId: thread.id,
                }),
              );
              return (
                <li key={botKey} className="flex flex-col gap-px">
                  <div
                    className={cn(
                      "group/bot-row flex items-center gap-1 rounded-md pe-1 hover:bg-sidebar-row-hover",
                      botActive && "bg-sidebar-row-hover",
                    )}
                    onContextMenu={(event) => handleBotContextMenu(event, bot)}
                  >
                    {sessions.length > 0 ? (
                      <Button
                        type="button"
                        size="icon-micro"
                        variant="ghost-muted"
                        className="ms-0.5 shrink-0"
                        aria-label={gt({ context: "sidebar bot row" })`Chats`}
                        aria-expanded={botExpanded}
                        onClick={() => toggleBot(botKey)}
                      >
                        <ChevronRightIcon
                          className={cn(
                            "size-3 text-sidebar-muted-foreground transition-transform",
                            botExpanded && "rotate-90",
                          )}
                        />
                      </Button>
                    ) : (
                      <span className="ms-0.5 size-5 shrink-0" aria-hidden />
                    )}
                    <button
                      type="button"
                      onClick={() => openBot(bot)}
                      className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1 text-left text-xs font-medium text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <ProjectFavicon
                        project={bot}
                        fallbackIcon={BotIcon}
                        className="size-4 shrink-0"
                      />
                      <span className="min-w-0 flex-1 truncate">{bot.title}</span>
                    </button>
                    <div className="flex shrink-0 items-center opacity-0 transition-opacity group-hover/bot-row:opacity-100 group-focus-within/bot-row:opacity-100">
                      <SharedTooltipTrigger
                        render={
                          <Button
                            type="button"
                            size="icon-micro"
                            variant="ghost-muted"
                            aria-label={gt`Persona & memory for ${{ bot: bot.title }}`}
                            onClick={() => setMemoryTarget(bot)}
                          />
                        }
                        label={gt`Persona & memory`}
                      >
                        <BrainIcon />
                      </SharedTooltipTrigger>
                    </div>
                  </div>

                  {botExpanded ? (
                    <ul
                      className="ms-5 flex flex-col gap-px border-s border-sidebar-border ps-1.5 pb-0.5"
                      role="list"
                      aria-label={gt`Chats for ${{ bot: bot.title }}`}
                    >
                      {sessions.map((thread) => {
                        const active = isThreadRoutePathname(pathname, {
                          environmentId: thread.environmentId,
                          threadId: thread.id,
                        });
                        const working = isThreadWorking(thread);
                        const activityAt = resolveThreadActivityTimestamp(thread);
                        const timeLabel =
                          activityAt === null
                            ? ""
                            : formatRelativeTimeLabel(activityAt, nowMs, messages);
                        return (
                          <BotSessionRow
                            key={`${thread.environmentId}:${thread.id}`}
                            thread={thread}
                            bot={bot}
                            active={active}
                            working={working}
                            timeLabel={timeLabel}
                            onOpen={() => {
                              if (isMobile) setOpenMobile(false);
                              openThread(thread.environmentId, thread.id);
                            }}
                          />
                        );
                      })}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )
      ) : null}

      <CreateBotDialog open={createOpen} onOpenChange={setCreateOpen} />

      {memoryTarget !== null ? (
        <BotMemoryDrawer
          open
          onOpenChange={(open) => {
            if (!open) setMemoryTarget(null);
          }}
          environmentId={memoryTarget.environmentId}
          projectId={memoryTarget.id}
          projectTitle={memoryTarget.title}
        />
      ) : null}

      {editTarget !== null ? (
        <EditBotDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          bot={{
            environmentId: editTarget.environmentId,
            projectId: editTarget.id,
            title: editTarget.title,
            workspaceRoot: editTarget.workspaceRoot,
            projectIcon: editTarget.projectIcon ?? null,
          }}
        />
      ) : null}

      {deleteTarget !== null ? (
        <BotDeleteDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          bot={{
            environmentId: deleteTarget.environmentId,
            projectId: deleteTarget.id,
            title: deleteTarget.title,
          }}
        />
      ) : null}
    </div>
  );
}
