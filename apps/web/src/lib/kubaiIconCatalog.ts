export const DEFAULT_KUBAI_BOT_ICON = "bot";

const KUBAI_ICON_ENTRIES = [
  { name: "bot", keywords: "robot assistant ai agent" },
  { name: "bot-sparkle", keywords: "robot ai magic smart assistant" },
  { name: "bot-cog", keywords: "robot settings ops automation" },
  { name: "bot-bolt", keywords: "robot fast lightning automation" },
  { name: "bot-heart", keywords: "robot friendly personal helper" },
  { name: "bot-check", keywords: "robot review verifyqa" },
  { name: "brain", keywords: "memory intelligence mind thinking" },
  { name: "compass", keywords: "architect navigation direction design" },
  { name: "shield-check", keywords: "reviewer security guard verify" },
  { name: "microscope", keywords: "researcher science explore inspect" },
  { name: "telescope", keywords: "research explore vision discovery" },
  { name: "server", keywords: "ops infrastructure backend deploy" },
  { name: "terminal", keywords: "cli shell command devops" },
  { name: "code", keywords: "developer programming engineer" },
  { name: "code-sparkle", keywords: "ai coding copilot developer" },
  { name: "file-code", keywords: "source file script" },
  { name: "cpu", keywords: "processor compute hardware system" },
  { name: "cpu-sparkle", keywords: "ai compute model engine" },
  { name: "layers", keywords: "architecture stack modules" },
  { name: "workflow", keywords: "pipeline automation flow" },
  { name: "git-branch", keywords: "git version control repo" },
  { name: "database", keywords: "storage data sql memory" },
  { name: "network", keywords: "mesh graph connections" },
  { name: "globe", keywords: "web internet remote" },
  { name: "search", keywords: "find lookup investigate" },
  { name: "radar", keywords: "monitor scan ops observability" },
  { name: "eye", keywords: "watch inspect review monitor" },
  { name: "bug", keywords: "debug qa fix issue" },
  { name: "wrench", keywords: "tools fix maintenance" },
  { name: "hammer", keywords: "build craft construct" },
  { name: "settings", keywords: "config preferences gear" },
  { name: "flask", keywords: "experiment lab test" },
  { name: "flask-sparkle", keywords: "experiment ai research" },
  { name: "atom", keywords: "science core physics" },
  { name: "book-open", keywords: "docs knowledge guide read" },
  { name: "lightbulb", keywords: "idea insight brainstorm" },
  { name: "lightbulb-sparkle", keywords: "creative idea innovation" },
  { name: "rocket", keywords: "launch ship fast deploy" },
  { name: "zap", keywords: "fast power energy" },
  { name: "flame", keywords: "hot streak energy" },
  { name: "wand", keywords: "magic polish transform" },
  { name: "target", keywords: "goal focus precision" },
  { name: "crown", keywords: "lead chief principal" },
  { name: "gem", keywords: "quality polish value" },
  { name: "palette", keywords: "design ui style creative" },
  { name: "feather", keywords: "writing docs light" },
  { name: "briefcase", keywords: "work business product" },
  { name: "megaphone", keywords: "announce comms marketing" },
  { name: "message-circle", keywords: "chat support talk" },
  { name: "cat", keywords: "pet mascot playful" },
  { name: "ghost", keywords: "mascot stealth background" },
] as const;

export function filterKubaiIconNames(query: string): ReadonlyArray<string> {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return KUBAI_ICON_ENTRIES.map((entry) => entry.name);
  }
  const hyphenated = normalized.replaceAll(/\s+/g, "-");
  return KUBAI_ICON_ENTRIES.filter(
    (entry) =>
      entry.name.includes(hyphenated) ||
      entry.name.includes(normalized) ||
      entry.keywords.includes(normalized),
  ).map((entry) => entry.name);
}
