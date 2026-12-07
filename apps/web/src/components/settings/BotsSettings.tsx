import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, Var } from "gt-react";
import { BotIcon, BrainIcon, MessageSquareIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { ProjectFavicon } from "~/components/ProjectFavicon";
import { BotMemoryDrawer } from "~/components/bots/BotMemoryDrawer";
import { CreateBotDialog } from "~/components/bots/CreateBotDialog";
import {
  formatFailureMessage,
  useBotCapableEnvironmentIds,
  useBotCommands,
  useBotProjects,
} from "~/components/bots/useBots";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { SettingsRow, SettingsSection, SettingsPageContainer } from "./settingsLayout";

function BotSettingsRow(props: {
  readonly bot: EnvironmentProject;
  readonly environmentLabel: string | null;
  readonly showEnvironment: boolean;
  readonly onOpenMemory: () => void;
  readonly onRequestDelete: () => void;
}) {
  const gt = useGT();
  const { bot } = props;
  const canDelete = useAtomValue(serverEnvironment.deleteBot.permissionAtom(bot.environmentId));
  const { openBotHomeChat } = useBotCommands();

  return (
    <SettingsRow
      title={
        <span className="flex min-w-0 items-center gap-2">
          <ProjectFavicon project={bot} fallbackIcon={BotIcon} className="size-4 shrink-0" />
          <span className="truncate">{bot.title}</span>
        </span>
      }
      description={
        props.showEnvironment && props.environmentLabel !== null
          ? props.environmentLabel
          : undefined
      }
      control={
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="secondary"
            onClick={() =>
              void openBotHomeChat({ environmentId: bot.environmentId, projectId: bot.id })
            }
          >
            <MessageSquareIcon />
            <T>Home chat</T>
          </Button>
          <Button type="button" size="xs" variant="outline" onClick={props.onOpenMemory}>
            <BrainIcon />
            <T>Persona & memory</T>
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
  const bots = useBotProjects();
  const capableEnvIds = useBotCapableEnvironmentIds();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const { deleteBot } = useBotCommands();

  const defaultBotEnvId =
    (primaryEnvironmentId && capableEnvIds.includes(primaryEnvironmentId)
      ? primaryEnvironmentId
      : capableEnvIds[0]) ?? null;
  const canCreate = useAtomValue(serverEnvironment.createBot.permissionAtom(defaultBotEnvId));
  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );

  const [createOpen, setCreateOpen] = useState(false);
  const [memoryTarget, setMemoryTarget] = useState<EnvironmentProject | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EnvironmentProject | null>(null);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleConfirmDelete = async () => {
    if (deleteTarget === null || deleting) return;
    setDeleting(true);
    const result = await deleteBot({
      environmentId: deleteTarget.environmentId,
      input: { projectId: deleteTarget.id, deleteFiles },
    });
    setDeleting(false);
    if (AsyncResult.isSuccess(result)) {
      toastManager.add({
        type: "success",
        title: m(msg("Bot removed")),
        description: deleteTarget.title,
      });
      setDeleteTarget(null);
      setDeleteFiles(false);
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
            disabled={!canCreate || capableEnvIds.length === 0}
            onClick={() => setCreateOpen(true)}
          >
            <PlusIcon />
            <T>New bot</T>
          </Button>
        }
      >
        {bots.length === 0 ? (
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
              disabled={!canCreate || capableEnvIds.length === 0}
              onClick={() => setCreateOpen(true)}
            >
              <PlusIcon />
              <T>New bot</T>
            </Button>
          </div>
        ) : (
          bots.map((bot) => (
            <BotSettingsRow
              key={`${bot.environmentId}:${bot.id}`}
              bot={bot}
              environmentLabel={environmentLabelById.get(bot.environmentId) ?? null}
              showEnvironment={capableEnvIds.length > 1}
              onOpenMemory={() => setMemoryTarget(bot)}
              onRequestDelete={() => {
                setDeleteFiles(false);
                setDeleteTarget(bot);
              }}
            />
          ))
        )}
      </SettingsSection>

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
                Delete <Var>{deleteTarget?.title ?? ""}</Var>?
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
    </SettingsPageContainer>
  );
}
