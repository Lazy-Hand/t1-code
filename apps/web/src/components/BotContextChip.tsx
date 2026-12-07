import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { BotContextRecord } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { BotIcon } from "lucide-react";

import { useProject } from "~/state/entities";
import { ContextChip, ContextChipLabel } from "./ContextChip";
import { ProjectFavicon } from "./ProjectFavicon";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

/**
 * Inline chip for a mentioned bot, in the composer and in sent messages. Uses the bot's
 * live project name and icon when present in this client.
 */
export function BotContextChip(props: {
  record: Pick<BotContextRecord, "environmentId" | "projectId" | "title" | "label">;
  copyMarkdown?: string;
}) {
  const gt = useGT();
  const project = useProject(scopeProjectRef(props.record.environmentId, props.record.projectId));
  const label = project?.title.trim() || props.record.title || props.record.label;
  return (
    <SharedTooltipTrigger
      render={
        <ContextChip
          kind="bot"
          tabIndex={0}
          aria-label={gt`Bot, ${{ label }}`}
          data-markdown-copy={props.copyMarkdown}
        >
          {project ? (
            <ProjectFavicon project={project} className="size-[1em] self-center" />
          ) : (
            <BotIcon />
          )}
          <ContextChipLabel>{label}</ContextChipLabel>
        </ContextChip>
      }
      label={project ? gt`Bot persona & memory` : gt`Bot not in this app`}
    />
  );
}
