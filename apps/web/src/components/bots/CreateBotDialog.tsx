import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type BotDetail,
  type BotTemplateId,
  type EnvironmentId,
  type ProjectIconOverride,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, useMessages } from "gt-react";
import { useState, type FormEvent } from "react";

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
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { formatFailureMessage, useBotCapableEnvironmentIds, useBotCommands } from "./useBots";

const BOT_TEMPLATE_OPTIONS = [
  {
    id: "general",
    label: msg({ context: "bot template preset" })`General`,
    hint: msg`Personal collaborator with persistent notes and context.`,
  },
  {
    id: "architect",
    label: msg({ context: "bot template preset" })`Architect`,
    hint: msg`System design, boundaries, and architecture decision tracking.`,
  },
  {
    id: "reviewer",
    label: msg({ context: "bot template preset" })`Reviewer`,
    hint: msg`Code review standards, invariants, and regression checks.`,
  },
  {
    id: "researcher",
    label: msg({ context: "bot template preset" })`Researcher`,
    hint: msg`Deep exploration and topical markdown research archives.`,
  },
  {
    id: "ops",
    label: msg({ context: "bot template preset" })`Operations`,
    hint: msg`Runbooks, diagnostics, and recurring incident notes.`,
  },
] as const;

const QUICK_EMOJIS = ["🤖", "🧠", "🧭", "🛡️", "🔍", "⚙️"] as const;

export function CreateBotDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly defaultEnvironmentId?: EnvironmentId | null;
  readonly onCreated?: (bot: BotDetail, environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const capableEnvIds = useBotCapableEnvironmentIds();
  const { environments } = useEnvironments();
  const { createBot, openThread } = useBotCommands();

  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [template, setTemplate] = useState<BotTemplateId>("general");
  const [emoji, setEmoji] = useState("🤖");
  const [selectedEnvId, setSelectedEnvId] = useState<EnvironmentId | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const fallbackEnvId =
    (props.defaultEnvironmentId && capableEnvIds.includes(props.defaultEnvironmentId)
      ? props.defaultEnvironmentId
      : null) ??
    (primaryEnvironmentId && capableEnvIds.includes(primaryEnvironmentId)
      ? primaryEnvironmentId
      : null) ??
    capableEnvIds[0] ??
    null;

  const targetEnvId =
    selectedEnvId !== null && capableEnvIds.includes(selectedEnvId) ? selectedEnvId : fallbackEnvId;
  const canCreate = useAtomValue(serverEnvironment.createBot.permissionAtom(targetEnvId));

  const selectedTemplate =
    BOT_TEMPLATE_OPTIONS.find((item) => item.id === template) ?? BOT_TEMPLATE_OPTIONS[0]!;

  const resetForm = () => {
    setName("");
    setPurpose("");
    setTemplate("general");
    setEmoji("🤖");
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!canCreate || trimmedName.length === 0 || targetEnvId === null || submitting) return;

    setSubmitting(true);
    const trimmedPurpose = purpose.trim();
    const trimmedEmoji = emoji.trim();
    const icon: ProjectIconOverride | undefined =
      trimmedEmoji.length > 0 ? { kind: "emoji", emoji: trimmedEmoji } : undefined;

    const result = await createBot({
      environmentId: targetEnvId,
      input: {
        name: trimmedName,
        template,
        ...(trimmedPurpose.length > 0 ? { purpose: trimmedPurpose } : {}),
        ...(icon !== undefined ? { icon } : {}),
      },
    });
    setSubmitting(false);

    if (AsyncResult.isSuccess(result)) {
      resetForm();
      props.onOpenChange(false);
      toastManager.add({
        type: "success",
        title: m(msg("Bot created")),
        description: result.value.bot.title,
      });
      if (props.onCreated) {
        props.onCreated(result.value.bot, targetEnvId);
      } else if (result.value.bot.homeThreadId !== null) {
        openThread(targetEnvId, result.value.bot.homeThreadId);
      }
      return;
    }

    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: m(msg("Could not create bot")),
        description: formatFailureMessage(squashAtomCommandFailure(result)),
      });
    }
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!submitting) {
          if (!open) resetForm();
          props.onOpenChange(open);
        }
      }}
    >
      <DialogPopup className="max-w-lg">
        <form className="flex min-h-0 flex-col" onSubmit={(event) => void handleSubmit(event)}>
          <DialogHeader>
            <DialogTitle>
              <T>New bot</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Create a persistent role with its own workspace, SOUL.md persona, and cross-session
                memory.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              {capableEnvIds.length > 1 ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="create-bot-env">
                    <T>Environment</T>
                  </Label>
                  <Select
                    value={targetEnvId ?? ""}
                    onValueChange={(value) => {
                      if (value !== null && value.length > 0) {
                        setSelectedEnvId(value as EnvironmentId);
                      }
                    }}
                  >
                    <SelectTrigger id="create-bot-env" aria-label={gt`Environment`}>
                      <SelectValue>
                        {environments.find((env) => env.environmentId === targetEnvId)?.label ??
                          targetEnvId}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {capableEnvIds.map((envId) => (
                        <SelectItem key={envId} value={envId}>
                          {environments.find((env) => env.environmentId === envId)?.label ?? envId}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              ) : null}

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="create-bot-name">
                  <T>Name</T>
                </Label>
                <Input
                  id="create-bot-name"
                  autoFocus
                  required
                  placeholder={gt`e.g. Architect, Code Reviewer, Research Lead`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="create-bot-purpose">
                  <T>Purpose</T>
                </Label>
                <Input
                  id="create-bot-purpose"
                  placeholder={gt`One sentence describing what this bot owns`}
                  value={purpose}
                  onChange={(event) => setPurpose(event.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="create-bot-template">
                    <T>Template</T>
                  </Label>
                  <Select
                    value={template}
                    onValueChange={(value) => {
                      if (value !== null) setTemplate(value as BotTemplateId);
                    }}
                  >
                    <SelectTrigger id="create-bot-template" aria-label={gt`Template`}>
                      <SelectValue>{resolve(selectedTemplate.label)}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {BOT_TEMPLATE_OPTIONS.map((option) => (
                        <SelectItem key={option.id} value={option.id}>
                          {resolve(option.label)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <p className="text-xs text-muted-foreground">{resolve(selectedTemplate.hint)}</p>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="create-bot-emoji">
                    <T>Icon emoji</T>
                  </Label>
                  <Input
                    id="create-bot-emoji"
                    placeholder="🤖"
                    maxLength={16}
                    value={emoji}
                    onChange={(event) => setEmoji(event.target.value)}
                  />
                  <div className="flex flex-wrap gap-1">
                    {QUICK_EMOJIS.map((candidate) => (
                      <Button
                        key={candidate}
                        type="button"
                        size="xs"
                        variant={emoji === candidate ? "secondary" : "ghost"}
                        onClick={() => setEmoji(candidate)}
                      >
                        {candidate}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="ghost" disabled={submitting} />}>
              <T>Cancel</T>
            </DialogClose>
            <Button
              type="submit"
              data-slot="dialog-action"
              disabled={
                !canCreate || submitting || name.trim().length === 0 || targetEnvId === null
              }
            >
              {submitting ? <Spinner /> : null}
              <T>Create bot</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
