import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { msg, part, plural, T, useGT } from "gt-react";
import {
  BotIcon,
  BrainIcon,
  LayersIcon,
  MessageSquareIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { ProjectFavicon } from "~/components/ProjectFavicon";
import { BotDeleteDialog } from "~/components/bots/BotDeleteDialog";
import { BotMemoryDrawer } from "~/components/bots/BotMemoryDrawer";
import { CreateBotDialog } from "~/components/bots/CreateBotDialog";
import { EditBotDialog } from "~/components/bots/EditBotDialog";
import {
  formatByteCount,
  formatFailureMessage,
  useBotCommands,
  useBotSummaries,
  type ScopedBotSummary,
} from "~/components/bots/useBots";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { SettingsRow, SettingsSection, SettingsPageContainer } from "./settingsLayout";

function BotSettingsRow(props: {
  readonly entry: ScopedBotSummary;
  readonly showEnvironment: boolean;
  readonly consolidating: boolean;
  readonly onOpenHomeChat: () => void;
  readonly onOpenMemory: () => void;
  readonly onConsolidate: () => void;
  readonly onEdit: () => void;
  readonly onRequestDelete: () => void;
}) {
  const gt = useGT();
  const { bot, environmentId, environmentLabel } = props.entry;
  const canConsolidate = useAtomValue(
    serverEnvironment.consolidateBotMemory.permissionAtom(environmentId),
  );
  const canDelete = useAtomValue(serverEnvironment.deleteBot.permissionAtom(environmentId));
  const canEditBot = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const projectLike = {
    environmentId,
    id: bot.projectId,
    workspaceRoot: bot.workspaceRoot,
    title: bot.title,
    faviconPath: null,
    projectIcon: bot.projectIcon,
  };

  return (
    <SettingsRow
      title={
        <span className="flex min-w-0 items-center gap-2">
          <ProjectFavicon
            project={projectLike}
            fallbackIcon={BotIcon}
            className="size-4 shrink-0"
          />
          <span className="truncate">{bot.title}</span>
        </span>
      }
      description={bot.purpose.length > 0 ? bot.purpose : <T>No purpose description set.</T>}
      status={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {props.showEnvironment ? <span>{environmentLabel}</span> : null}
          <span>{`SOUL ${formatByteCount(bot.soulBytes)}`}</span>
          <span>{`MEMORY ${formatByteCount(bot.memoryBytes)}`}</span>
          <span>
            {gt`${plural(
              { count: bot.memoryFileCount },
              {
                one: part`${{ count: bot.memoryFileCount }} archive note`,
                other: part`${{ count: bot.memoryFileCount }} archive notes`,
              },
            )}`}
          </span>
          {bot.trackedFolderCount > 0 ? (
            <span>
              {gt`${plural(
                { count: bot.trackedFolderCount },
                {
                  one: part`${{ count: bot.trackedFolderCount }} repo`,
                  other: part`${{ count: bot.trackedFolderCount }} repos`,
                },
              )}`}
            </span>
          ) : null}
        </span>
      }
      control={
        <div className="flex flex-wrap items-center justify-end gap-1.5">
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
            disabled={!canConsolidate || props.consolidating}
            onClick={props.onConsolidate}
          >
            {props.consolidating ? <Spinner /> : <LayersIcon />}
            <T>Consolidate</T>
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Edit ${{ bot: bot.title }}`}
            disabled={!canEditBot}
            onClick={props.onEdit}
          >
            <PencilIcon />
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
      }
    />
  );
}

export function BotsSettings() {
  const gt = useGT();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/settings/bots" });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { capableEnvironmentIds, entries, loading } = useBotSummaries();
  const { openBotHomeChat, consolidateBotMemory, openThread } = useBotCommands();

  const defaultBotEnvId =
    (primaryEnvironmentId && capableEnvironmentIds.includes(primaryEnvironmentId)
      ? primaryEnvironmentId
      : capableEnvironmentIds[0]) ?? null;
  const canCreate = useAtomValue(serverEnvironment.createBot.permissionAtom(defaultBotEnvId));

  const [createOpen, setCreateOpen] = useState(false);
  const createDialogOpen = createOpen || search.new === true;
  const [memoryTarget, setMemoryTarget] = useState<ScopedBotSummary | null>(null);
  const [editTarget, setEditTarget] = useState<ScopedBotSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ScopedBotSummary | null>(null);
  const [consolidatingKey, setConsolidatingKey] = useState<string | null>(null);

  const handleConsolidate = async (entry: ScopedBotSummary) => {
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

  return (
    <SettingsPageContainer>
      <SettingsSection
        id="settings-bots"
        title={gt`Bots`}
        description={
          <T>
            Persistent roles with git-backed SOUL.md personas and MEMORY.md knowledge injected
            automatically across sessions and models.
          </T>
        }
        headerAction={
          <Button
            type="button"
            size="sm"
            disabled={!canCreate || capableEnvironmentIds.length === 0}
            onClick={() => setCreateOpen(true)}
          >
            <PlusIcon />
            <T>New bot</T>
          </Button>
        }
      >
        {loading && entries.length === 0 ? (
          <div className="flex items-center justify-center py-10">
            <Spinner />
          </div>
        ) : entries.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-3 py-10 text-center">
            <BotIcon className="size-6 text-muted-foreground" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                <T>No bots yet</T>
              </p>
              <p className="max-w-md text-pretty text-sm text-muted-foreground">
                <T>
                  Create a bot to give an assistant a durable role, long-term memory, and a
                  dedicated home chat.
                </T>
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              disabled={!canCreate || capableEnvironmentIds.length === 0}
              onClick={() => setCreateOpen(true)}
            >
              <PlusIcon />
              <T>New bot</T>
            </Button>
          </div>
        ) : (
          entries.map((entry) => (
            <BotSettingsRow
              key={`${entry.environmentId}:${entry.bot.projectId}`}
              entry={entry}
              showEnvironment={capableEnvironmentIds.length > 1}
              consolidating={consolidatingKey === `${entry.environmentId}:${entry.bot.projectId}`}
              onOpenHomeChat={() =>
                void openBotHomeChat({
                  environmentId: entry.environmentId,
                  projectId: entry.bot.projectId,
                })
              }
              onOpenMemory={() => setMemoryTarget(entry)}
              onConsolidate={() => void handleConsolidate(entry)}
              onEdit={() => setEditTarget(entry)}
              onRequestDelete={() => setDeleteTarget(entry)}
            />
          ))
        )}
      </SettingsSection>

      <CreateBotDialog
        open={createDialogOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open && search.new) {
            void navigate({
              to: "/settings/bots",
              search: ({ new: _closed, ...rest }) => rest,
              replace: true,
            });
          }
        }}
      />

      {memoryTarget !== null ? (
        <BotMemoryDrawer
          open
          onOpenChange={(open) => {
            if (!open) setMemoryTarget(null);
          }}
          environmentId={memoryTarget.environmentId}
          projectId={memoryTarget.bot.projectId}
          projectTitle={memoryTarget.bot.title}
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
            projectId: editTarget.bot.projectId,
            title: editTarget.bot.title,
            workspaceRoot: editTarget.bot.workspaceRoot,
            projectIcon: editTarget.bot.projectIcon,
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
            projectId: deleteTarget.bot.projectId,
            title: deleteTarget.bot.title,
          }}
        />
      ) : null}
    </SettingsPageContainer>
  );
}
