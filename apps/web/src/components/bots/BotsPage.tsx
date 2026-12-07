import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { BotDetail, BotSummary, EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { msg, part, plural, T, useGT, Var } from "gt-react";
import {
  BotIcon,
  BrainIcon,
  LayersIcon,
  MessageSquareIcon,
  PlusIcon,
  SettingsIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { ProjectFavicon } from "~/components/ProjectFavicon";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { isElectron } from "~/env";
import { useStableCallback } from "~/hooks/useStableCallback";
import { m } from "~/i18n/messages";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { BotMemoryDrawer } from "./BotMemoryDrawer";
import { CreateBotDialog } from "./CreateBotDialog";
import {
  formatByteCount,
  formatFailureMessage,
  useBotCapableEnvironmentIds,
  useBotCommands,
  useBotProjects,
} from "./useBots";

interface ScopedBotEntry {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly bot: BotSummary;
}

function BotCard(props: {
  readonly entry: ScopedBotEntry;
  readonly showEnvironmentBadge: boolean;
  readonly isConsolidating: boolean;
  readonly onOpenHomeChat: () => void;
  readonly onOpenMemory: () => void;
  readonly onConsolidate: () => void;
  readonly onOpenSettings: (projectLike: {
    readonly environmentId: EnvironmentId;
    readonly id: BotSummary["projectId"];
    readonly workspaceRoot: string;
  }) => void;
  readonly onRequestDelete: () => void;
}) {
  const gt = useGT();
  const { bot, environmentId, environmentLabel } = props.entry;
  const canConsolidate = useAtomValue(
    serverEnvironment.consolidateBotMemory.permissionAtom(environmentId),
  );
  const canDelete = useAtomValue(serverEnvironment.deleteBot.permissionAtom(environmentId));
  const projectLike = {
    environmentId,
    id: bot.projectId,
    workspaceRoot: bot.workspaceRoot,
    title: bot.title,
    faviconPath: null,
    projectIcon: bot.projectIcon,
  };

  return (
    <section className="flex flex-col justify-between gap-4 rounded-xl border bg-card p-4 text-card-foreground shadow-xs/5">
      <div className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/50">
            <ProjectFavicon project={projectLike} fallbackIcon={BotIcon} className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-semibold">{bot.title}</h2>
              {props.showEnvironmentBadge ? (
                <Badge size="sm" variant="outline">
                  {environmentLabel}
                </Badge>
              ) : null}
            </div>
            <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
              {bot.purpose.length > 0 ? bot.purpose : <T>No purpose description set.</T>}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <Badge size="sm" variant="secondary">
            {`SOUL ${formatByteCount(bot.soulBytes)}`}
          </Badge>
          <Badge size="sm" variant="secondary">
            {`MEMORY ${formatByteCount(bot.memoryBytes)}`}
          </Badge>
          <Badge size="sm" variant="secondary">
            {gt`${plural(
              { count: bot.memoryFileCount },
              {
                one: part`${{ count: bot.memoryFileCount }} archive note`,
                other: part`${{ count: bot.memoryFileCount }} archive notes`,
              },
            )}`}
          </Badge>
          {bot.trackedFolderCount > 0 ? (
            <Badge size="sm" variant="info">
              {gt`${plural(
                { count: bot.trackedFolderCount },
                {
                  one: part`${{ count: bot.trackedFolderCount }} repo`,
                  other: part`${{ count: bot.trackedFolderCount }} repos`,
                },
              )}`}
            </Badge>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="xs" variant="secondary" onClick={props.onOpenHomeChat}>
            <MessageSquareIcon />
            <T>Home chat</T>
          </Button>
          <Button type="button" size="xs" variant="outline" onClick={props.onOpenMemory}>
            <BrainIcon />
            <T>Persona & memory</T>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={!canConsolidate || props.isConsolidating}
            onClick={props.onConsolidate}
          >
            {props.isConsolidating ? <Spinner /> : <LayersIcon />}
            <T>Consolidate</T>
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Project settings for ${{ bot: bot.title }}`}
            onClick={() => props.onOpenSettings(projectLike)}
          >
            <SettingsIcon />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-destructive"
            disabled={!canDelete}
            aria-label={gt`Delete ${{ bot: bot.title }}`}
            onClick={props.onRequestDelete}
          >
            <Trash2Icon />
          </Button>
        </div>
      </div>
    </section>
  );
}

export function BotsPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/bots" });
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const botProjects = useBotProjects();
  const capableEnvIds = useBotCapableEnvironmentIds();
  const {
    listBots,
    openBotHomeChat,
    openBotSettings,
    consolidateBotMemory,
    deleteBot,
    openThread,
  } = useBotCommands();

  const primaryCapableEnvId =
    (primaryEnvironmentId && capableEnvIds.includes(primaryEnvironmentId)
      ? primaryEnvironmentId
      : capableEnvIds[0]) ?? null;
  const canCreate = useAtomValue(serverEnvironment.createBot.permissionAtom(primaryCapableEnvId));

  const [entries, setEntries] = useState<ReadonlyArray<ScopedBotEntry>>([]);
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const createDialogOpen = createOpen || search.new === true;
  const [drawerTarget, setDrawerTarget] = useState<ScopedBotEntry | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ScopedBotEntry | null>(null);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [consolidatingKey, setConsolidatingKey] = useState<string | null>(null);

  const capableEnvKey = capableEnvIds.join(",");
  const botProjectsKey = botProjects
    .map((project) => `${project.environmentId}:${project.id}:${project.title}`)
    .join(",");
  const fetchKey = `${capableEnvKey}|${botProjectsKey}`;

  const runFetchAllBots = useStableCallback(async (_key: string, isCancelled?: () => boolean) => {
    if (capableEnvIds.length === 0) {
      setEntries([]);
      return;
    }
    setLoading(true);
    const nextEntries: ScopedBotEntry[] = [];
    for (const environmentId of capableEnvIds) {
      const label =
        environments.find((env) => env.environmentId === environmentId)?.label ?? environmentId;
      const result = await listBots({ environmentId, input: {} });
      if (isCancelled?.()) return;
      if (AsyncResult.isSuccess(result)) {
        for (const bot of result.value.bots) {
          nextEntries.push({ environmentId, environmentLabel: label, bot });
        }
      }
    }
    if (isCancelled?.()) return;
    setEntries(nextEntries.toSorted((a, b) => a.bot.title.localeCompare(b.bot.title)));
    setLoading(false);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches bot workspace summaries from connected servers when the page opens or project list changes
  useEffect(() => {
    let cancelled = false;
    void runFetchAllBots(fetchKey, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [fetchKey, runFetchAllBots]);

  const handleCreated = (bot: BotDetail, environmentId: EnvironmentId) => {
    void runFetchAllBots(fetchKey);
    if (bot.homeThreadId !== null) {
      openThread(environmentId, bot.homeThreadId);
    }
  };

  const handleConsolidate = async (entry: ScopedBotEntry) => {
    const key = `${entry.environmentId}:${entry.bot.projectId}`;
    setConsolidatingKey(key);
    const result = await consolidateBotMemory({
      environmentId: entry.environmentId,
      input: { projectId: entry.bot.projectId },
    });
    setConsolidatingKey(null);
    if (AsyncResult.isSuccess(result)) {
      openThread(entry.environmentId, result.value.threadId);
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

  const handleConfirmDelete = async () => {
    if (deleteTarget === null || deleting) return;
    setDeleting(true);
    const result = await deleteBot({
      environmentId: deleteTarget.environmentId,
      input: { projectId: deleteTarget.bot.projectId, deleteFiles },
    });
    setDeleting(false);
    if (AsyncResult.isSuccess(result)) {
      const removedTitle = deleteTarget.bot.title;
      setDeleteTarget(null);
      setDeleteFiles(false);
      toastManager.add({
        type: "success",
        title: m(msg("Bot removed")),
        description: removedTitle,
      });
      void runFetchAllBots(fetchKey);
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: m(msg("Could not delete bot")),
        description: formatFailureMessage(squashAtomCommandFailure(result)),
      });
    }
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("bots", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Bots breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T>Bots</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Refresh bots`}
              disabled={loading}
              onClick={() => void runFetchAllBots(fetchKey)}
            >
              <RefreshIcon refreshing={loading} />
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!canCreate || capableEnvIds.length === 0}
              onClick={() => setCreateOpen(true)}
            >
              <PlusIcon />
              <T>New bot</T>
            </Button>
          </div>
        </WorkspacePageHeader>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <WorkspacePageContainer width="wide">
            <div className="flex flex-col gap-1">
              <p className="text-sm text-muted-foreground">
                <T>
                  Persistent roles with git-backed SOUL.md personas and MEMORY.md knowledge injected
                  automatically across sessions and models.
                </T>
              </p>
            </div>

            {loading && entries.length === 0 ? (
              <div className="flex items-center justify-center py-16">
                <Spinner />
              </div>
            ) : entries.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <BotIcon />
                  </EmptyMedia>
                  <EmptyTitle>
                    <T>No bots yet</T>
                  </EmptyTitle>
                  <EmptyDescription>
                    <T>
                      Create a bot to give an assistant a durable role, long-term memory, and a
                      dedicated home chat.
                    </T>
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button
                    type="button"
                    disabled={!canCreate || capableEnvIds.length === 0}
                    onClick={() => setCreateOpen(true)}
                  >
                    <PlusIcon />
                    <T>New bot</T>
                  </Button>
                </EmptyContent>
              </Empty>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {entries.map((entry) => {
                  const rowKey = `${entry.environmentId}:${entry.bot.projectId}`;
                  return (
                    <BotCard
                      key={rowKey}
                      entry={entry}
                      showEnvironmentBadge={capableEnvIds.length > 1}
                      isConsolidating={consolidatingKey === rowKey}
                      onOpenHomeChat={() =>
                        void openBotHomeChat({
                          environmentId: entry.environmentId,
                          projectId: entry.bot.projectId,
                        })
                      }
                      onOpenMemory={() => setDrawerTarget(entry)}
                      onConsolidate={() => void handleConsolidate(entry)}
                      onOpenSettings={(projectLike) => openBotSettings(projectLike)}
                      onRequestDelete={() => {
                        setDeleteFiles(false);
                        setDeleteTarget(entry);
                      }}
                    />
                  );
                })}
              </div>
            )}
          </WorkspacePageContainer>
        </div>
      </div>

      <CreateBotDialog
        open={createDialogOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open && search.new) {
            void navigate({ to: "/bots", search: {}, replace: true });
          }
        }}
        onCreated={handleCreated}
      />

      {drawerTarget !== null ? (
        <BotMemoryDrawer
          open
          onOpenChange={(open) => {
            if (!open) setDrawerTarget(null);
          }}
          environmentId={drawerTarget.environmentId}
          projectId={drawerTarget.bot.projectId}
          projectTitle={drawerTarget.bot.title}
          workspaceRoot={drawerTarget.bot.workspaceRoot}
          onSaved={() => void runFetchAllBots(fetchKey)}
        />
      ) : null}

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) {
            setDeleteTarget(null);
            setDeleteFiles(false);
          }
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Delete <Var>{deleteTarget?.bot.title ?? ""}</Var>?
              </T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                This removes the bot project and its threads from T3 Code. Optionally delete its
                markdown workspace folder from disk as well.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="px-6 pb-4">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={deleteFiles}
                onCheckedChange={(checked) => setDeleteFiles(checked === true)}
              />
              <span>
                <T>Also delete bot files on disk</T>
              </span>
            </label>
          </div>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" variant="ghost" disabled={deleting} />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {deleting ? <Spinner /> : null}
              <T>Delete bot</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SidebarInset>
  );
}
