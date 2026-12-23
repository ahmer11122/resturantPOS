"use client";

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  DatabaseBackup,
  Download,
  FileUp,
  HardDrive,
  KeyRound,
  Loader2,
  RefreshCw,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { apiGet, apiPost } from "@/lib/api-client";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

interface BackupSnapshotItem {
  filename: string;
  sizeBytes: number;
  createdAt: number;
}

interface RestoreResponse {
  restoredFrom: string;
  preRestoreBackup: string;
  integrity: string;
  branchCount: number;
  tablesCount: number;
}

type RestoreTab = "snapshots" | "upload";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatStamp(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function RestoreBackupDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<RestoreTab>("snapshots");
  const [selectedFile, setSelectedFile] = useState<string>("");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [managerPin, setManagerPin] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const backupsQuery = useQuery({
    queryKey: ["system", "backups"],
    queryFn: () => apiGet<{ backups: BackupSnapshotItem[] }>("/api/system/backups"),
    enabled: open,
    staleTime: 10_000,
  });

  const backups = backupsQuery.data?.backups ?? [];
  const hasSource = tab === "snapshots" ? Boolean(selectedFile) : Boolean(uploadFile);
  const canSubmit = hasSource && managerPin.trim().length > 0 && confirmText.trim() === "RESTORE" && !restoring;

  const resetForm = () => {
    setSelectedFile("");
    setUploadFile(null);
    setManagerPin("");
    setConfirmText("");
    setErrorMsg(null);
  };

  const handleRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setRestoring(true);
    setErrorMsg(null);

    try {
      let res: RestoreResponse;
      if (tab === "upload" && uploadFile) {
        const form = new FormData();
        form.append("file", uploadFile);
        form.append("managerPin", managerPin.trim());
        form.append("confirmText", confirmText.trim());
        res = await apiPost<RestoreResponse>("/api/system/restore", form);
      } else {
        res = await apiPost<RestoreResponse>("/api/system/restore", {
          filename: selectedFile,
          managerPin: managerPin.trim(),
          confirmText: confirmText.trim(),
        });
      }

      await queryClient.invalidateQueries();
      toast.success("Database restored", {
        description: `Restored from ${res.restoredFrom}. Pre-restore snapshot: ${res.preRestoreBackup}.`,
      });
      resetForm();
      onOpenChange(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Database restore failed.");
    } finally {
      setRestoring(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (restoring) return;
        if (!next) resetForm();
        onOpenChange(next);
      }}
    >
      <DialogContent className="gap-0 overflow-hidden rounded-[22px] p-0 sm:max-w-[540px]">
        <DialogHeader className="border-b px-5 pt-5 pb-4">
          <DialogTitle className="flex items-center gap-2 text-[17px] font-semibold tracking-[-0.015em]">
            <DatabaseBackup className="size-[18px] text-[#ea580c]" />
            Restore database backup
          </DialogTitle>
          <DialogDescription className="text-[12.5px]">
            A verified pre-restore snapshot is taken automatically before replacing the live database.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleRestore(e)} className="space-y-4 px-5 py-4">
          {/* Warning banner */}
          <div className="flex items-start gap-2.5 rounded-[14px] border border-amber-300/60 bg-amber-50/90 px-3.5 py-2.5 text-[12px] leading-relaxed text-amber-900 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-100">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <p>
              Restoring replaces all orders, bills, inventory, staff and settings with the selected snapshot. Connected tills will temporarily see a restoring state and refresh automatically.
            </p>
          </div>

          {/* Mode tabs */}
          <div className="inline-flex w-full rounded-[12px] border bg-muted/40 p-1" role="tablist">
            {(
              [
                { id: "snapshots", label: "Server snapshots", icon: HardDrive },
                { id: "upload", label: "Upload .db file", icon: FileUp },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => {
                  setTab(item.id);
                  setErrorMsg(null);
                }}
                className={cn(
                  "flex flex-1 items-center justify-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[12.5px] font-semibold transition-[color,background-color,box-shadow] duration-150 ease-[var(--ease-out)]",
                  tab === item.id
                    ? "bg-background text-foreground shadow-[0_1px_2px_rgba(28,25,23,0.12)]"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <item.icon className="size-3.5" />
                {item.label}
              </button>
            ))}
          </div>

          {/* Snapshot list or Upload */}
          {tab === "snapshots" ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-muted-foreground">
                  Choose a verified snapshot on this server
                </span>
                <button
                  type="button"
                  onClick={() => void backupsQuery.refetch()}
                  className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-muted-foreground transition-colors hover:text-foreground"
                >
                  <RefreshCw className={cn("size-3", backupsQuery.isFetching && "animate-spin")} />
                  Refresh
                </button>
              </div>
              <div className="max-h-[210px] overflow-y-auto rounded-[14px] border bg-card [scrollbar-width:thin]">
                {backupsQuery.isLoading ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-[12.5px] text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" />
                    Loading snapshots…
                  </div>
                ) : backupsQuery.isError ? (
                  <p className="px-4 py-6 text-center text-[12.5px] text-destructive">
                    {backupsQuery.error instanceof Error
                      ? backupsQuery.error.message
                      : "Could not list backup snapshots."}
                  </p>
                ) : backups.length === 0 ? (
                  <p className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">
                    No backup snapshots found on this server yet.
                  </p>
                ) : (
                  <ul className="divide-y">
                    {backups.map((b) => {
                      const active = selectedFile === b.filename;
                      return (
                        <li key={b.filename} className="flex items-center gap-2 px-3 py-2.5">
                          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                            <input
                              type="radio"
                              name="backup-snapshot"
                              value={b.filename}
                              checked={active}
                              onChange={() => {
                                setSelectedFile(b.filename);
                                setErrorMsg(null);
                              }}
                              className="accent-[#ea580c]"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[12.5px] font-semibold text-foreground">
                                {b.filename}
                              </span>
                              <span className="block text-[11.5px] text-muted-foreground tabular-nums">
                                {formatStamp(b.createdAt)} · {formatBytes(b.sizeBytes)}
                              </span>
                            </span>
                          </label>
                          <a
                            href={`/api/system/backups/${encodeURIComponent(b.filename)}`}
                            download={b.filename}
                            aria-label={`Download ${b.filename}`}
                            title="Download snapshot"
                            className="grid size-8 shrink-0 place-items-center rounded-full border text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted hover:text-foreground active:scale-[0.95]"
                          >
                            <Download className="size-3.5" />
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full flex-col items-center justify-center gap-1.5 rounded-[14px] border border-dashed bg-muted/25 px-4 py-7 text-center transition-[border-color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 hover:bg-muted/40 active:scale-[0.99]"
              >
                <FileUp className="size-5 text-muted-foreground" />
                <span className="text-[13px] font-semibold text-foreground">
                  {uploadFile ? uploadFile.name : "Select a SQLite .db backup file"}
                </span>
                <span className="text-[11.5px] text-muted-foreground tabular-nums">
                  {uploadFile
                    ? `${formatBytes(uploadFile.size)} · Click to change`
                    : "Verified for integrity & core tables before replacing the live DB"}
                </span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".db,application/x-sqlite3,application/octet-stream"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  if (file && !file.name.toLowerCase().endsWith(".db")) {
                    setErrorMsg("Please select a .db SQLite backup file.");
                    setUploadFile(null);
                  } else {
                    setErrorMsg(null);
                    setUploadFile(file);
                  }
                  e.target.value = "";
                }}
              />
            </div>
          )}

          {/* Auth + Confirmation */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="restore-pin" className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                <KeyRound className="size-3.5" />
                Manager PIN
              </label>
              <Input
                id="restore-pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                value={managerPin}
                onChange={(e) => setManagerPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="Enter manager PIN"
                className="h-9 rounded-[10px] text-[13.5px] tracking-widest tabular-nums"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="restore-confirm" className="text-[12px] font-medium text-muted-foreground">
                Type <span className="font-semibold text-foreground">RESTORE</span> to confirm
              </label>
              <Input
                id="restore-confirm"
                type="text"
                autoComplete="off"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value.toUpperCase())}
                placeholder="RESTORE"
                className="h-9 rounded-[10px] text-[13.5px] font-semibold tracking-wide"
              />
            </div>
          </div>

          {errorMsg && (
            <p role="alert" className="rounded-[10px] bg-destructive/10 px-3 py-2 text-[12.5px] font-medium text-destructive">
              {errorMsg}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 border-t pt-3.5">
            <button
              type="button"
              disabled={restoring}
              onClick={() => onOpenChange(false)}
              className="h-9 rounded-full border px-4 text-[13px] font-semibold transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-destructive px-5 text-[13px] font-semibold text-white transition-[opacity,transform] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45"
            >
              {restoring && <Loader2 className="size-3.5 animate-spin" />}
              {restoring ? "Restoring…" : "Restore database"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
