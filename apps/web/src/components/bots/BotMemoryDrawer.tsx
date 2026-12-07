import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { BotDetail, BotMemoryFilePath, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT } from "gt-react";
import {
  BotIcon,
  FileTextIcon,
  LayersIcon,
  PlusIcon,
  SettingsIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { m } from "~/i18n/messages";
import { serverEnvironment } from "~/state/server";
import { formatByteCount, formatFailureMessage, useBotCommands, utf8Bytes } from "./useBots";

type MemoryTab = "soul" | "memory" | "archive";

const BOT_SOUL_FILE_LABEL = "SOUL.md";
const BOT_MEMORY_FILE_LABEL = "MEMORY.md";
const BOT_ARCHIVE_DIR_LABEL = "memory/";

export function BotMemoryDrawer(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectTitle?: string;
  readonly workspaceRoot?: string;
  readonly onSaved?: (bot: BotDetail) => void;
}) {
  const gt = useGT();
  const canEdit = useAtomValue(
    serverEnvironment.updateBotFiles.permissionAtom(props.environmentId),
  );
  const canConsolidate = useAtomValue(
    serverEnvironment.consolidateBotMemory.permissionAtom(props.environmentId),
  );
  const { getBot, updateBotFiles, consolidateBotMemory, openBotSettings, openThread } =
    useBotCommands();

  const [tab, setTab] = useState<MemoryTab>("soul");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [consolidating, setConsolidating] = useState(false);
  const [bot, setBot] = useState<BotDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [purposeDraft, setPurposeDraft] = useState("");
  const [soulDraft, setSoulDraft] = useState("");
  const [memoryDraft, setMemoryDraft] = useState("");
  const [archiveDrafts, setArchiveDrafts] = useState<Readonly<Record<string, string>>>({});
  const [deletedArchivePaths, setDeletedArchivePaths] = useState<ReadonlyArray<string>>([]);
  const [selectedArchivePath, setSelectedArchivePath] = useState<string | null>(null);
  const [newNoteName, setNewNoteName] = useState("");

  const applyLoadedBot = (detail: BotDetail) => {
    setBot(detail);
    setPurposeDraft(detail.purpose);
    setSoulDraft(detail.soul);
    setMemoryDraft(detail.memory);
    const nextArchives: Record<string, string> = {};
    for (const file of detail.memoryFiles) {
      nextArchives[file.relativePath] = file.content;
    }
    setArchiveDrafts(nextArchives);
    setDeletedArchivePaths([]);
    setSelectedArchivePath((prev) =>
      prev && Object.hasOwn(nextArchives, prev)
        ? prev
        : (detail.memoryFiles[0]?.relativePath ?? null),
    );
  };

  const runFetchBot = useStableCallback(
    async (environmentId: EnvironmentId, projectId: ProjectId, isCancelled?: () => boolean) => {
      setLoading(true);
      setLoadError(null);
      const result = await getBot({
        environmentId,
        input: { projectId },
      });
      if (isCancelled?.()) return;
      setLoading(false);
      if (AsyncResult.isSuccess(result)) {
        applyLoadedBot(result.value.bot);
        return;
      }
      if (!isAtomCommandInterrupted(result)) {
        setLoadError(formatFailureMessage(squashAtomCommandFailure(result)));
      }
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads bot persona and memory files from the server when the drawer opens or target changes
  useEffect(() => {
    if (!props.open) return;
    let cancelled = false;
    void runFetchBot(props.environmentId, props.projectId, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [props.open, props.environmentId, props.projectId, runFetchBot]);

  const archiveEntries = Object.entries(archiveDrafts).toSorted(([a], [b]) => a.localeCompare(b));
  const originalArchives = new Map(
    (bot?.memoryFiles ?? []).map((file) => [file.relativePath, file.content] as const),
  );

  const dirty =
    bot !== null &&
    (purposeDraft.trim() !== bot.purpose.trim() ||
      soulDraft !== bot.soul ||
      memoryDraft !== bot.memory ||
      deletedArchivePaths.length > 0 ||
      archiveEntries.some(([path, content]) => originalArchives.get(path) !== content));

  const soulBytes = utf8Bytes(soulDraft);
  const memoryBytes = utf8Bytes(memoryDraft);
  const maxSoulBytes = bot?.metadata.memory.maxSoulBytes ?? 8192;
  const maxMemoryBytes = bot?.metadata.memory.maxMemoryBytes ?? 8192;

  const handleAddNote = () => {
    const raw = newNoteName.trim().replace(/^\/+/, "");
    if (raw.length === 0) return;
    const normalized = raw.endsWith(".md") ? raw : `${raw}.md`;
    if (normalized.includes("..") || normalized.includes("//") || normalized.includes("\\")) {
      toastManager.add({
        type: "error",
        title: m(msg("Invalid note path")),
        description: m(msg("Use a relative markdown path inside memory/, such as notes.md.")),
      });
      return;
    }
    setArchiveDrafts((prev) => ({
      ...prev,
      [normalized]: prev[normalized] ?? `# ${normalized.replace(/\.md$/, "")}\n\n`,
    }));
    setDeletedArchivePaths((prev) => prev.filter((item) => item !== normalized));
    setSelectedArchivePath(normalized);
    setNewNoteName("");
  };

  const handleDeleteNote = (relativePath: string) => {
    setArchiveDrafts((prev) => {
      const next = { ...prev };
      delete next[relativePath];
      return next;
    });
    if (originalArchives.has(relativePath)) {
      setDeletedArchivePaths((prev) =>
        prev.includes(relativePath) ? prev : [...prev, relativePath],
      );
    }
    setSelectedArchivePath((prev) => {
      if (prev !== relativePath) return prev;
      const remaining = archiveEntries.find(([path]) => path !== relativePath)?.[0] ?? null;
      return remaining;
    });
  };

  const handleSave = async () => {
    if (!canEdit || bot === null || !dirty || saving) return;
    setSaving(true);
    const memoryFilesPatches: Array<{
      readonly relativePath: BotMemoryFilePath;
      readonly content: string | null;
    }> = [
      ...archiveEntries
        .filter(([path, content]) => originalArchives.get(path) !== content)
        .map(([relativePath, content]) => ({
          relativePath: relativePath as BotMemoryFilePath,
          content,
        })),
      ...deletedArchivePaths.map((relativePath) => ({
        relativePath: relativePath as BotMemoryFilePath,
        content: null,
      })),
    ];

    const result = await updateBotFiles({
      environmentId: props.environmentId,
      input: {
        projectId: props.projectId,
        purpose: purposeDraft,
        soul: soulDraft,
        memory: memoryDraft,
        ...(memoryFilesPatches.length > 0 ? { memoryFiles: memoryFilesPatches } : {}),
      },
    });
    setSaving(false);

    if (AsyncResult.isSuccess(result)) {
      applyLoadedBot(result.value.bot);
      props.onSaved?.(result.value.bot);
      toastManager.add({
        type: "success",
        title: m(msg("Saved")),
        description: m(msg("Persona and memory updates take effect on the next turn.")),
      });
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: m(msg("Could not save bot files")),
        description: formatFailureMessage(squashAtomCommandFailure(result)),
      });
    }
  };

  const handleConsolidate = async () => {
    if (!canConsolidate || consolidating) return;
    setConsolidating(true);
    const result = await consolidateBotMemory({
      environmentId: props.environmentId,
      input: { projectId: props.projectId },
    });
    setConsolidating(false);

    if (AsyncResult.isSuccess(result)) {
      const threadId = result.value.threadId;
      toastManager.add({
        type: "success",
        title: m(msg("Memory consolidation started")),
        actionProps: {
          children: m(msg({ context: "verb, opens thread" })`Open`),
          onClick: () => {
            props.onOpenChange(false);
            openThread(props.environmentId, threadId);
          },
        },
      });
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: m(msg("Could not start memory consolidation")),
        description: formatFailureMessage(squashAtomCommandFailure(result)),
      });
    }
  };

  const workspaceRoot = props.workspaceRoot;

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <div className="flex items-center gap-2 pr-8">
            <BotIcon className="size-5 shrink-0 text-muted-foreground" />
            <DialogTitle>{bot?.title ?? props.projectTitle ?? gt`Bot memory`}</DialogTitle>
            <div className="ml-auto flex items-center gap-1">
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Reload bot files`}
                disabled={loading}
                onClick={() => void runFetchBot(props.environmentId, props.projectId)}
              >
                <RefreshIcon refreshing={loading} />
              </Button>
              {workspaceRoot ? (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Bot settings`}
                  onClick={() => {
                    props.onOpenChange(false);
                    openBotSettings({
                      environmentId: props.environmentId,
                      id: props.projectId,
                      workspaceRoot,
                    });
                  }}
                >
                  <SettingsIcon className="size-3.5" />
                </Button>
              ) : null}
            </div>
          </div>
          <DialogDescription>
            <T>
              Edit persistent instructions and memory. Changes automatically re-inject on the next
              turn across any model.
            </T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="flex flex-col gap-3">
            {loading && bot === null ? (
              <div className="flex flex-1 items-center justify-center py-12 text-sm text-muted-foreground">
                <Spinner />
              </div>
            ) : loadError !== null && bot === null ? (
              <div className="flex flex-col items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
                <p className="text-destructive">{loadError}</p>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => void runFetchBot(props.environmentId, props.projectId)}
                >
                  <T>Retry</T>
                </Button>
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bot-drawer-purpose">
                    <T>Purpose</T>
                  </Label>
                  <Input
                    id="bot-drawer-purpose"
                    size="sm"
                    disabled={!canEdit}
                    placeholder={gt`One sentence describing this bot's role`}
                    value={purposeDraft}
                    onChange={(event) => setPurposeDraft(event.target.value)}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="xs"
                      variant={tab === "soul" ? "secondary" : "ghost"}
                      onClick={() => setTab("soul")}
                    >
                      {BOT_SOUL_FILE_LABEL}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant={tab === "memory" ? "secondary" : "ghost"}
                      onClick={() => setTab("memory")}
                    >
                      {BOT_MEMORY_FILE_LABEL}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant={tab === "archive" ? "secondary" : "ghost"}
                      onClick={() => setTab("archive")}
                    >
                      <span>{BOT_ARCHIVE_DIR_LABEL}</span>
                      <Badge size="sm" variant="secondary">
                        {archiveEntries.length}
                      </Badge>
                    </Button>
                  </div>

                  {tab === "soul" ? (
                    <Badge size="sm" variant={soulBytes > maxSoulBytes ? "warning" : "secondary"}>
                      {`${formatByteCount(soulBytes)} / ${formatByteCount(maxSoulBytes)}`}
                    </Badge>
                  ) : tab === "memory" ? (
                    <Badge
                      size="sm"
                      variant={memoryBytes > maxMemoryBytes ? "warning" : "secondary"}
                    >
                      {`${formatByteCount(memoryBytes)} / ${formatByteCount(maxMemoryBytes)}`}
                    </Badge>
                  ) : null}
                </div>

                {tab === "soul" ? (
                  <div className="flex min-h-0 flex-1 flex-col gap-1.5 font-mono text-xs">
                    <Textarea
                      aria-label={gt`SOUL.md content`}
                      disabled={!canEdit}
                      rows={14}
                      value={soulDraft}
                      onChange={(event) => setSoulDraft(event.target.value)}
                    />
                  </div>
                ) : tab === "memory" ? (
                  <div className="flex min-h-0 flex-1 flex-col gap-1.5 font-mono text-xs">
                    <Textarea
                      aria-label={gt`MEMORY.md content`}
                      disabled={!canEdit}
                      rows={14}
                      value={memoryDraft}
                      onChange={(event) => setMemoryDraft(event.target.value)}
                    />
                  </div>
                ) : (
                  <div className="flex min-h-0 flex-1 flex-col gap-3">
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <Input
                          size="sm"
                          disabled={!canEdit}
                          placeholder={gt`New note filename (e.g. decisions.md)`}
                          value={newNoteName}
                          onChange={(event) => setNewNoteName(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && canEdit) {
                              event.preventDefault();
                              handleAddNote();
                            }
                          }}
                        />
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!canEdit || newNoteName.trim().length === 0}
                        onClick={handleAddNote}
                      >
                        <PlusIcon />
                        <T>Add</T>
                      </Button>
                    </div>

                    {archiveEntries.length === 0 ? (
                      <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                        <T>No archive notes yet. Add a note or run memory consolidation.</T>
                      </p>
                    ) : (
                      <div className="flex flex-col gap-2">
                        <div className="flex flex-wrap gap-1">
                          {archiveEntries.map(([relPath]) => (
                            <div key={relPath} className="inline-flex items-center gap-1">
                              <Button
                                type="button"
                                size="xs"
                                variant={selectedArchivePath === relPath ? "secondary" : "outline"}
                                onClick={() => setSelectedArchivePath(relPath)}
                              >
                                <FileTextIcon />
                                <span>{relPath}</span>
                              </Button>
                              <Button
                                type="button"
                                size="icon-micro"
                                variant="ghost-destructive"
                                disabled={!canEdit}
                                aria-label={gt`Delete ${{ file: relPath }}`}
                                onClick={() => handleDeleteNote(relPath)}
                              >
                                <Trash2Icon />
                              </Button>
                            </div>
                          ))}
                        </div>
                        {selectedArchivePath !== null &&
                        Object.hasOwn(archiveDrafts, selectedArchivePath) ? (
                          <div className="font-mono text-xs">
                            <Textarea
                              aria-label={selectedArchivePath}
                              disabled={!canEdit}
                              rows={10}
                              value={archiveDrafts[selectedArchivePath] ?? ""}
                              onChange={(event) => {
                                const nextValue = event.target.value;
                                setArchiveDrafts((prev) => ({
                                  ...prev,
                                  [selectedArchivePath]: nextValue,
                                }));
                              }}
                            />
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </DialogPanel>

        <DialogFooter>
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canConsolidate || loading || consolidating || bot === null}
              onClick={() => void handleConsolidate()}
            >
              {consolidating ? <Spinner /> : <LayersIcon />}
              <T>Consolidate memory</T>
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => props.onOpenChange(false)}
              >
                <T context="button, closes the drawer">Close</T>
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!canEdit || !dirty || saving || bot === null}
                onClick={() => void handleSave()}
              >
                {saving ? <Spinner /> : null}
                <T context="button, saves bot files">Save</T>
              </Button>
            </div>
          </div>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
