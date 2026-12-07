import { isListedThreadLineage } from "@t3tools/contracts";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { BotIcon, BrainIcon, ChevronRightIcon, ExternalLinkIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { ProjectFavicon } from "~/components/ProjectFavicon";
import { Button } from "~/components/ui/button";
import { CollapsibleSectionHeader } from "~/components/ui/collapsible-section-header";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useSidebarMobile } from "~/components/ui/sidebar";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useQuietThreadShells } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { isThreadRoutePathname } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { BotMemoryDrawer } from "./BotMemoryDrawer";
import { CreateBotDialog } from "./CreateBotDialog";
import { useBotCapableEnvironmentIds, useBotCommands, useBotProjects } from "./useBots";

const EMPTY_SESSIONS: ReadonlyArray<EnvironmentThreadShell> = [];
const COLLAPSED_BOT_KEYS_SCHEMA = Schema.Array(Schema.String);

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
  const { openBotHomeChat, openThread } = useBotCommands();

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
                  void navigate({ to: "/bots" });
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
                      onClick={() => {
                        void openBotHomeChat(
                          { environmentId: bot.environmentId, projectId: bot.id },
                          {
                            onNavigate: () => {
                              if (isMobile) setOpenMobile(false);
                            },
                          },
                        );
                      }}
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
                          <li key={`${thread.environmentId}:${thread.id}`}>
                            <button
                              type="button"
                              onClick={() => {
                                if (isMobile) setOpenMobile(false);
                                openThread(thread.environmentId, thread.id);
                              }}
                              aria-current={active ? "page" : undefined}
                              className={cn(
                                "flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-1.5 text-left text-xs text-sidebar-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                                active
                                  ? "bg-sidebar-row-hover font-medium text-sidebar-foreground"
                                  : "hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                              )}
                            >
                              <span
                                aria-hidden
                                className={cn(
                                  "size-1.5 shrink-0 rounded-full",
                                  working ? "bg-primary" : "bg-sidebar-border",
                                )}
                              />
                              {working ? (
                                <span className="sr-only">
                                  <T>Working</T>
                                </span>
                              ) : null}
                              <span className="min-w-0 flex-1 truncate">{thread.title}</span>
                              {timeLabel.length > 0 ? (
                                <span className="shrink-0 text-2xs tabular-nums text-sidebar-muted-foreground">
                                  {timeLabel}
                                </span>
                              ) : null}
                            </button>
                          </li>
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
          workspaceRoot={memoryTarget.workspaceRoot}
        />
      ) : null}
    </div>
  );
}
