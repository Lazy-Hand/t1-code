import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { OrchestrationV2ThreadContextUsage } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerContextMeter } from "./ComposerContextMeter";

const reportedUsage: ContextWindowSnapshot = {
  usedTokens: 75_800,
  maxTokens: 200_000,
  remainingTokens: 124_200,
  usedPercentage: 37.9,
  remainingPercentage: 62.1,
  inputTokens: 70_000,
  cachedInputTokens: 60_000,
  outputTokens: 5_800,
  autoCompactThreshold: 170_000,
  compactsAutomatically: true,
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const reportedBreakdown: OrchestrationV2ThreadContextUsage = {
  model: "claude-sonnet",
  usedTokens: 75_800,
  maxTokens: 200_000,
  percentage: 37.9,
  autoCompactThreshold: 170_000,
  autoCompactEnabled: true,
  categories: [
    { id: "system_prompt", tokens: 3_200, kind: "used" },
    { id: "system_tools", tokens: 11_800, kind: "used", count: 14 },
    { id: "memory_files", tokens: 31_400, kind: "used", count: 6 },
    { id: "conversation", tokens: 16_600, kind: "used" },
    { id: "tool_results", tokens: 12_800, kind: "used" },
    { id: "autocompact_buffer", tokens: 33_000, kind: "buffer" },
  ],
};

function Meter(props: {
  usage?: ContextWindowSnapshot;
  breakdown?: OrchestrationV2ThreadContextUsage | null;
  breakdownPending?: boolean;
  modelLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <ComposerContextMeter
      usage={props.usage ?? reportedUsage}
      modelLabel={props.modelLabel ?? "Claude Sonnet"}
      breakdown={props.breakdown ?? null}
      breakdownPending={props.breakdownPending ?? false}
      liveUsage={null}
      open={open}
      onOpenChange={setOpen}
    />
  );
}

it("shows the provider's context breakdown by category", async () => {
  await using screen = await render(<Meter breakdown={reportedBreakdown} />, {
    router: false,
  }); // no routes involved

  await userEvent.click(screen.getByRole("button", { name: "Context: 38% used" }));

  await expect.element(page.getByText("Context window")).toBeVisible();
  await expect.element(page.getByText("Claude Sonnet")).toBeVisible();
  await expect.element(page.getByText("38%")).toBeVisible();
  await expect.element(page.getByText("76k of 200k tokens")).toBeVisible();
  await expect.element(page.getByText("124k left")).toBeVisible();
  await expect.element(page.getByText("System prompt")).toBeVisible();
  await expect.element(page.getByText("Instructions")).toBeVisible();
  await expect.element(page.getByText("Tool definitions")).toBeVisible();
  await expect.element(page.getByText("14 tools")).toBeVisible();
  await expect.element(page.getByText("Memory files")).toBeVisible();
  await expect.element(page.getByText("6 files")).toBeVisible();
  await expect.element(page.getByText("Conversation")).toBeVisible();
  await expect.element(page.getByText("Tool results")).toBeVisible();
  await expect.element(page.getByText("Auto-compact buffer")).toBeVisible();
  await expect.element(page.getByText("Reserved")).toBeVisible();
  await expect.element(page.getByText("Auto-compacts at 85%")).toBeVisible();
  expect(document.querySelector('[data-context-meter-tick="true"]')).not.toBeNull();
});

it("handles singular counts and unsplit messages categories", async () => {
  const singularBreakdown: OrchestrationV2ThreadContextUsage = {
    ...reportedBreakdown,
    categories: [
      { id: "system_tools", tokens: 5_000, kind: "used", count: 1 },
      { id: "memory_files", tokens: 2_000, kind: "used", count: 1 },
      { id: "messages", tokens: 12_000, kind: "used" },
    ],
  };
  await using screen = await render(<Meter breakdown={singularBreakdown} />, {
    router: false,
  }); // no routes involved

  await userEvent.click(screen.getByRole("button", { name: "Context: 38% used" }));

  await expect.element(page.getByText("1 tool")).toBeVisible();
  await expect.element(page.getByText("1 file")).toBeVisible();
  await expect.element(page.getByText("Conversation")).toBeVisible();
  await expect.element(page.getByText("Messages and summary")).toBeVisible();
});

it("falls back to the reported counters when the provider has no breakdown", async () => {
  await using screen = await render(<Meter />, { router: false }); // no routes involved

  await userEvent.click(screen.getByRole("button", { name: "Context: 38% used" }));

  await expect.element(page.getByText("Input", { exact: true })).toBeVisible();
  await expect.element(page.getByText("60k cached")).toBeVisible();
  await expect.element(page.getByText("Output", { exact: true })).toBeVisible();
  await expect.element(page.getByText("No per-category breakdown for this session.")).toBeVisible();
  await expect
    .element(page.getByText("Compacts automatically at about 170,000 tokens."))
    .toBeVisible();
  await expect.element(page.getByText("System prompt")).not.toBeInTheDocument();
  expect(document.querySelector('[data-context-meter-tick="true"]')).not.toBeNull();
});

it("shows a loading note instead of missing-breakdown copy while fetching", async () => {
  await using screen = await render(<Meter breakdownPending />, { router: false }); // no routes involved

  await userEvent.click(screen.getByRole("button", { name: "Context: 38% used" }));

  await expect.element(page.getByText("Loading breakdown…")).toBeVisible();
  await expect
    .element(page.getByText("No per-category breakdown for this session."))
    .not.toBeInTheDocument();
});

it("renders the popover in the language on screen", async () => {
  const messagesBreakdown: OrchestrationV2ThreadContextUsage = {
    ...reportedBreakdown,
    categories: [
      { id: "system_prompt", tokens: 3_200, kind: "used" },
      { id: "system_tools", tokens: 11_800, kind: "used", count: 14 },
      { id: "messages", tokens: 16_600, kind: "used" },
      { id: "autocompact_buffer", tokens: 33_000, kind: "buffer" },
    ],
  };
  await using screen = await render(<Meter breakdown={messagesBreakdown} />, {
    router: false,
    locale: "zh",
  }); // no routes involved

  await userEvent.click(screen.getByRole("button", { name: "上下文：已使用 38%" }));

  await expect.element(page.getByText("上下文窗口")).toBeVisible();
  await expect.element(page.getByText("系统提示词")).toBeVisible();
  await expect.element(page.getByText("工具定义")).toBeVisible();
  await expect.element(page.getByText("14 个工具")).toBeVisible();
  await expect.element(page.getByText("对话")).toBeVisible();
  await expect.element(page.getByText("消息与摘要")).toBeVisible();
  await expect.element(page.getByText("预留")).toBeVisible();
  await expect.element(page.getByText("剩余 124k")).toBeVisible();
  await expect.element(page.getByText("达到 85% 时自动压缩")).toBeVisible();
});
