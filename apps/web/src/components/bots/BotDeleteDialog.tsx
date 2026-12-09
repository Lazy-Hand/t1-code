import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg, T, Var } from "gt-react";
import { useState } from "react";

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
import { formatFailureMessage, useBotCommands } from "./useBots";

export interface DeletableBot {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly title: string;
}

export function BotDeleteDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly bot: DeletableBot;
}) {
  const { deleteBot } = useBotCommands();
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    const result = await deleteBot({
      environmentId: props.bot.environmentId,
      input: { projectId: props.bot.projectId, deleteFiles },
    });
    setDeleting(false);
    if (AsyncResult.isSuccess(result)) {
      toastManager.add({
        type: "success",
        title: m(msg("Bot removed")),
        description: props.bot.title,
      });
      props.onOpenChange(false);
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
    <AlertDialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open && !deleting) {
          setDeleteFiles(false);
          props.onOpenChange(open);
        }
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>
              Delete <Var>{props.bot.title}</Var>?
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
  );
}
