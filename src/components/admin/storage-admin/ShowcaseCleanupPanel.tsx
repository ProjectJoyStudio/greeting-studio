import { useState } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Lang } from "@/lib/i18n/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getShowcaseCleanupPanel, saveShowcaseCleanup } from "@/lib/showcase/cleanup-panel.functions";
import { scT } from "./showcase-cleanup-i18n";

const route = getRouteApi("/admin/platform-settings");
const PAGE = 20;
const bytes = (n: number) => n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`;

/** Read-only list plus the owner's switch and retention period; deletion itself stays with the verified cleanup. */
export function ShowcaseCleanupPanel({ lang }: { lang: Lang }) {
  const t = scT(lang);
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const page = Math.max(1, Math.min(100000, Math.floor(search.showcaseFilesPage ?? 1)));
  const load = useServerFn(getShowcaseCleanupPanel);
  const save = useServerFn(saveShowcaseCleanup);
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["showcase-cleanup-panel", page], queryFn: () => load({ data: { page } }), gcTime: 0, retry: false });
  const [enabledDraft, setEnabled] = useState<boolean | null>(null);
  const [daysDraft, setDays] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saved, setSaved] = useState(false);
  const mutation = useMutation({
    mutationFn: (input: { enabled: boolean; retentionDays: number | null }) => save({ data: input }),
    onSuccess: async () => { setEnabled(null); setDays(null); setSaved(true); await qc.invalidateQueries({ queryKey: ["showcase-cleanup-panel"] }); },
  });
  const date = (value: string | null) => value ? new Date(value).toLocaleString(lang) : null;

  if (query.isPending) return <div className="rounded-xl border border-border/60 bg-background p-4 text-sm">{t("loading")}</div>;
  if (query.isError) return <div className="rounded-xl border border-border/60 bg-background p-4 text-sm text-destructive" role="alert">{t("loadError")}</div>;
  const data = query.data;
  const enabled = enabledDraft ?? data.enabled;
  const daysText = daysDraft ?? (data.retentionDays === null ? "" : String(data.retentionDays));
  const days = daysText.trim() === "" ? null : Number(daysText);
  const daysValid = days === null || (Number.isInteger(days) && days >= 1 && days <= 3650);
  const needsRetention = enabled && days === null;
  const dirty = enabled !== data.enabled || days !== data.retentionDays;
  const submit = () => { setSaved(false); setConfirming(false); mutation.mutate({ enabled, retentionDays: days }); };

  return <div className="min-w-0 space-y-3 rounded-xl border border-border/60 bg-background p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{t("title")}</h3>
      <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${data.enabled ? "border-primary/40 bg-primary/10 text-primary" : "border-border bg-muted text-muted-foreground"}`}>{t(data.enabled ? "enabledOn" : "enabledOff")}</span>
    </div>
    <p className="text-xs text-muted-foreground">{t("sub")}</p>
    <div className="grid items-end gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto]">
      <label className="block text-xs">{t("retention")}<Input type="number" inputMode="numeric" min={1} max={3650} step={1} value={daysText} disabled={mutation.isPending} aria-invalid={!daysValid} onChange={(event) => { setSaved(false); setDays(event.target.value); }} /></label>
      <label className="flex min-h-10 min-w-0 items-center gap-2"><input type="checkbox" className="size-4 shrink-0" checked={enabled} disabled={mutation.isPending} onChange={(event) => { setSaved(false); setEnabled(event.target.checked); }} /><span className="min-w-0 break-words">{t("switch")}</span></label>
      <Button size="sm" disabled={mutation.isPending || !dirty || !daysValid || needsRetention} onClick={() => { if (enabled && !data.enabled) setConfirming(true); else submit(); }}>{t("save")}</Button>
    </div>
    <p className="text-xs text-muted-foreground">{t("retentionHint")}</p>
    {!daysValid && <p className="text-xs text-destructive" role="alert">{t("retentionInvalid")}</p>}
    {daysValid && needsRetention && <p className="text-xs text-destructive" role="alert">{t("retentionNeeded")}</p>}
    {mutation.isError && <p className="text-xs text-destructive" role="alert">{t("saveError")}</p>}
    {saved && !dirty && <p className="text-xs" role="status">{t("saved")}</p>}

    <p className="text-xs font-medium">{t("total")}: {data.total}</p>
    {!data.files.length ? <p className="text-xs text-muted-foreground">{t("empty")}</p> : <ul className="divide-y divide-border/60 rounded-lg border border-border/60">
      {data.files.map((file) => <li key={file.id} className="grid min-w-0 gap-x-4 gap-y-1 p-2 text-xs sm:grid-cols-2 xl:grid-cols-[minmax(0,1.2fr)_5.5rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,0.9fr)]">
        <span className="min-w-0 break-words"><span className="text-muted-foreground">{t("file")}: </span>{t(file.role)} · {file.contentType ?? t("unknownType")} · {t(`r_${file.reason}`)}</span>
        <span><span className="text-muted-foreground xl:sr-only">{t("size")}: </span>{file.sizeBytes === null ? t("noSize") : bytes(file.sizeBytes)}</span>
        <span className="min-w-0 break-words"><span className="text-muted-foreground">{t("retired")}: </span>{date(file.retiredAt)}</span>
        <span className="min-w-0 break-words"><span className="text-muted-foreground">{t("scheduled")}: </span>{date(file.purgeAfter) ?? t("noDate")}</span>
        <span className="min-w-0 break-words"><span className="text-muted-foreground xl:sr-only">{t("protection")}: </span>{t(`p_${file.protection}`)}</span>
        <span className="min-w-0 break-words"><span className="text-muted-foreground">{t("status")}: </span>{t(file.cleanupStatus ? `s_${file.cleanupStatus}` : "s_unknown")}</span>
      </li>)}
    </ul>}
    {data.total > PAGE && <div className="flex items-center gap-3">
      <Button size="sm" variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => void navigate({ to: ".", search: (prev) => ({ ...prev, showcaseFilesPage: page - 1 }), replace: true })}>{t("previous")}</Button>
      <span>{page}</span>
      <Button size="sm" variant="outline" disabled={page * PAGE >= data.total || query.isFetching} onClick={() => void navigate({ to: ".", search: (prev) => ({ ...prev, showcaseFilesPage: page + 1 }), replace: true })}>{t("next")}</Button>
    </div>}
    {confirming && <Dialog open onOpenChange={setConfirming}><DialogContent>
      <DialogHeader><DialogTitle>{t("confirmTitle")}</DialogTitle><DialogDescription>{t("confirmText")}</DialogDescription></DialogHeader>
      <DialogFooter><Button variant="outline" onClick={() => setConfirming(false)}>{t("cancel")}</Button><Button onClick={submit}>{t("confirm")}</Button></DialogFooter>
    </DialogContent></Dialog>}
  </div>;
}
