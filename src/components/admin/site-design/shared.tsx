// Small pieces shared by the tabs of the Website Design Studio.
import type { ReactNode } from "react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { StorageState } from "@/lib/site-design/model";

export type T = (key: string) => string;

export const card = "rounded-2xl border border-border/60 bg-card p-5";
export const field = "w-full rounded-md border border-border/60 bg-background px-3 py-2 text-sm outline-hidden focus:border-primary/60";
export const button = "inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted/50 disabled:opacity-50";
export const primary = "inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-50";
export const danger = "inline-flex items-center gap-1.5 rounded-md border border-destructive/50 bg-background px-2.5 py-1.5 text-xs font-medium text-destructive transition hover:bg-destructive/10 disabled:opacity-50";
export const label = "block text-xs font-medium text-foreground";
export const hint = "text-xs text-muted-foreground";
export const badge = "inline-flex items-center rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-foreground";

/** A checkered backdrop, so transparent parts of a picture are visible as transparent. */
export const checkered = {
  backgroundImage: "linear-gradient(45deg, #d4d4d8 25%, transparent 25%), linear-gradient(-45deg, #d4d4d8 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #d4d4d8 75%), linear-gradient(-45deg, transparent 75%, #d4d4d8 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
  backgroundColor: "#fafafa",
} as const;

export const fill = (text: string, vars: Record<string, string | number>): string =>
  Object.entries(vars).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text);

export const errorText = (t: T, code: string): string => {
  const text = t(`err_${code}`);
  return text === `err_${code}` ? t("err_unavailable") : text;
};

export function fileSize(bytes: number | null): string {
  if (bytes === null) return "—";
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  return btoa(binary);
}

export const tagsOf = (text: string): string[] => [...new Set(text.split(",").map((v) => v.trim().toLowerCase()).filter(Boolean))].slice(0, 12);

/** What the placement records say; nothing is asked from the providers when this is shown. */
export function StorageBadges({ t, storage }: { t: T; storage: StorageState }) {
  return (
    <span className="flex flex-wrap gap-1">
      <span className={badge}>R2: {t(`st_primary_${storage.primary}`)}</span>
      <span className={badge}>B2: {t(`st_backup_${storage.backup}`)}</span>
    </span>
  );
}

export function Confirm({ open, title, text, confirm, cancel, onConfirm, onClose, busy }: {
  open: boolean; title: string; text: ReactNode; confirm: string; cancel: string; onConfirm: () => void; onClose: () => void; busy?: boolean;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild><div className="space-y-2 text-sm text-muted-foreground">{text}</div></AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{cancel}</AlertDialogCancel>
          <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); onConfirm(); }}>{confirm}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
