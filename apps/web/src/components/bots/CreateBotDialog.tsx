import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type BotDetail,
  type BotTemplateId,
  type EnvironmentId,
  type ModelSelection,
  type ProjectIconColor,
  type ProjectIconOverride,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, useMessages } from "gt-react";
import { useState, type FormEvent } from "react";

import { KubaiIconPicker } from "~/components/KubaiIconPicker";
import { KubaiProjectIcon } from "~/components/KubaiProjectIcon";
import { ProviderModelPicker } from "~/components/chat/ProviderModelPicker";
import { TraitsPicker } from "~/components/chat/TraitsPicker";
import { resolveDefaultModelSettingsPresentation } from "~/components/settings/ProjectDefaultsSettings.logic";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "~/components/settings/settingsLayout";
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
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { m } from "~/i18n/messages";
import { DEFAULT_KUBAI_BOT_ICON } from "~/lib/kubaiIconCatalog";
import { cn } from "~/lib/utils";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { projectIconColorClassName } from "~/projectIconColors";
import { providerInstanceEntriesFor } from "~/providerInstances";
import {
  useEnvironmentProviders,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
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

const TEMPLATE_DEFAULT_ICONS: Record<
  BotTemplateId,
  { readonly name: string; readonly color: ProjectIconColor }
> = {
  general: { name: DEFAULT_KUBAI_BOT_ICON, color: "blue" },
  architect: { name: "compass", color: "indigo" },
  reviewer: { name: "shield-check", color: "emerald" },
  researcher: { name: "microscope", color: "violet" },
  ops: { name: "server", color: "amber" },
};

function BotDefaultModelField(props: {
  readonly environmentId: EnvironmentId;
  readonly value: ModelSelection | null;
  readonly disabled: boolean;
  readonly onChange: (value: ModelSelection | null) => void;
  readonly onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const settings = useEnvironmentSettings(props.environmentId);
  const providersByEnvironment = useEnvironmentProviders();
  const providers = providersByEnvironment.get(props.environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const presentation = resolveDefaultModelSettingsPresentation(
    {
      entries,
      providers,
      settings:
        props.value === null ? settings : { ...settings, defaultModelSelection: props.value },
      projectId: null,
    },
    resolve,
  );
  const selection = presentation.selection;
  const modelOptions = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection?.instanceId,
    selection?.model,
  );
  const activeEntry = entries.find((entry) => entry.instanceId === selection?.instanceId);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label>
          <T>Default model</T>
        </Label>
        {props.value !== null ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={props.disabled}
            onClick={() => props.onChange(null)}
          >
            <T>Use default</T>
          </Button>
        ) : null}
      </div>
      {selection ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <ProviderModelPicker
            environmentId={props.environmentId}
            disabled={props.disabled}
            activeInstanceId={selection.instanceId}
            model={selection.model}
            lockedProvider={null}
            instanceEntries={entries}
            modelOptionsByInstance={modelOptions}
            isComposerOwned={false}
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            triggerAriaLabel={gt`Default model`}
            onOpenProviderSetup={props.onOpenProviderSetup}
            onInstanceModelChange={(instanceId, model) =>
              props.onChange(pickModelSelection(props.value ?? selection, instanceId, model))
            }
          />
          {!presentation.providerNote && activeEntry ? (
            <TraitsPicker
              provider={activeEntry.driverKind}
              models={activeEntry.models}
              model={selection.model}
              modelOptions={selection.options ?? []}
              allowPromptInjectedEffort={false}
              disabled={props.disabled}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              onModelOptionsChange={(options) =>
                props.onChange(createModelSelection(selection.instanceId, selection.model, options))
              }
            />
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          <T>No providers available</T>
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {presentation.providerNote ? (
          presentation.providerNote
        ) : props.value === null ? (
          <T>Uses the environment default model unless overridden.</T>
        ) : (
          <T>Saved as the default model for this bot.</T>
        )}
      </p>
    </div>
  );
}

export function CreateBotDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly defaultEnvironmentId?: EnvironmentId | null;
  readonly onCreated?: (bot: BotDetail, environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const navigate = useNavigate();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const capableEnvIds = useBotCapableEnvironmentIds();
  const { environments } = useEnvironments();
  const { createBot, openThread } = useBotCommands();

  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [template, setTemplate] = useState<BotTemplateId>("general");
  const [iconName, setIconName] = useState<string>(TEMPLATE_DEFAULT_ICONS.general.name);
  const [iconColor, setIconColor] = useState<ProjectIconColor>(
    TEMPLATE_DEFAULT_ICONS.general.color,
  );
  const [iconTouched, setIconTouched] = useState(false);
  const [selectedEnvId, setSelectedEnvId] = useState<EnvironmentId | null>(null);
  const [modelSelection, setModelSelection] = useState<ModelSelection | null>(null);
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
    setIconName(TEMPLATE_DEFAULT_ICONS.general.name);
    setIconColor(TEMPLATE_DEFAULT_ICONS.general.color);
    setIconTouched(false);
    setModelSelection(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!canCreate || trimmedName.length === 0 || targetEnvId === null || submitting) return;

    setSubmitting(true);
    const trimmedPurpose = purpose.trim();
    const icon: ProjectIconOverride = { kind: "kubai", name: iconName, color: iconColor };

    const result = await createBot({
      environmentId: targetEnvId,
      input: {
        name: trimmedName,
        template,
        icon,
        ...(trimmedPurpose.length > 0 ? { purpose: trimmedPurpose } : {}),
        ...(modelSelection !== null ? { modelSelection } : {}),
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
                        setModelSelection(null);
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

              {targetEnvId !== null ? (
                <BotDefaultModelField
                  key={targetEnvId}
                  environmentId={targetEnvId}
                  value={modelSelection}
                  disabled={submitting}
                  onChange={setModelSelection}
                  onOpenProviderSetup={(instanceId) => {
                    if (submitting) return;
                    props.onOpenChange(false);
                    void navigate({
                      to: "/settings/providers",
                      search: { environmentId: targetEnvId, instanceId },
                    });
                  }}
                />
              ) : null}

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="create-bot-template">
                  <T>Template</T>
                </Label>
                <Select
                  value={template}
                  onValueChange={(value) => {
                    if (value === null) return;
                    const nextTemplate = value as BotTemplateId;
                    setTemplate(nextTemplate);
                    if (!iconTouched) {
                      setIconName(TEMPLATE_DEFAULT_ICONS[nextTemplate].name);
                      setIconColor(TEMPLATE_DEFAULT_ICONS[nextTemplate].color);
                    }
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

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <Label>
                    <T>Icon</T>
                  </Label>
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="inline-flex size-6 items-center justify-center rounded-md border bg-muted/40">
                      <KubaiProjectIcon
                        name={iconName}
                        className={cn("size-4", projectIconColorClassName(iconColor))}
                        trigger="hover"
                      />
                    </span>
                    <span className="font-mono">{iconName}</span>
                  </div>
                </div>
                {props.open ? (
                  <KubaiIconPicker
                    iconName={iconName}
                    color={iconColor}
                    disabled={submitting}
                    onIconNameChange={(nextName) => {
                      setIconTouched(true);
                      setIconName(nextName);
                    }}
                    onColorChange={(nextColor) => {
                      setIconTouched(true);
                      setIconColor(nextColor);
                    }}
                  />
                ) : null}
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
