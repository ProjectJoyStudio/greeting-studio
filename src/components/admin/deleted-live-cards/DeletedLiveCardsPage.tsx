import {LiveRetentionSettingsPanel} from "../user-live-cards/LiveRetentionSettingsPanel";
import {LiveLifecycleDetails,LiveStorageFiles} from "../user-live-cards/LiveLifecycleDetails";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, RotateCcw, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { ManualPurgeDialog, useManualPurgeMessages } from "@/components/admin/cleanup/ManualPurgeDialog";

import { useI18n } from "@/lib/i18n";
import { liveAdminText } from "@/components/admin/user-live-cards/i18n";
import {
  listDeletedLiveCards,
  purgeDeletedLiveCard,
  restoreDeletedLiveCard,
  restoreDeletedLiveDraft,
  type DeletedLiveCardRow,
} from "@/lib/admin/deleted-live-cards.functions";


/** Recycle bin for source images discarded in the Live Greeting Cards section. */
export function DeletedLiveCardsPage() {
  const { t, lang } = useI18n();
  const queryClient = useQueryClient();
  const fetchRows = useServerFn(listDeletedLiveCards);
  const restore = useServerFn(restoreDeletedLiveCard);
  const purge = useServerFn(purgeDeletedLiveCard);
  const restoreDraft = useServerFn(restoreDeletedLiveDraft);
  const ta = liveAdminText(lang);

  const [preview, setPreview] = useState<DeletedLiveCardRow | null>(null);
  const [confirmPurge, setConfirmPurge] = useState<DeletedLiveCardRow | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["admin-deleted-live-cards"],
    queryFn: () => fetchRows({ data: undefined }),
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["admin-deleted-live-cards"] });

  const restoreM = useMutation({
    mutationFn: async (row: DeletedLiveCardRow): Promise<{ draft: boolean; code: string | null }> => {
      if (row.kind !== "photos") {
        await restore({ data: { cardId: row.id } });
        return { draft: false, code: null };
      }
      const result = await restoreDraft({ data: { userId: row.user_id, sessionKey: row.session_key ?? "" } });
      return { draft: true, code: result.ok ? null : result.code };
    },
    onSuccess: (result) => {
      if (result.code) {
        toast.error(ta(`e_${result.code}`));
        invalidate();
        return;
      }
      toast.success(t(result.draft ? "dlc_draft_restored" : "dlc_restored"));
      setPreview(null);
      invalidate();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Error"),
  });

  const mp = useManualPurgeMessages();
  const purgeM = useMutation({
    mutationFn: (v: { id: string; confirm: string; allowBeforeRetention: boolean }) =>
      purge({ data: { cardId: v.id, confirm: v.confirm, allowBeforeRetention: v.allowBeforeRetention } }),
    onSuccess: (r) => {
      if (mp.report(r)) setPreview(null);
      setConfirmPurge(null);
      invalidate();
    },
    onError: (e) => mp.error(e),
  });

  const rows = data ?? [];
  const fmtDate = (v: string | null) => (v ? new Date(v).toLocaleString(lang) : "—");

  return (
    <div>
      <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground">{t("dlc_title")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t("dlc_sub")}</p>

      <div className="mt-6"><LiveRetentionSettingsPanel /></div>

      {isLoading ? (
        <div className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("dc_loading")}
        </div>
      ) : rows.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-border/60 bg-card/70 p-8 text-center text-sm text-muted-foreground">
          {t("dlc_empty")}
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-2xl border border-border/60 bg-card/70">
          <table className="w-full min-w-[860px] text-left text-xs">
            <thead className="border-b border-border/60 text-muted-foreground">
              <tr>
                <th className="p-3">#</th>
                <th className="p-3">{t("dc_user")}</th>
                <th className="p-3">{t("dlc_prompt")}</th>
                <th className="p-3">{t("dc_created")}</th>
                <th className="p-3">{t("dc_deleted")}</th>
                <th className="p-3">{t("dc_purge_on")}</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-border/40 last:border-0">
                  <td className="p-3">
                    <button
                      type="button"
                      onClick={() => setPreview(row)}
                      className="block h-14 w-14 overflow-hidden rounded-md border border-border/60 bg-muted"
                    >
                      {row.image_url ? (
                        <img src={row.image_url} alt={row.kind === "photos" ? ta("d_photos") : row.prompt} className="h-full w-full object-cover" />
                      ) : null}
                    </button>
                  </td>
                  <td className="p-3 text-muted-foreground">{row.user_email ?? row.user_id}</td>
                  <td className="p-3 max-w-[280px] truncate text-muted-foreground">{row.kind === "photos" ? t("dlc_draft").replace("{n}", String(row.photos.length)) : row.prompt || "—"}</td>
                  <td className="p-3 text-muted-foreground">{fmtDate(row.created_at)}</td>
                  <td className="p-3 text-muted-foreground">{fmtDate(row.deleted_at)}</td>
                  <td className="p-3 text-muted-foreground">{fmtDate(row.lifecycle?.recoveryDeadline ?? row.purge_after)}<br />{row.lifecycle?.status} · {row.lifecycle?.physicalDeletion}</td>
                  <td className="p-3">
                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => restoreM.mutate(row)}
                        disabled={restoreM.isPending || row.lifecycle?.status === "purging" || row.lifecycle?.status === "physically_deleted"}
                        className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 font-medium text-primary-foreground disabled:opacity-60"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> {t("dc_restore")}
                      </button>
                      {row.kind !== "photos" && (
                      <button
                        type="button"
                        onClick={() => setConfirmPurge(row)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-destructive/40 px-3 py-1.5 text-destructive hover:bg-destructive/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> {t("dc_purge")}
                      </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-5 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-2xl border border-border/60 bg-card p-5 shadow-xl">
            <div className="mb-4 flex items-start justify-between gap-4">
              <h3 className="font-[Fraunces] text-lg font-semibold text-foreground">{t("dlc_title")}</h3>
              <button
                type="button"
                onClick={() => setPreview(null)}
                aria-label={t("dc_close")}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-border/60 hover:bg-secondary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {preview.kind === "photos" ? (
              <ul className="mb-4 grid max-h-[50vh] gap-3 overflow-y-auto sm:grid-cols-3">
                {preview.photos.map((photo) => (
                  <li key={photo.id} className="rounded-lg border border-border/60 p-2 text-xs text-muted-foreground">
                    {photo.url ? (
                      <img src={photo.url} alt={ta("d_photos")} loading="lazy" className="h-32 w-full rounded-md object-contain" />
                    ) : (
                      <p className="flex h-32 items-center justify-center text-center">{ta("d_no_file")}</p>
                    )}
                    <p className="mt-2">{ta("d_photo_faces", { n: photo.faces })}</p>
                    {!photo.active && <p>{ta("d_photo_removed")}</p>}
                  </li>
                ))}
              </ul>
            ) : preview.image_url && (
              <img src={preview.image_url} alt={preview.prompt} className="mb-4 w-full max-h-[50vh] rounded-xl object-contain" />
            )}
            <dl className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
              <div><dt className="font-medium text-foreground">{t("dc_user")}</dt><dd>{preview.user_email ?? preview.user_id}</dd></div>
              <div><dt className="font-medium text-foreground">{t("dlc_prompt")}</dt><dd>{preview.kind === "photos" ? t("dlc_draft").replace("{n}", String(preview.photos.length)) : preview.prompt || "—"}</dd></div>
              <div><dt className="font-medium text-foreground">{t("dc_created")}</dt><dd>{fmtDate(preview.created_at)}</dd></div>
              <div><dt className="font-medium text-foreground">{t("dc_purge_on")}</dt><dd>{fmtDate(preview.purge_after)}</dd></div>
            </dl>
            <LiveLifecycleDetails value={preview.lifecycle} />
            <LiveStorageFiles files={preview.storage_files} />
          </div>
        </div>
      )}

      {confirmPurge && (
        <ManualPurgeDialog
          purgeAfter={confirmPurge.purge_after}
          allowEarly={true}
          pending={purgeM.isPending}
          onCancel={() => setConfirmPurge(null)}
          onConfirm={(input) => purgeM.mutate({ id: confirmPurge.id, ...input })}
        />
      )}
    </div>
  );
}
