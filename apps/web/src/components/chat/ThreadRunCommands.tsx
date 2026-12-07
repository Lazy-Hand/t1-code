import {
  AuthOrchestrationOperateScope,
  AuthTerminalOperateScope,
  type ProjectScript,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { projectScriptTerminalInput, resolveProjectScripts } from "@t3tools/shared/projectScripts";
import { projectScriptMenuLabel } from "@t3tools/shared/projectScriptsCopy";
import { BotIcon, PlusIcon, PlayIcon, SettingsIcon } from "lucide-react";
import { useState } from "react";

import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { shortcutLabelForCommand } from "../../keybindings";
import { newMessageId } from "../../lib/utils";
import { focusTerminal } from "../../lib/terminalFocus";
import { findReusableProjectScriptTerminal } from "../../lib/projectScriptTerminal";
import { commandForProjectScript } from "../../projectScripts";
import { useComposerDraftStore, type DraftSessionState } from "../../composerDraftStore";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import {
  useKnownTerminalSessions,
  useThreadRunningTerminalIds,
} from "../../state/terminalSessions";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../../terminalUiStateStore";
import { resolveActiveThreadRouteRef } from "../../threadRoutes";
import {
  EMPTY_PROJECT_SCRIPT_INPUT,
  editorRequestForScript,
  ProjectScriptEditorDialog,
  ScriptIcon,
  type ProjectScriptEditorRequest,
} from "../projectScriptEditor";
import { useProjectScriptEditing } from "./useProjectScriptEditing";
import { closingTerminalIds } from "../terminal/closingTerminals";
import { useThreadTerminalActions } from "../terminal/useThreadTerminalActions";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuShortcut,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Toggle } from "../ui/toggle";

const EMPTY_SCRIPTS: ReadonlyArray<ProjectScript> = [];
const SCRIPT_TERMINAL_COLS = 120;
const SCRIPT_TERMINAL_ROWS = 30;

/**
 * The header's run-command entry, next to the thread details toggle. Lists the current thread's
 * project actions, opens a terminal or the agent for terminal or agent actions, and edits the same
 * project actions as Settings.
 */
export function ThreadRunCommandsControl() {
  const { shownTarget } = useShownThreadRouteTarget();
  const routeDraft = useComposerDraftStore((store) =>
    shownTarget?.kind === "draft" ? store.getDraftSession(shownTarget.draftId) : null,
  );
  const routeDraftRedirect = useComposerDraftStore((store) =>
    shownTarget?.kind === "draft" ? store.getPromotedDraftRedirect(shownTarget.draftId) : null,
  );
  const draftThreadRef = routeDraft
    ? scopeThreadRef(routeDraft.environmentId, routeDraft.threadId)
    : null;
  const threadRef =
    resolveActiveThreadRouteRef(shownTarget, routeDraft, routeDraftRedirect) ?? draftThreadRef;
  if (threadRef === null) {
    return null;
  }
  return <ThreadRunCommandsMenu threadRef={threadRef} draft={routeDraft} />;
}

function ThreadRunCommandsMenu({
  threadRef,
  draft,
}: {
  threadRef: ScopedThreadRef;
  draft: DraftSessionState | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const environmentId = threadRef.environmentId;
  const serverThread = useQuietThreadShell(threadRef);
  const projectRef = serverThread
    ? scopeProjectRef(serverThread.environmentId, serverThread.projectId)
    : draft
      ? scopeProjectRef(draft.environmentId, draft.projectId)
      : null;
  const project = useProject(projectRef);
  const settings = useEnvironmentSettings(environmentId);
  const scripts = project ? resolveProjectScripts(settings, project) : EMPTY_SCRIPTS;
  const keybindings =
    useAtomValue(serverEnvironment.configValueAtom(environmentId))?.keybindings ??
    DEFAULT_RESOLVED_KEYBINDINGS;
  const canOperateTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const canOperateThread = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editorRequest, setEditorRequest] = useState<ProjectScriptEditorRequest | null>(null);

  const terminalActions = useThreadTerminalActions(threadRef);
  const terminalUiState = useTerminalUiStateStore((state) =>
    selectThreadTerminalUiState(state.terminalUiStateByThreadKey, threadRef),
  );
  const storeNewTerminal = useTerminalUiStateStore((state) => state.newTerminal);
  const storeEnsureTerminal = useTerminalUiStateStore((state) => state.ensureTerminal);
  const storeSetTerminalOpen = useTerminalUiStateStore((state) => state.setTerminalOpen);
  const knownSessions = useKnownTerminalSessions({
    environmentId,
    threadId: threadRef.threadId,
  });
  const runningTerminalIds = useThreadRunningTerminalIds({
    environmentId,
    threadId: threadRef.threadId,
  });
  const rightPanelState = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, threadRef),
  );
  const panelTerminalIds = new Set(
    rightPanelState.surfaces.flatMap((surface) =>
      surface.kind === "terminal" ? surface.terminalIds : [],
    ),
  );
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const { saveProjectScript, updateProjectScript, deleteProjectScript } = useProjectScriptEditing({
    environmentId,
    project,
    settings,
  });

  const showRunError = (title: string, error: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: thrownErrorMessage(error, m) ?? m(msg("An unexpected error occurred.")),
      }),
    );
  };

  const runTerminalAction = async (script: ProjectScript) => {
    if (!canOperateTerminal) {
      showRunError(
        m(msg`Could not run "${{ name: script.name }}".`),
        new Error(m(msg("This connection cannot run terminal commands."))),
      );
      return;
    }
    const reusableTerminalId =
      knownSessions === null
        ? null
        : findReusableProjectScriptTerminal({
            drawerTerminalIds: [
              ...new Set([
                ...terminalUiState.terminalIds,
                ...knownSessions.map((session) => session.target.terminalId),
              ]),
            ],
            activeTerminalId: terminalUiState.activeTerminalId,
            panelTerminalIds,
            runningTerminalIds,
            closingTerminalIds: closingTerminalIds(threadRef),
          });
    const launched = terminalActions.launchTerminal({
      place: (terminalId) => {
        if (reusableTerminalId === null) {
          storeNewTerminal(threadRef, terminalId);
          storeSetTerminalOpen(threadRef, true);
        } else {
          storeEnsureTerminal(threadRef, terminalId, { open: true });
        }
      },
      ...(reusableTerminalId === null
        ? { size: { cols: SCRIPT_TERMINAL_COLS, rows: SCRIPT_TERMINAL_ROWS } }
        : { terminalId: reusableTerminalId }),
      stopOnSettle: script.stopOnSettle ?? false,
    });
    if (!launched) return;
    focusTerminal(threadRef, launched.terminalId);
    const openResult = await launched.result;
    if (openResult._tag === "Failure") {
      if (!isAtomCommandInterrupted(openResult)) {
        showRunError(
          m(msg`Could not run "${{ name: script.name }}".`),
          squashAtomCommandFailure(openResult),
        );
      }
      return;
    }
    const writeResult = await terminalActions.writeToTerminal(
      launched.terminalId,
      projectScriptTerminalInput(script.command),
    );
    if (writeResult && writeResult._tag === "Failure" && !isAtomCommandInterrupted(writeResult)) {
      showRunError(
        m(msg`Could not run "${{ name: script.name }}".`),
        squashAtomCommandFailure(writeResult),
      );
    }
  };

  const runAgentAction = async (script: ProjectScript) => {
    if (!serverThread || !canOperateThread) {
      showRunError(
        m(msg`Could not send "${{ name: script.name }}".`),
        new Error(m(msg("Start the thread before sending commands to its agent."))),
      );
      return;
    }
    const createdAt = new Date().toISOString();
    const result = await startTurn({
      environmentId,
      input: {
        threadId: serverThread.id,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: script.command,
          attachments: [],
        },
        modelSelection: serverThread.modelSelection,
        runtimeMode: serverThread.runtimeMode,
        interactionMode: serverThread.interactionMode,
        createdAt,
      },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      showRunError(
        m(msg`Could not send "${{ name: script.name }}".`),
        squashAtomCommandFailure(result),
      );
    }
  };

  const runScript = (script: ProjectScript) => {
    setMenuOpen(false);
    void (script.target === "agent" ? runAgentAction(script) : runTerminalAction(script));
  };

  const openAddDialog = () => {
    setMenuOpen(false);
    setEditorRequest({ scriptId: null, initial: EMPTY_PROJECT_SCRIPT_INPUT });
  };

  const openEditDialog = (script: ProjectScript) => {
    setMenuOpen(false);
    setEditorRequest(editorRequestForScript(script, keybindings));
  };

  const triggerLabel = gt`Run commands`;

  return (
    <>
      <Menu open={menuOpen} onOpenChange={setMenuOpen}>
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              render={
                <Toggle
                  aria-label={triggerLabel}
                  className="shrink-0 [-webkit-app-region:no-drag]"
                  disabled={project === null}
                  size="sm"
                  variant="ghost"
                />
              }
            />
          }
          label={triggerLabel}
          side="bottom"
        >
          <PlayIcon className="size-4" />
        </SharedTooltipTrigger>
        <MenuPopup align="end" side="bottom" className="w-[min(20rem,calc(100vw-2rem))]">
          <MenuGroup>
            <MenuGroupLabel>
              <T>Run commands</T>
            </MenuGroupLabel>
            {scripts.length === 0 ? (
              <p className="px-2 pb-1.5 text-xs text-muted-foreground">
                <T>No actions yet.</T>
              </p>
            ) : (
              scripts.map((script) => {
                const shortcutLabel = shortcutLabelForCommand(
                  keybindings,
                  commandForProjectScript(script.id),
                );
                const disabled =
                  script.target === "agent"
                    ? !serverThread || !canOperateThread
                    : !canOperateTerminal;
                return (
                  <MenuItem
                    className="group"
                    density="touch"
                    disabled={disabled}
                    key={script.id}
                    onClick={() => runScript(script)}
                  >
                    <ScriptIcon icon={script.icon} className="size-4" />
                    <MenuItemLabel>{projectScriptMenuLabel(script, messages)}</MenuItemLabel>
                    <span className="relative ms-auto flex h-6 min-w-6 items-center justify-end">
                      {script.target === "agent" ? (
                        <BotIcon
                          aria-label={gt`Agent`}
                          className="size-3.5 text-muted-foreground"
                        />
                      ) : shortcutLabel ? (
                        <span className="transition-opacity group-hover:opacity-0 group-focus-visible:opacity-0">
                          <MenuShortcut className="ms-0">{shortcutLabel}</MenuShortcut>
                        </span>
                      ) : null}
                      <span className="pointer-events-none absolute right-0 top-1/2 flex -translate-y-1/2 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-visible:pointer-events-auto group-focus-visible:opacity-100">
                        <Button
                          aria-label={gt`Edit ${{ name: script.name }}`}
                          className="size-6"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            openEditDialog(script);
                          }}
                          onPointerDown={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                          }}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <SettingsIcon className="size-3.5" />
                        </Button>
                      </span>
                    </span>
                  </MenuItem>
                );
              })
            )}
          </MenuGroup>
          <MenuSeparator />
          <MenuItem density="touch" disabled={!canOperateThread} onClick={openAddDialog}>
            <PlusIcon className="size-4" />
            <MenuItemLabel>
              <T>Add action</T>
            </MenuItemLabel>
          </MenuItem>
        </MenuPopup>
      </Menu>
      <ProjectScriptEditorDialog
        environmentId={environmentId}
        request={editorRequest}
        scripts={scripts}
        onSubmit={(scriptId, input, onActionCreated, retryingCreation) =>
          scriptId === null
            ? saveProjectScript(input, onActionCreated)
            : updateProjectScript(scriptId, input, retryingCreation)
        }
        onDelete={(scriptId) => {
          void deleteProjectScript(scriptId);
        }}
        onClose={() => setEditorRequest(null)}
      />
    </>
  );
}
