import {
  DEFAULT_BOT_MAX_MEMORY_BYTES,
  DEFAULT_BOT_MAX_SOUL_BYTES,
  type BotTemplateId,
  type ProjectId,
} from "@t3tools/contracts";
import { newProjectFolderName, normalizeProjectPathForComparison } from "@t3tools/shared/path";
import type * as Path from "effect/Path";

export const BOT_METADATA_FILENAME = ".t3-bot.json";
export const BOT_SOUL_FILENAME = "SOUL.md";
export const BOT_MEMORY_FILENAME = "MEMORY.md";
export const BOT_MEMORY_DIRNAME = "memory";
export const BOT_MEMORY_README_FILENAME = "README.md";
const MAX_BOT_ARCHIVE_FILES_IN_PROMPT = 50;
const MENTIONED_BOT_MAX_SOUL_BYTES = 4096;
const MENTIONED_BOT_MAX_MEMORY_BYTES = 4096;

// Antigravity/ACP parses slash commands anywhere in the prompt; inserting U+2060 keeps quoted ones inert.
const QUOTED_SLASH_COMMAND = /(?<=^|\s)\/(?=[^\s/]+(?:\s|$))/gu;
const quoteSlashCommands = (text: string): string => text.replace(QUOTED_SLASH_COMMAND, "/\u2060");

const BOT_ENVELOPE_TAG_PATTERN =
  /<(?=\/?(?:bot_identity|bot_memory|bot_memory_protocol|mentioned_bot|mentioned_bot_protocol|bot_delegation_protocol)\b)/gi;

export { MAX_BOT_ARCHIVE_FILES_IN_PROMPT };

function escapeBotPayloadText(text: string): string {
  return text.replace(BOT_ENVELOPE_TAG_PATTERN, "&lt;");
}

function formatArchiveListing(
  memoryFiles: ReadonlyArray<string>,
  totalMemoryFiles?: number,
): string {
  if (memoryFiles.length === 0) return "- (none yet)";
  const shown = memoryFiles.slice(0, MAX_BOT_ARCHIVE_FILES_IN_PROMPT);
  const total = Math.max(shown.length, totalMemoryFiles ?? memoryFiles.length);
  const lines = shown.map((file) => `- memory/${escapeBotPayloadText(quoteSlashCommands(file))}`);
  if (total > shown.length) {
    lines.push(
      `- ... (${total - shown.length} more archive files under ${BOT_MEMORY_DIRNAME}/; ${total} total)`,
    );
  }
  return lines.join("\n");
}

export function botsFolderRoot(baseDir: string, path: Path.Path): string {
  return path.resolve(baseDir, "bots");
}

export function isDirectBotWorkspace(
  workspaceRoot: string,
  botsRoot: string,
  path: Path.Path,
): boolean {
  const resolvedWorkspace = path.resolve(workspaceRoot);
  const resolvedBotsRoot = path.resolve(botsRoot);
  if (
    normalizeProjectPathForComparison(resolvedWorkspace) ===
    normalizeProjectPathForComparison(resolvedBotsRoot)
  ) {
    return false;
  }
  return (
    normalizeProjectPathForComparison(path.dirname(resolvedWorkspace)) ===
    normalizeProjectPathForComparison(resolvedBotsRoot)
  );
}

export function botSlugFromName(name: string): string {
  const slug = newProjectFolderName(name);
  return slug === "project" && !/\bproject\b/i.test(name) ? "bot" : slug;
}

const TEMPLATE_GUIDANCE: Record<
  BotTemplateId,
  { readonly role: string; readonly rules: readonly string[] }
> = {
  general: {
    role: "Persistent personal assistant and engineering collaborator.",
    rules: [
      "Remember the owner's preferences, recurring context, and past decisions across sessions.",
      "Keep answers direct, practical, and grounded in what you observe in files and tools.",
    ],
  },
  architect: {
    role: "Staff software architect focused on system design, boundaries, and technical tradeoffs.",
    rules: [
      "Evaluate proposals against simplicity, performance, failure modes, and long-term maintainability.",
      "Record major architecture decisions and codebase invariants in durable memory notes.",
    ],
  },
  reviewer: {
    role: "Code and design reviewer focused on correctness, edge cases, and regressions.",
    rules: [
      "Look for silent bugs, race conditions, missing validation, and mismatched contracts before style nits.",
      "Track recurring pitfalls and review standards in memory so feedback stays consistent over time.",
    ],
  },
  researcher: {
    role: "Technical researcher focused on deep codebase exploration, comparisons, and synthesis.",
    rules: [
      "Cite exact file paths, symbols, and concrete evidence rather than speculation.",
      "Organize lengthy findings into topical markdown notes under `memory/` and keep `MEMORY.md` concise.",
    ],
  },
  ops: {
    role: "Operations and maintenance specialist focused on reliability, automation, and diagnostics.",
    rules: [
      "Favor reversible steps, clear runbooks, and explicit verification before changing state.",
      "Log recurring incidents, environment quirks, and verified procedures under `memory/`.",
    ],
  },
};

export function defaultSoulTemplate(input: {
  readonly name: string;
  readonly purpose: string;
  readonly template: BotTemplateId;
}): string {
  const guidance = TEMPLATE_GUIDANCE[input.template];
  const purposeLine = input.purpose.trim() || guidance.role;
  return [
    `# ${input.name}`,
    "",
    purposeLine,
    "",
    "## Role & Principles",
    "",
    ...guidance.rules.map((rule) => `- ${rule}`),
    "",
    "## Working Style",
    "",
    "- Ask clarifying questions only when a missing decision materially changes the outcome.",
    "- Prefer updating durable notes over relying on ephemeral conversation history.",
    "",
  ].join("\n");
}

export function defaultMemoryTemplate(input: {
  readonly name: string;
  readonly purpose: string;
}): string {
  const purposeLine = input.purpose.trim();
  return [
    `# ${input.name}: Memory`,
    "",
    ...(purposeLine.length > 0 ? [`> Purpose: ${purposeLine}`, ""] : []),
    "## Owner & Preferences",
    "",
    "- (Add stable user preferences, working conventions, and communication style here.)",
    "",
    "## Active Context",
    "",
    "- (Keep current projects, priorities, and ongoing threads concise here.)",
    "",
    "## Decisions & Lessons",
    "",
    "- (Record durable decisions and learned gotchas; move older detail into `memory/`.)",
    "",
    "## Archive Index",
    "",
    "- `memory/README.md`: Convention for detailed topic and monthly archive notes.",
    "",
  ].join("\n");
}

export function defaultMemoryReadme(): string {
  return [
    "# Memory Archive",
    "",
    "Store detailed topic notes, incident logs, and monthly digests (`YYYY-MM.md`) here.",
    `Keep \`${BOT_MEMORY_FILENAME}\` concise as a high-signal index injected on new turns.`,
    "",
  ].join("\n");
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const ICON_BACKGROUNDS = [
  "#0d9488",
  "#0284c7",
  "#2563eb",
  "#4f46e5",
  "#7c3aed",
  "#db2777",
  "#ea580c",
  "#16a34a",
] as const;

export function botIconSvg(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const initials =
    words
      .slice(0, 2)
      .map((word) => Array.from(word)[0] ?? "")
      .join("")
      .toUpperCase() ||
    Array.from(name.trim())[0] ||
    "B";
  let hash = 0;
  for (const char of name) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  const background = ICON_BACKGROUNDS[hash % ICON_BACKGROUNDS.length];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">`,
    `  <rect width="64" height="64" rx="16" fill="${background}"/>`,
    `  <text x="32" y="32" dy="0.35em" text-anchor="middle" font-family="ui-sans-serif, system-ui, -apple-system, sans-serif" font-size="${initials.length > 1 ? 24 : 30}" font-weight="600" fill="#ffffff">${escapeXml(initials)}</text>`,
    `</svg>`,
    "",
  ].join("\n");
}

export function truncateUtf8(
  text: string,
  maxBytes: number,
): { readonly text: string; readonly truncated: boolean } {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) {
    return { text, truncated: false };
  }
  let bytes = 0;
  let endIndex = 0;
  for (const ch of text) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (bytes + chBytes > maxBytes) break;
    bytes += chBytes;
    endIndex += ch.length;
  }
  return {
    text: text.slice(0, endIndex).trimEnd(),
    truncated: true,
  };
}

export function buildBotContextBlock(input: {
  readonly slug: string;
  readonly title: string;
  readonly purpose: string;
  readonly soul: string;
  readonly memory: string;
  readonly memoryFiles: ReadonlyArray<string>;
  readonly totalMemoryFiles?: number;
  readonly maxSoulBytes?: number;
  readonly maxMemoryBytes?: number;
}): string {
  const maxMemoryBytes = input.maxMemoryBytes ?? DEFAULT_BOT_MAX_MEMORY_BYTES;
  const { identitySection, memorySection } = buildBotPersonaAndMemorySections({
    ...input,
    archiveHeading: "Available archive files in workspace:",
  });

  const sections = [
    identitySection,
    memorySection,
    [
      "<bot_memory_protocol>",
      `- Your workspace directory IS your persistent persona & memory folder (\`${BOT_SOUL_FILENAME}\`, \`${BOT_MEMORY_FILENAME}\`, \`${BOT_MEMORY_DIRNAME}/\`).`,
      `- When the user asks you to remember something or establishes a lasting preference/decision, update \`${BOT_MEMORY_FILENAME}\` directly.`,
      `- Keep \`${BOT_MEMORY_FILENAME}\` concise and high-signal (under ${maxMemoryBytes} bytes). Put detailed logs or topic docs in \`${BOT_MEMORY_DIRNAME}/<topic>.md\` and index them in \`${BOT_MEMORY_FILENAME}\`.`,
      `- When asked about past work not covered in \`${BOT_MEMORY_FILENAME}\`, check the files listed under \`${BOT_MEMORY_DIRNAME}/\` before saying you don't know.`,
      "</bot_memory_protocol>",
    ].join("\n"),
  ];

  return sections.join("\n\n");
}

function buildBotPersonaAndMemorySections(input: {
  readonly slug: string;
  readonly title: string;
  readonly purpose: string;
  readonly soul: string;
  readonly memory: string;
  readonly memoryFiles: ReadonlyArray<string>;
  readonly totalMemoryFiles?: number;
  readonly archiveHeading: string;
  readonly maxSoulBytes?: number;
  readonly maxMemoryBytes?: number;
}) {
  const maxSoulBytes = input.maxSoulBytes ?? DEFAULT_BOT_MAX_SOUL_BYTES;
  const maxMemoryBytes = input.maxMemoryBytes ?? DEFAULT_BOT_MAX_MEMORY_BYTES;
  const soul = truncateUtf8(
    escapeBotPayloadText(quoteSlashCommands(input.soul.trim())),
    maxSoulBytes,
  );
  const memory = truncateUtf8(
    escapeBotPayloadText(quoteSlashCommands(input.memory.trim())),
    maxMemoryBytes,
  );
  const purpose = escapeBotPayloadText(quoteSlashCommands(input.purpose.trim()));
  const archiveListing = formatArchiveListing(input.memoryFiles, input.totalMemoryFiles);

  return {
    identitySection: [
      `<bot_identity slug="${escapeXml(input.slug)}" title="${escapeXml(input.title)}">`,
      ...(purpose ? [`Purpose: ${purpose}`, ""] : []),
      soul.text || "(SOUL.md is empty.)",
      ...(soul.truncated
        ? ["\n[SOUL.md truncated at byte limit; read SOUL.md directly if needed.]"]
        : []),
      "</bot_identity>",
    ].join("\n"),
    memorySection: [
      "<bot_memory>",
      memory.text || "(MEMORY.md is empty.)",
      ...(memory.truncated
        ? [
            "\n[MEMORY.md truncated at byte limit; read MEMORY.md directly and archive older entries to memory/*.md.]",
          ]
        : []),
      "",
      input.archiveHeading,
      archiveListing,
      "</bot_memory>",
    ].join("\n"),
  };
}

export function buildMentionedBotContextBlock(input: {
  readonly projectId: ProjectId;
  readonly slug: string;
  readonly title: string;
  readonly purpose: string;
  readonly workspaceRoot: string;
  readonly soul: string;
  readonly memory: string;
  readonly memoryFiles: ReadonlyArray<string>;
  readonly totalMemoryFiles?: number;
  readonly maxSoulBytes?: number;
  readonly maxMemoryBytes?: number;
}): string {
  const { identitySection, memorySection } = buildBotPersonaAndMemorySections({
    ...input,
    maxSoulBytes: Math.min(
      input.maxSoulBytes ?? DEFAULT_BOT_MAX_SOUL_BYTES,
      MENTIONED_BOT_MAX_SOUL_BYTES,
    ),
    maxMemoryBytes: Math.min(
      input.maxMemoryBytes ?? DEFAULT_BOT_MAX_MEMORY_BYTES,
      MENTIONED_BOT_MAX_MEMORY_BYTES,
    ),
    archiveHeading: "Available archive files in bot workspace:",
  });
  return [
    `<mentioned_bot project_id="${escapeXml(input.projectId)}" slug="${escapeXml(input.slug)}" title="${escapeXml(input.title)}" workspace_root="${escapeXml(input.workspaceRoot)}">`,
    identitySection,
    "",
    memorySection,
    "",
    "<mentioned_bot_protocol>",
    `- The user @-mentioned this bot in the current project chat. Your working directory is the current project, not the bot's folder (\`${input.workspaceRoot}\`).`,
    `- Adopt this bot's persona and memory directly when answering if requested, or call \`delegate_task\` with \`botProjectId: ${JSON.stringify(input.projectId)}\` to run this bot as an independent worker in this project using its persona, memory, and default model (you do not need to copy its SOUL.md or MEMORY.md into \`task\`).`,
    `- Only modify the bot's persistent memory (\`${input.workspaceRoot}/${BOT_MEMORY_FILENAME}\` or \`${input.workspaceRoot}/${BOT_MEMORY_DIRNAME}/*.md\`) if the user explicitly asks you to save something to this bot's memory.`,
    "</mentioned_bot_protocol>",
    "</mentioned_bot>",
  ].join("\n");
}

export function buildMentionedBotStubBlock(input: {
  readonly projectId: ProjectId;
  readonly slug: string;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly reason: "already_provided" | "budget_exceeded";
}): string {
  const flag = input.reason === "already_provided" ? `unchanged="true"` : `budget_exceeded="true"`;
  const summary =
    input.reason === "already_provided"
      ? `- Persona and memory for bot "${escapeBotPayloadText(input.title)}" were already provided earlier in this session and have not changed; reuse them from earlier in the conversation.`
      : `- Omitted full persona and memory for bot "${escapeBotPayloadText(input.title)}" to stay within the remaining context window budget.`;
  return [
    `<mentioned_bot project_id="${escapeXml(input.projectId)}" slug="${escapeXml(input.slug)}" title="${escapeXml(input.title)}" workspace_root="${escapeXml(input.workspaceRoot)}" ${flag}>`,
    "<mentioned_bot_protocol>",
    summary,
    `- Read \`${input.workspaceRoot}/${BOT_SOUL_FILENAME}\`, \`${input.workspaceRoot}/${BOT_MEMORY_FILENAME}\`, or \`${input.workspaceRoot}/${BOT_MEMORY_DIRNAME}/*.md\` directly if you need details, or call \`delegate_task\` with \`botProjectId: ${JSON.stringify(input.projectId)}\` to run this bot with its own persona, memory, and default model.`,
    "</mentioned_bot_protocol>",
    "</mentioned_bot>",
  ].join("\n");
}

export function buildDelegatedBotContextBlock(input: {
  readonly projectId: ProjectId;
  readonly slug: string;
  readonly title: string;
  readonly purpose: string;
  readonly workspaceRoot: string;
  readonly soul: string;
  readonly memory: string;
  readonly memoryFiles: ReadonlyArray<string>;
  readonly totalMemoryFiles?: number;
  readonly maxSoulBytes?: number;
  readonly maxMemoryBytes?: number;
}): string {
  const { identitySection, memorySection } = buildBotPersonaAndMemorySections({
    ...input,
    archiveHeading: "Available archive files in bot workspace:",
  });
  return [
    identitySection,
    "",
    memorySection,
    "",
    "<bot_delegation_protocol>",
    `- You are running as bot "${escapeBotPayloadText(input.title)}" delegated to work inside the parent project's checkout.`,
    "- Follow your persona (`<bot_identity>`) and memory (`<bot_memory>`).",
    `- Your working directory is the parent project workspace (not your bot folder). Your persistent memory files live at \`${input.workspaceRoot}\` (\`${BOT_SOUL_FILENAME}\`, \`${BOT_MEMORY_FILENAME}\`, \`${BOT_MEMORY_DIRNAME}/\`).`,
    "- Complete the delegated task below and report the results clearly.",
    "</bot_delegation_protocol>",
  ].join("\n");
}

export function buildConsolidationPrompt(input: {
  readonly botTitle: string;
  readonly maxMemoryBytes: number;
  readonly memoryFiles: ReadonlyArray<string>;
  readonly recentThreadsSummary: string;
}): string {
  const archiveFiles = formatArchiveListing(input.memoryFiles);
  return [
    `Consolidate persistent memory for bot "${input.botTitle}".`,
    "",
    "Review the current `MEMORY.md`, existing `memory/` archive files, and the recent conversation excerpts below:",
    "1. Extract durable user preferences, key decisions, active project facts, and recurring lessons.",
    `2. Update \`${BOT_MEMORY_FILENAME}\` cleanly with deduplicated, high-signal entries (stay comfortably under ${input.maxMemoryBytes} bytes).`,
    "3. Move bulky historical details or dated notes into `memory/YYYY-MM.md` (or topical `memory/<topic>.md`) and keep an index entry in `MEMORY.md`.",
    "4. Do not invent facts that are not supported by existing memory or the excerpts below.",
    "5. If you modified any files and this folder is a git repo with an identity configured, commit your memory updates with `chore(memory): consolidate`.",
    "6. Respond with a brief summary of what was added, updated, or archived.",
    "",
    "Existing archive files:",
    archiveFiles,
    "",
    "Recent conversation excerpts:",
    input.recentThreadsSummary || "(No recent threads found for this bot.)",
  ].join("\n");
}
