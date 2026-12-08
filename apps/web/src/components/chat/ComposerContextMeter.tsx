import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type {
  OrchestrationV2ProviderTurnTokenUsage,
  OrchestrationV2ThreadContextUsage,
  OrchestrationV2ThreadContextUsageCategory,
} from "@t3tools/contracts";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { LayersIcon } from "lucide-react";
import { memo, type ReactNode } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { cn } from "~/lib/utils";
import { useOutputTokensPerSecond } from "~/hooks/useOutputTokensPerSecond";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { ComposerControl, type ComposerControlSize } from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";

const RING_SIZE = 16;
const RING_STROKE = 2.5;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function contextTone(usedPercentage: number | null): "normal" | "warning" | "error" {
  if (usedPercentage === null) return "normal";
  if (usedPercentage >= 90) return "error";
  if (usedPercentage >= 80) return "warning";
  return "normal";
}

const RING_TONE_CLASS = {
  normal: "stroke-foreground/75",
  warning: "stroke-warning",
  error: "stroke-error",
} as const;

const BAR_TONE_CLASS = {
  normal: "bg-foreground/75",
  warning: "bg-warning",
  error: "bg-error",
} as const;

// Existing tokens only: neutral for instructions and messages, info for tools, success for
// files and agents, warning for the compaction reserves.
const CATEGORY_SWATCH_CLASS: Record<string, string> = {
  system_prompt: "bg-foreground/75",
  system_tools: "bg-info",
  mcp_tools: "bg-info/70",
  mcp_instructions: "bg-info/45",
  memory_files: "bg-success",
  custom_agents: "bg-success/70",
  skills: "bg-success/45",
  conversation: "bg-foreground/45",
  tool_results: "bg-foreground/30",
  autocompact_buffer: "bg-warning/65",
  compact_buffer: "bg-warning/45",
  deferred_tools: "bg-foreground/20",
};
const DEFAULT_CATEGORY_SWATCH_CLASS = "bg-foreground/30";

const PINNED_CATEGORY_IDS = new Set(["system_prompt", "system_tools"]);

/** The conversation's latest usage report: what the speed readout samples. */
export type LiveTokenUsage = Pick<
  OrchestrationV2ProviderTurnTokenUsage,
  "outputTokens" | "updatedAt"
>;

function categorySwatchClass(id: string): string {
  return CATEGORY_SWATCH_CLASS[id] ?? DEFAULT_CATEGORY_SWATCH_CLASS;
}

function ContextRing({
  usedPercentage,
  tone,
}: {
  usedPercentage: number | null;
  tone: "normal" | "warning" | "error";
}) {
  const filled = usedPercentage === null ? 0 : Math.max(0, Math.min(100, usedPercentage));
  const dash = (filled / 100) * RING_CIRCUMFERENCE;
  return (
    <svg
      aria-hidden="true"
      className="size-4 overflow-visible"
      viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
    >
      <circle
        cx={RING_SIZE / 2}
        cy={RING_SIZE / 2}
        fill="none"
        r={RING_RADIUS}
        strokeWidth={RING_STROKE}
        className="stroke-muted-foreground/25"
      />
      {dash > 0 ? (
        <circle
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          fill="none"
          r={RING_RADIUS}
          strokeWidth={RING_STROKE}
          strokeDasharray={`${dash} ${RING_CIRCUMFERENCE}`}
          strokeLinecap="round"
          transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
          className={RING_TONE_CLASS[tone]}
        />
      ) : null}
    </svg>
  );
}

function MeterRow({
  label,
  detail,
  value,
  swatchClass,
  pinned = false,
}: {
  label: string;
  detail: string | null;
  value: string;
  swatchClass: string;
  pinned?: boolean;
}) {
  return (
    <li className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-2">
        <span
          aria-hidden="true"
          className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", swatchClass)}
        />
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-xs font-medium text-foreground/85">{label}</span>
            {pinned ? (
              <span className="shrink-0 rounded bg-muted px-1 py-px text-3xs text-muted-foreground">
                <T>Pinned</T>
              </span>
            ) : null}
          </div>
          {detail !== null ? (
            <div className="truncate text-2xs text-muted-foreground">{detail}</div>
          ) : null}
        </div>
      </div>
      <span className="shrink-0 text-xs text-foreground/80 tabular-nums">{value}</span>
    </li>
  );
}

/** A provider's own category row: name, what it holds, and its share of the window. */
function CategoryRow({
  category,
  value,
}: {
  category: OrchestrationV2ThreadContextUsageCategory;
  value: string;
}) {
  const gt = useGT();
  return (
    <MeterRow
      label={categoryLabel(category, gt)}
      detail={categoryDetail(category, gt)}
      value={value}
      swatchClass={categorySwatchClass(category.id)}
      pinned={PINNED_CATEGORY_IDS.has(category.id)}
    />
  );
}

type Translate = ReturnType<typeof useGT>;

function categoryLabel(category: OrchestrationV2ThreadContextUsageCategory, gt: Translate): string {
  switch (category.id) {
    case "system_prompt":
      return gt`System prompt`;
    case "system_tools":
      return gt`Tool definitions`;
    case "mcp_tools":
      return gt`MCP tools`;
    case "mcp_instructions":
      return gt`MCP instructions`;
    case "custom_agents":
      return gt`Custom agents`;
    case "memory_files":
      return gt`Memory files`;
    case "skills":
      return gt`Skills`;
    case "conversation":
      return gt`Conversation`;
    case "tool_results":
      return gt`Tool results`;
    case "autocompact_buffer":
      return gt`Auto-compact buffer`;
    case "compact_buffer":
      return gt`Compaction reserve`;
    case "deferred_tools":
      return gt`Deferred tools`;
    default:
      return category.name ?? category.id;
  }
}

function categoryDetail(
  category: OrchestrationV2ThreadContextUsageCategory,
  gt: Translate,
): string | null {
  const count = category.count ?? null;
  switch (category.id) {
    case "system_prompt":
      return gt`Instructions`;
    case "system_tools":
      return count === null ? null : gt`${{ count }} tools`;
    case "mcp_tools":
      return count === null ? null : gt`${{ count }} MCP tools`;
    case "memory_files":
      return count === null ? null : gt`${{ count }} files`;
    case "custom_agents":
      return count === null ? null : gt`${{ count }} agents`;
    case "skills":
      return count === null ? null : gt`${{ count }} skills`;
    case "conversation":
      return gt`Messages and summary`;
    case "tool_results":
      return gt`Tool output`;
    default:
      return null;
  }
}

/**
 * Context usage next to the model picker: a ring that fills as the window is used. The popover
 * shows the provider's own breakdown when it reports one, and the reported counters otherwise.
 */
export const ComposerContextMeter = memo(function ComposerContextMeter({
  usage,
  modelLabel,
  breakdown,
  liveUsage,
  open,
  onOpenChange,
  size = "sm",
}: {
  usage: ContextWindowSnapshot;
  modelLabel: string;
  breakdown: OrchestrationV2ThreadContextUsage | null;
  /** The conversation's latest usage report, which the speed readout samples. */
  liveUsage: LiveTokenUsage | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  size?: ComposerControlSize;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const formattingLocale = useFormattingLocale();
  const composerMenuProps = useComposerMenuProps();
  const tokensPerSecond = useOutputTokensPerSecond(liveUsage);

  const usedPercentage = usage.usedPercentage;
  const tone = contextTone(usedPercentage);
  const usedTokens = formatContextWindowTokens(usage.usedTokens, formattingLocale);
  const maxTokens = usage.maxTokens ?? null;
  const maxTokensLabel =
    maxTokens !== null ? formatContextWindowTokens(maxTokens, formattingLocale) : null;
  const remainingTokens =
    usage.remainingTokens !== null
      ? formatContextWindowTokens(usage.remainingTokens, formattingLocale)
      : null;
  const inputTokens = usage.inputTokens ?? null;
  const cachedInputTokens = usage.cachedInputTokens ?? null;
  const outputTokens = usage.outputTokens ?? null;
  const reasoningOutputTokens = usage.reasoningOutputTokens ?? null;
  const toolUses = usage.toolUses ?? null;
  const threshold = usage.autoCompactThreshold ?? null;

  const breakdownUsedTokens =
    breakdown !== null ? formatContextWindowTokens(breakdown.usedTokens, formattingLocale) : null;
  const breakdownMaxTokens =
    breakdown !== null ? formatContextWindowTokens(breakdown.maxTokens, formattingLocale) : null;
  const breakdownRemainingTokens =
    breakdown !== null
      ? formatContextWindowTokens(
          Math.max(0, breakdown.maxTokens - breakdown.usedTokens),
          formattingLocale,
        )
      : null;
  const breakdownPercentage =
    breakdown !== null ? Math.max(0, Math.min(100, Math.round(breakdown.percentage))) : null;
  const categoryRows =
    breakdown === null
      ? []
      : breakdown.categories.filter(
          (category) => category.kind === "used" || category.kind === "buffer",
        );

  const headerPercentage =
    breakdownPercentage ?? (usedPercentage !== null ? Math.round(usedPercentage) : null);

  const fallbackRows: ReactNode[] = [];
  if (inputTokens !== null) {
    fallbackRows.push(
      <MeterRow
        key="input"
        label={gt`Input`}
        detail={
          cachedInputTokens !== null && cachedInputTokens > 0
            ? gt`${{ cached: formatContextWindowTokens(cachedInputTokens, formattingLocale) }} cached`
            : null
        }
        value={formatContextWindowTokens(inputTokens, formattingLocale)}
        swatchClass={CATEGORY_SWATCH_CLASS.system_prompt!}
      />,
    );
  }
  if (outputTokens !== null) {
    fallbackRows.push(
      <MeterRow
        key="output"
        label={gt`Output`}
        detail={
          reasoningOutputTokens !== null && reasoningOutputTokens > 0
            ? gt`${{ reasoning: formatContextWindowTokens(reasoningOutputTokens, formattingLocale) }} reasoning`
            : null
        }
        value={formatContextWindowTokens(outputTokens, formattingLocale)}
        swatchClass={CATEGORY_SWATCH_CLASS.conversation!}
      />,
    );
  }
  if (fallbackRows.length === 0) {
    fallbackRows.push(
      <MeterRow
        key="used"
        label={gt`Used`}
        detail={null}
        value={usedTokens}
        swatchClass={CATEGORY_SWATCH_CLASS.system_prompt!}
      />,
    );
  }
  if (toolUses !== null && toolUses > 0) {
    fallbackRows.push(
      <MeterRow
        key="tools"
        label={gt`Tool calls`}
        detail={null}
        value={`${toolUses}`}
        swatchClass={CATEGORY_SWATCH_CLASS.tool_results!}
      />,
    );
  }

  const compactionNote =
    breakdown !== null
      ? breakdown.autoCompactEnabled
        ? breakdown.autoCompactThreshold !== null && breakdown.maxTokens > 0
          ? gt`Auto-compacts at ${{ percent: Math.round((breakdown.autoCompactThreshold / breakdown.maxTokens) * 100) }}%`
          : gt`Compacts automatically when needed`
        : gt`Does not compact automatically`
      : threshold !== null
        ? formatContextWindowCompactionMessage(threshold, m, locale)
        : usage.compactsAutomatically === false
          ? gt`Does not compact automatically`
          : null;

  const triggerLabel =
    usedPercentage !== null
      ? gt`Context: ${{ used: Math.round(usedPercentage) }}% used`
      : gt`Context: ${{ used: usedTokens }} tokens used`;

  return (
    <>
      {/* The compact footer has no room for a second readout beside the ring. */}
      {tokensPerSecond !== null && size !== "xs" ? (
        <span className="shrink-0 font-medium text-muted-foreground text-xs tabular-nums">
          {gt`${{ rate: tokensPerSecond }} tok/s`}
        </span>
      ) : null}
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger
          aria-label={triggerLabel}
          data-context-meter-trigger="true"
          render={<ComposerControl size={size} className="px-1.5" data-context-meter-tone={tone} />}
        >
          <ContextRing usedPercentage={usedPercentage} tone={tone} />
        </PopoverTrigger>
        <PopoverPopup {...composerMenuProps} side="top" align="end" sideOffset={6} width="lg">
          <div className="flex flex-col gap-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-2">
                <LayersIcon
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                />
                <div className="min-w-0">
                  <PopoverTitle>{gt`Context window`}</PopoverTitle>
                  <div className="line-clamp-2 text-muted-foreground text-xs leading-snug">
                    {modelLabel}
                  </div>
                </div>
              </div>
              <span className="shrink-0 font-semibold text-xl tabular-nums">
                {headerPercentage !== null ? `${headerPercentage}%` : usedTokens}
              </span>
            </div>

            <div className="rounded-lg border border-border/60 bg-muted/25 p-3">
              <div className="flex items-baseline justify-between gap-3 text-xs">
                <span className="font-medium text-foreground/80">
                  {breakdown !== null && breakdownMaxTokens !== null
                    ? gt`${{ used: breakdownUsedTokens }} of ${{ max: breakdownMaxTokens }} tokens`
                    : maxTokensLabel !== null
                      ? gt`${{ used: usedTokens }} of ${{ max: maxTokensLabel }} tokens`
                      : gt`${{ used: usedTokens }} tokens`}
                </span>
                {breakdown !== null ? (
                  breakdownRemainingTokens !== null ? (
                    <span className="text-muted-foreground">
                      {gt`${{ left: breakdownRemainingTokens }} left`}
                    </span>
                  ) : null
                ) : remainingTokens !== null ? (
                  <span className="text-muted-foreground">
                    {gt`${{ left: remainingTokens }} left`}
                  </span>
                ) : null}
              </div>

              {breakdown !== null ? (
                <div className="mt-2 flex h-1.5 gap-px overflow-hidden rounded-full bg-muted-foreground/20">
                  {categoryRows.map((category) => (
                    <span
                      key={category.id}
                      className={cn("h-full", categorySwatchClass(category.id))}
                      style={{
                        width: `${Math.min(100, (category.tokens / Math.max(1, breakdown.maxTokens)) * 100)}%`,
                      }}
                    />
                  ))}
                </div>
              ) : maxTokens !== null ? (
                <div className="relative mt-2 h-1.5 rounded-full bg-muted-foreground/20">
                  {usedPercentage !== null && usedPercentage > 0 ? (
                    <div
                      className={cn("absolute inset-y-0 left-0 rounded-full", BAR_TONE_CLASS[tone])}
                      style={{ width: `max(${Math.min(100, usedPercentage)}%, 3px)` }}
                    />
                  ) : null}
                </div>
              ) : null}

              {breakdown !== null ? (
                <ul className="mt-3 grid gap-2">
                  {categoryRows.map((category) => (
                    <CategoryRow
                      key={category.id}
                      category={category}
                      value={formatContextWindowTokens(category.tokens, formattingLocale)}
                    />
                  ))}
                </ul>
              ) : (
                <ul className="mt-3 grid gap-2">{fallbackRows}</ul>
              )}
            </div>

            {breakdown === null ? (
              <span className="-mt-1 text-muted-foreground text-xs">
                {gt`No per-category breakdown for this session.`}
              </span>
            ) : null}

            {compactionNote !== null ? (
              <span className="text-muted-foreground text-xs">{compactionNote}</span>
            ) : null}
          </div>
        </PopoverPopup>
      </Popover>
    </>
  );
});
