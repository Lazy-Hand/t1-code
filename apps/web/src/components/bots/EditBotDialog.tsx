import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectIconOverride, ProjectId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT } from "gt-react";
import { BotIcon } from "lucide-react";
import { useState } from "react";

import { ProjectFavicon } from "~/components/ProjectFavicon";
import { ProjectIconPickerDialog } from "~/components/settings/ProjectIconPickerDialog";
import { SettingResetButton } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { formatFailureMessage, useBotCommands } from "./useBots";

export interface EditableBot {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly projectIcon: ProjectIconOverride | null;
}

export function EditBotDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly bot: EditableBot;
}) {
  const gt = useGT();
  const { environmentId, projectId, workspaceRoot } = props.bot;
  const { updateBot } = useBotCommands();

  const [name, setName] = useState(props.bot.title);
  const [icon, setIcon] = useState(props.bot.projectIcon);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const trimmedName = name.trim();
  const titleChanged = trimmedName !== props.bot.title;
  const iconChanged = JSON.stringify(icon) !== JSON.stringify(props.bot.projectIcon);
  const canSave = trimmedName.length > 0 && (titleChanged || iconChanged) && !saving;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    const result = await updateBot({
      environmentId,
      input: {
        projectId,
        ...(titleChanged ? { title: trimmedName } : {}),
        ...(iconChanged ? { projectIcon: icon } : {}),
      },
    });
    setSaving(false);
    if (AsyncResult.isSuccess(result)) {
      props.onOpenChange(false);
      toastManager.add({
        type: "success",
        title: m(msg("Bot updated")),
        description: trimmedName,
      });
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: m(msg("Could not update bot")),
        description: formatFailureMessage(squashAtomCommandFailure(result)),
      });
    }
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!saving) props.onOpenChange(open);
      }}
    >
      <DialogPopup className="max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Edit bot</T>
            </DialogTitle>
            <DialogDescription>
              <T>Change how this bot appears in the sidebar and bot lists.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="edit-bot-name">
                  <T>Name</T>
                </Label>
                <Input
                  id="edit-bot-name"
                  autoFocus
                  required
                  maxLength={128}
                  disabled={saving}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
                {trimmedName.length === 0 ? (
                  <p className="text-xs text-destructive">
                    <T>Enter a bot name.</T>
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <Label>
                    <T>Icon</T>
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    <T>Shown in the sidebar, bot lists, and thread headers.</T>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <ProjectFavicon
                    project={{
                      environmentId,
                      workspaceRoot,
                      title: trimmedName.length > 0 ? trimmedName : props.bot.title,
                      faviconPath: null,
                      projectIcon: icon,
                    }}
                    fallbackIcon={BotIcon}
                    className="size-6"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={saving}
                    onClick={() => setIconPickerOpen(true)}
                  >
                    <T>Choose icon</T>
                  </Button>
                  {icon !== null ? (
                    <SettingResetButton
                      ariaLabel={gt`Reset bot icon`}
                      disabled={saving}
                      onClick={() => setIcon(null)}
                    />
                  ) : null}
                </div>
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="ghost" disabled={saving} />}>
              <T>Cancel</T>
            </DialogClose>
            <Button type="submit" data-slot="dialog-action" disabled={!canSave}>
              {saving ? <Spinner /> : null}
              <T context="button, saves bot name and icon">Save</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>

      {iconPickerOpen ? (
        <ProjectIconPickerDialog
          current={icon}
          projectName={trimmedName.length > 0 ? trimmedName : props.bot.title}
          open
          onOpenChange={setIconPickerOpen}
          onSelect={setIcon}
        />
      ) : null}
    </Dialog>
  );
}
