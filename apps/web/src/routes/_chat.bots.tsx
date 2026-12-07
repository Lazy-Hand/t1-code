import { createFileRoute } from "@tanstack/react-router";

import { BotsPage } from "../components/bots/BotsPage";

export interface BotsSearch {
  readonly new?: boolean;
}

export const Route = createFileRoute("/_chat/bots")({
  validateSearch: (raw: Record<string, unknown>): BotsSearch =>
    raw.new === true || raw.new === "1" || raw.new === "true" ? { new: true } : {},
  component: BotsPage,
});
