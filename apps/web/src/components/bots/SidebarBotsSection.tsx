import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { BotIcon, BrainIcon, ExternalLinkIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { ProjectFavicon } from "~/components/ProjectFavicon";
import { Button } from "~/components/ui/button";
import { CollapsibleSectionHeader } from "~/components/ui/collapsible-section-header";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useSidebarMobile } from "~/components/ui/sidebar";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { BotMemoryDrawer } from "./BotMemoryDrawer";
import { CreateBotDialog } from "./CreateBotDialog";
import { useBotCapableEnvironmentIds, useBotCommands, useBotProjects } from "./useBots";

export function SidebarBotsSection() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const bots = useBotProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const capableEnvIds = useBotCapableEnvironmentIds();
  const { openBotHomeChat } = useBotCommands();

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
  const [createOpen, setCreateOpen] = useState(false);
  const [memoryTarget, setMemoryTarget] = useState<EnvironmentProject | null>(null);

  if (capableEnvIds.length === 0 && bots.length === 0) {
    return null;
  }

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
            {bots.map((bot) => (
              <li
                key={`${bot.environmentId}:${bot.id}`}
                className="group/bot-row flex items-center gap-1 rounded-md px-1 hover:bg-sidebar-row-hover"
              >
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
              </li>
            ))}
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
