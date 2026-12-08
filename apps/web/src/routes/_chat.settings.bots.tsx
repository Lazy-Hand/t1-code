import { createFileRoute } from "@tanstack/react-router";

import { BotsSettings } from "../components/settings/BotsSettings";

export interface BotsSettingsSearch {
  readonly new?: boolean;
}

export const Route = createFileRoute("/_chat/settings/bots")({
  validateSearch: (raw: Record<string, unknown>): BotsSettingsSearch =>
    raw.new === true || raw.new === "1" || raw.new === "true" ? { new: true } : {},
  component: BotsSettings,
});
