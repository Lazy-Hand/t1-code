import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { BotSummary, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react";
import { useEffect, useState } from "react";

import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { m } from "~/i18n/messages";
import { useProjects, useServerConfigs } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { projectEnvironment } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";

export function formatFailureMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }
  return m(msg("An unexpected error occurred."));
}

export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function formatByteCount(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function useBotProjects(): ReadonlyArray<EnvironmentProject> {
  const projects = useProjects();
  return projects
    .filter((project) => project.isBot === true)
    .toSorted((a, b) => a.title.localeCompare(b.title));
}

export function useBotCapableEnvironmentIds(): ReadonlyArray<EnvironmentId> {
  const connectedIds = useConnectedEnvironmentIds();
  const configs = useServerConfigs();
  return connectedIds.filter((id) => configs.get(id)?.botsWorkspaceRoot !== undefined);
}

export interface ScopedBotSummary {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly bot: BotSummary;
}

/** Every connected environment's bots, with the workspace stats only the server knows. */
export function useBotSummaries() {
  const capableEnvironmentIds = useBotCapableEnvironmentIds();
  const botProjects = useBotProjects();
  const { environments } = useEnvironments();
  const listBots = useAtomCommand(serverEnvironment.listBots, { reportFailure: false });

  const [entries, setEntries] = useState<ReadonlyArray<ScopedBotSummary>>([]);
  const [loading, setLoading] = useState(false);

  const capableEnvKey = capableEnvironmentIds.join(",");
  const botProjectsKey = botProjects
    .map(
      (project) =>
        `${project.environmentId}:${project.id}:${project.title}:${
          project.projectIcon == null ? "" : JSON.stringify(project.projectIcon)
        }`,
    )
    .join(",");
  const fetchKey = `${capableEnvKey}|${botProjectsKey}`;

  const fetchSummaries = useStableCallback(async (_key: string, isCancelled?: () => boolean) => {
    if (capableEnvironmentIds.length === 0) {
      setEntries([]);
      return;
    }
    setLoading(true);
    const next: ScopedBotSummary[] = [];
    for (const environmentId of capableEnvironmentIds) {
      const label =
        environments.find((environment) => environment.environmentId === environmentId)?.label ??
        environmentId;
      const result = await listBots({ environmentId, input: {} });
      if (isCancelled?.()) return;
      if (AsyncResult.isSuccess(result)) {
        for (const bot of result.value.bots) {
          next.push({ environmentId, environmentLabel: label, bot });
        }
      }
    }
    if (isCancelled?.()) return;
    setEntries(next.toSorted((left, right) => left.bot.title.localeCompare(right.bot.title)));
    setLoading(false);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches bot workspace summaries from connected servers when the page opens or the bot project list changes
  useEffect(() => {
    let cancelled = false;
    void fetchSummaries(fetchKey, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [fetchKey, fetchSummaries]);

  return { capableEnvironmentIds, entries, loading };
}

export function useBotCommands() {
  const navigate = useNavigate();

  const listBots = useAtomCommand(serverEnvironment.listBots, { reportFailure: false });
  const getBot = useAtomCommand(serverEnvironment.getBot, { reportFailure: false });
  const createBot = useAtomCommand(serverEnvironment.createBot, { reportFailure: false });
  const updateBotFiles = useAtomCommand(serverEnvironment.updateBotFiles, { reportFailure: false });
  const ensureBotHomeChat = useAtomCommand(serverEnvironment.ensureBotHomeChat, {
    reportFailure: false,
  });
  const consolidateBotMemory = useAtomCommand(serverEnvironment.consolidateBotMemory, {
    reportFailure: false,
  });
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot, { reportFailure: false });
  const updateBot = useOrchestrationCommand(projectEnvironment.update, { reportFailure: false });

  const openThread = (environmentId: EnvironmentId, threadId: ThreadId) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
  };

  const openBotHomeChat = async (
    target: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
    options?: { readonly onNavigate?: () => void },
  ) => {
    const result = await ensureBotHomeChat({
      environmentId: target.environmentId,
      input: { projectId: target.projectId },
    });
    if (AsyncResult.isSuccess(result)) {
      options?.onNavigate?.();
      openThread(target.environmentId, result.value.threadId);
      return true;
    }
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: m(msg("Could not open bot home chat")),
        description: formatFailureMessage(squashAtomCommandFailure(result)),
      });
    }
    return false;
  };

  return {
    listBots,
    getBot,
    createBot,
    updateBotFiles,
    ensureBotHomeChat,
    consolidateBotMemory,
    deleteBot,
    updateBot,
    openThread,
    openBotHomeChat,
  };
}
