import { RecoveryInfo, recoveryTimeLeft, recoveryVerdict } from "./RecoveryInfo";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, RefreshCw, RotateCcw, Search, ShieldCheck, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { resolvePvgOperation } from "@/lib/admin/pvg-operations.functions";
import {
  getUserPvgProject,
  loadMyPvgRights,
  loadPvgGrants,
  restoreUserPvgProject,
  searchUserPvgProjects,
  setPvgGrantState,
  trashUserPvgProject,
} from "@/lib/admin/pvg-projects/projects.functions";
import {
  PVG_PAGE_SIZE,
  PVG_PERMISSIONS,
  PVG_SEARCH_FIELDS,
  PVG_STAGES,
  mayPvg,
  pvgBackupState,
  pvgErrorCode,
  type PvgFile,
  type PvgFilm,
  type PvgGrantRow,
  type PvgPermission,
  type PvgProjectDetails,
  type PvgProjectRow,
  type PvgRights,
  type PvgSearchField,
  type PvgStageFilter,
} from "@/lib/admin/pvg-projects/model";
import { hasPvgAdminText, pvgAdminText } from "./i18n";
import { PermanentDeleteDialog } from "./PermanentDeleteDialog";

type T = ReturnType<typeof pvgAdminText>;
type StageChoice = PvgStageFilter | "";
interface Applied { field: PvgSearchField; value: string; stage: StageChoice; page: number }

const card = "rounded-2xl border border-border/60 bg-card p-5";
const pill = "inline-flex items-center gap-1.5 rounded-full border border-border/60 px-3 py-1.5 text-xs font-medium hover:bg-secondary disabled:opacity-50";
const field = "rounded-lg border border-border/60 bg-background px-3 py-2 text-sm";

/** Administration workspace for every customer's Personal Video Greetings. */
export function UserVideoGreetingsPage() {
  const { lang } = useI18n();
  const t = pvgAdminText(lang);
  const loadRights = useServerFn(loadMyPvgRights);
  const rightsQuery = useQuery({ queryKey: ["admin-pvg-rights"], queryFn: () => loadRights(), retry: false });
  const rights = rightsQuery.data;

  return (
    <div>
      <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground">{t("title")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t("sub")}</p>
      {rightsQuery.isPending ? (
        <p role="status" className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
        </p>
      ) : !rights || !mayPvg(rights, "pvg_view") ? (
        <p role="alert" className={`${card} mt-6 text-sm text-muted-foreground`}>{t("no_access")}</p>
      ) : (
        <>
          <Projects rights={rights} t={t} />
          {rights.superAdmin && <Permissions t={t} />}
        </>
      )}
    </div>
  );
}

function Projects({ rights, t }: { rights: PvgRights; t: T }) {
  const { lang } = useI18n();
  const search = useServerFn(searchUserPvgProjects);
  const [by, setBy] = useState<PvgSearchField>("email");
  const [value, setValue] = useState("");
  const [applied, setApplied] = useState<Applied>({ field: "email", value: "", stage: "", page: 0 });
  const [open, setOpen] = useState<PvgProjectRow | null>(null);
  // Projects ticked for permanent removal; the server decides about each one again.
  const [selected, setSelected] = useState<string[]>([]);
  const [removing, setRemoving] = useState<string[] | null>(null);
  const qc = useQueryClient();
  const mayDelete = mayPvg(rights, "pvg_delete");
  // Only a project in the recycle bin whose files are kept in R2 with a B2 copy can be ticked.
  const selectable = (row: PvgProjectRow) => Boolean(row.deletedAt) && row.stage !== "removed" && row.routing === "r2";

  const query = useQuery({
    queryKey: ["admin-pvg-projects", applied],
    queryFn: async () => {
      const result = await search({
        data: { field: applied.value ? applied.field : null, value: applied.value, stage: applied.stage || null, page: applied.page },
      });
      // A refusal or a fault is an error state, never an empty list.
      if (!result.ok) throw new Error(result.code);
      return result;
    },
    placeholderData: keepPreviousData,
    retry: false,
  });

  const date = (v: string | null) => (v ? new Date(v).toLocaleString(lang) : "—");
  const pages = Math.max(1, Math.ceil((query.data?.total ?? 0) / PVG_PAGE_SIZE));
  const searching = Boolean(applied.value || applied.stage);

  return (
    <section className="mt-6">
      <form
        className={`${card} flex flex-wrap items-end gap-3`}
        onSubmit={(e) => {
          e.preventDefault();
          setApplied((a) => ({ ...a, field: by, value: value.trim(), page: 0 }));
        }}
      >
        <label className="grid gap-1 text-xs font-medium text-foreground">
          {t("search_by")}
          <select value={by} onChange={(e) => setBy(e.target.value as PvgSearchField)} className={field}>
            {PVG_SEARCH_FIELDS.map((f) => <option key={f} value={f}>{t(`f_${f}`)}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 flex-1 basis-56 gap-1 text-xs font-medium text-foreground">
          {t("search_value")}
          <input value={value} onChange={(e) => setValue(e.target.value)} className={`${field} w-full`} autoComplete="off" spellCheck={false} />
        </label>
        <label className="grid gap-1 text-xs font-medium text-foreground">
          {t("stage_filter")}
          <select
            value={applied.stage}
            onChange={(e) => setApplied((a) => ({ ...a, stage: e.target.value as StageChoice, page: 0 }))}
            className={field}
          >
            <option value="">{t("stage_all")}</option>
            <option value="unfinished">{t("stage_unfinished")}</option>
            {PVG_STAGES.map((s) => <option key={s} value={s}>{t(`stage_${s}`)}</option>)}
          </select>
        </label>
        <button type="submit" className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
          <Search className="h-4 w-4" /> {t("search")}
        </button>
        {searching && (
          <button
            type="button"
            className={pill}
            onClick={() => {
              setValue("");
              setApplied({ field: by, value: "", stage: "", page: 0 });
            }}
          >
            {t("reset")}
          </button>
        )}
      </form>

      {query.isPending ? (
        <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
        </p>
      ) : query.isError ? (
        <div role="alert" className="mt-4 space-y-2 rounded-2xl border border-destructive/40 bg-destructive/5 p-4">
          <p className="text-sm text-destructive">
            {pvgErrorCode(query.error.message) === "unavailable" ? t("load_error") : t(`e_${pvgErrorCode(query.error.message)}`)}
          </p>
          <button type="button" className={pill} onClick={() => void query.refetch()} disabled={query.isFetching}>
            {query.isFetching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} {t("retry")}
          </button>
        </div>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
            <p data-testid="pvg-projects-total">{t("total", { n: query.data.total })}</p>
            {query.data.total > PVG_PAGE_SIZE && (
              <div className="flex items-center gap-2">
                <button type="button" className={pill} disabled={applied.page === 0 || query.isFetching} onClick={() => setApplied((a) => ({ ...a, page: a.page - 1 }))}>
                  {t("prev")}
                </button>
                <span className="text-xs">{t("page", { a: applied.page + 1, b: pages })}</span>
                <button type="button" className={pill} disabled={applied.page + 1 >= pages || query.isFetching} onClick={() => setApplied((a) => ({ ...a, page: a.page + 1 }))}>
                  {t("next")}
                </button>
              </div>
            )}
          </div>
          {mayDelete && selected.length > 0 && (
            <div className={`${card} mt-3 flex flex-wrap items-center gap-3 text-xs`}>
              <p className="font-medium text-foreground" data-testid="pvg-selected-count">{t("sel_count", { n: selected.length })}</p>
              <button type="button" className={`${pill} border-destructive/40 text-destructive`} onClick={() => setRemoving(selected)}>
                <Trash2 className="h-3.5 w-3.5" /> {t("a_purge")}
              </button>
              <button type="button" className={pill} onClick={() => setSelected([])}>{t("sel_clear")}</button>
            </div>
          )}
          {query.data.rows.length === 0 ? (
            <p className={`${card} mt-3 text-center text-sm text-muted-foreground`}>{searching ? t("empty_search") : t("empty")}</p>
          ) : (
            <div className="mt-3 overflow-x-auto rounded-2xl border border-border/60 bg-card/70">
              <table className="w-full min-w-[1100px] text-left text-xs">
                <thead className="border-b border-border/60 text-muted-foreground">
                  <tr>
                    {mayDelete && <th className="p-3 font-medium">{t("c_select")}</th>}
                    {["c_user", "c_project", "c_dates", "c_stage", "c_delivery", "c_deadline", "c_recovery", "c_storage"].map((k) => (
                      <th key={k} className="p-3 font-medium">{t(k)}</th>
                    ))}
                    <th className="p-3" />
                  </tr>
                </thead>
                <tbody>
                  {query.data.rows.map((row) => {
                    const backup = pvgBackupState(row);
                    return (
                      <tr key={row.id} className="border-b border-border/40 align-top last:border-0">
                        {mayDelete && (
                          <td className="p-3">
                            <input
                              type="checkbox"
                              aria-label={`${t("c_select")}: ${row.id}`}
                              title={selectable(row) ? t("sel_eligible") : t("sel_ineligible")}
                              disabled={!selectable(row) || (!selected.includes(row.id) && selected.length >= PVG_PAGE_SIZE)}
                              checked={selected.includes(row.id)}
                              onChange={(e) => setSelected((s) => (e.target.checked ? [...s, row.id] : s.filter((id) => id !== row.id)))}
                            />
                          </td>
                        )}
                        <td className="max-w-[200px] p-3">
                          <p className="truncate text-foreground">{row.email ?? "—"}</p>
                          <p className="break-all text-muted-foreground">{row.userId}</p>
                        </td>
                        <td className="max-w-[170px] break-all p-3 text-foreground">{row.id}</td>
                        <td className="p-3 text-muted-foreground">
                          <p>{date(row.createdAt)}</p>
                          <p>{date(row.updatedAt)}</p>
                        </td>
                        <td className="p-3 text-muted-foreground">
                          <p className="text-foreground">{t(`stage_${row.stage}`)}</p>
                          {row.scenes > 0 && <p>{t("scenes_n", { r: row.scenesReady, f: row.scenesFailed })}</p>}
                          {row.films > 0 && <p>{t("films_n", { r: row.filmsReady, f: row.filmsFailed })}</p>}
                          {row.deletedAt && <p>{date(row.deletedAt)}</p>}
                        </td>
                        <td className="p-3 text-muted-foreground">{deliveryText(row, t, date)}</td>
                        <td className="p-3 text-muted-foreground">{deadlineText(row, t, date)}</td>
                        <td className="p-3 text-muted-foreground">
                          {row.recovery.kind === "active" ? "—" : (
                            <>
                              <p className={row.recovery.eligible ? "text-foreground" : "text-destructive"}>{recoveryVerdict(row.recovery, t)}</p>
                              <p>{recoveryTimeLeft(row.recovery, t)}</p>
                            </>
                          )}
                        </td>
                        <td className="p-3 text-muted-foreground">
                          <p className="text-foreground">{t(row.routing === "r2" ? "st_r2" : "st_legacy")}</p>
                          <p>{t("files_n", { n: row.files, m: row.filesRecorded })}</p>
                          <p className={backup === "failed" ? "text-destructive" : ""}>
                            {backup === "pending" ? t("b_pending", { n: row.b2Verified, m: row.r2Files }) : t(`b_${backup}`)}
                          </p>
                        </td>
                        <td className="p-3 text-right">
                          <button type="button" onClick={() => setOpen(row)} className="rounded-full bg-primary px-3 py-1.5 font-medium text-primary-foreground">
                            {t("open")}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {open && <ProjectDialog row={open} rights={rights} t={t} onClose={() => setOpen(null)} />}
      {removing && (
        <PermanentDeleteDialog
          projectIds={removing}
          t={t}
          date={date}
          onChanged={() => void qc.invalidateQueries({ queryKey: ["admin-pvg-projects"] })}
          onClose={() => {
            setRemoving(null);
            setSelected([]);
          }}
        />
      )}
    </section>
  );
}

type Dated = Pick<PvgProjectRow, "deliveredAt" | "firstDownloadAt" | "accessExpiresAt" | "deletedAt" | "purgeAfter" | "recovery">;

/** A download is stated only when one is recorded. */
function deliveryText(row: Dated, t: T, date: (v: string | null) => string): string {
  if (row.firstDownloadAt) return t("del_downloaded", { d: date(row.firstDownloadAt) });
  if (row.deliveredAt) return t("del_delivered", { d: date(row.deliveredAt) });
  return t("del_none");
}

function deadlineText(row: Dated, t: T, date: (v: string | null) => string): string {
  // A finished film: the retention deadline recorded at its first download.
  if (!row.deletedAt && row.recovery.kind === "downloaded") {
    return row.recovery.deadline ? `${t("rc_deadline")}: ${date(row.recovery.deadline)}` : `${t("rc_deadline")}: ${t("rc_no_deadline")}`;
  }
  if (row.deletedAt && row.purgeAfter) return t("dl_purge", { d: date(row.purgeAfter) });
  if (!row.deletedAt && row.accessExpiresAt) return t("dl_access", { d: date(row.accessExpiresAt) });
  return t("no_deadline");
}

function ProjectDialog({ row, rights, t, onClose }: { row: PvgProjectRow; rights: PvgRights; t: T; onClose: () => void }) {
  const { lang } = useI18n();
  const qc = useQueryClient();
  const load = useServerFn(getUserPvgProject);
  const restoreFn = useServerFn(restoreUserPvgProject);
  const resolveFn = useServerFn(resolvePvgOperation);
  const trashFn = useServerFn(trashUserPvgProject);
  const [ask, setAsk] = useState(false);
  const [askTrash, setAskTrash] = useState(false);
  const [purging, setPurging] = useState(false);
  const detailKey = ["admin-pvg-project", row.id];

  const query = useQuery({
    queryKey: detailKey,
    queryFn: async () => {
      const result = await load({ data: { projectId: row.id } });
      if (!result.ok) throw new Error(result.code);
      return result.project;
    },
    retry: false,
  });

  const refresh = () => {
    setAsk(false);
    setAskTrash(false);
    void qc.invalidateQueries({ queryKey: ["admin-pvg-projects"] });
    void qc.invalidateQueries({ queryKey: detailKey });
  };

  // Success is reported only from the server's confirmed answer.
  const restore = useMutation({
    mutationFn: async () => {
      const result = await restoreFn({ data: { projectId: row.id } });
      if (!result.ok) throw new Error(result.code);
      return result;
    },
    onSuccess: (r) => {
      toast.success(t("t_restored"));
      if (r.unconfirmedFiles > 0) toast.warning(t("t_unconfirmed", { n: r.unconfirmedFiles }));
      refresh();
    },
    onError: (e) => {
      toast.error(t(`e_${pvgErrorCode(e instanceof Error ? e.message : "")}`));
      refresh();
    },
  });
  const trash = useMutation({
    mutationFn: async () => {
      const result = await trashFn({ data: { projectId: row.id } });
      if (!result.ok) throw new Error(result.code);
      return result;
    },
    onSuccess: () => { toast.success(t("t_trashed")); refresh(); },
    onError: (e) => {
      toast.error(t(`e_${pvgErrorCode(e instanceof Error ? e.message : "")}`));
      refresh();
    },
  });
  const resolve = useMutation({
    mutationFn: async (v: { videoId: string; action: "recheck" | "confirm_failed" }) => {
      const result = await resolveFn({ data: v });
      if (!result.ok) throw new Error(result.error ?? "refused");
      return v.action;
    },
    onSuccess: (action) => { toast.success(t(action === "recheck" ? "t_rechecked" : "t_fail_done")); refresh(); },
    onError: () => { toast.error(t("t_refused")); refresh(); },
  });

  const project = query.data;
  const date = (v: string | null) => (v ? new Date(v).toLocaleString(lang) : "—");
  const stage = project ? (project.removed ? "removed" : project.deletedAt ? "deleted" : row.stage) : row.stage;
  const deleted = project ? Boolean(project.deletedAt) && !project.removed : row.stage === "deleted";
  // The button follows the server's rule; the server checks it again on restore.
  const recovery = project?.recovery ?? row.recovery;
  const canRestore = mayPvg(rights, "pvg_recover") && recovery.eligible;
  const removed = project ? project.removed : row.stage === "removed";
  // The server refuses a project that is busy; the buttons only mirror what it will accept.
  const canTrash = mayPvg(rights, "pvg_trash") && !deleted && !removed && Boolean(project);
  const mayPurge = mayPvg(rights, "pvg_delete") && deleted;
  // Permanent removal exists for R2 + B2 only; files in the earlier storage are never deleted.
  const canPurge = mayPurge && (project?.routing ?? row.routing) === "r2";
  // Resolving an unresolved film can refund credits, so it stays with full administrators.
  const mayResolve = rights.superAdmin || rights.role === "admin";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={t("d_title")}>
      <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-border/60 bg-card p-5 shadow-xl">
        <div className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <div className="min-w-0">
            <h3 className="font-[Fraunces] text-lg font-semibold text-foreground">{t("d_title")} · {t(`stage_${stage}`)}</h3>
            <p className="break-all text-xs text-muted-foreground">{row.id}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t("close")} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border/60 hover:bg-secondary">
            <X className="h-4 w-4" />
          </button>
        </div>

        {(canRestore || canTrash || mayPurge) && (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {canTrash && (
              <button type="button" className={`${pill} border-destructive/40 text-destructive`} onClick={() => { setAsk(false); setAskTrash(true); }}>
                <Trash2 className="h-3.5 w-3.5" /> {t("a_trash")}
              </button>
            )}
            {canRestore && (
              <button type="button" className={`${pill} border-primary/50 text-primary`} onClick={() => { setAskTrash(false); setAsk(true); }}>
                <RotateCcw className="h-3.5 w-3.5" /> {t("a_restore")}
              </button>
            )}
            {canPurge && (
              <button type="button" className={`${pill} border-destructive/40 text-destructive`} onClick={() => setPurging(true)}>
                <Trash2 className="h-3.5 w-3.5" /> {t("a_purge")}
              </button>
            )}
            {mayPurge && !canPurge && <p className="text-xs text-muted-foreground">{t("a_purge_legacy_note")}</p>}
          </div>
        )}
        {askTrash && (
          <div role="alertdialog" className="mb-4 rounded-xl border border-destructive/40 bg-background p-4 text-sm">
            <p className="text-foreground">{t("a_trash_q")}</p>
            <p className="mt-1 break-all text-xs text-muted-foreground">{row.id} · {row.email ?? row.userId}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={trash.isPending}
                onClick={() => trash.mutate()}
                className="inline-flex items-center gap-2 rounded-full bg-destructive px-4 py-1.5 text-xs font-medium text-destructive-foreground disabled:opacity-50"
              >
                {trash.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {t("a_trash")}
              </button>
              <button type="button" onClick={() => setAskTrash(false)} className={pill}>{t("cancel")}</button>
            </div>
          </div>
        )}
        {purging && (
          <PermanentDeleteDialog projectIds={[row.id]} t={t} date={date} onChanged={refresh} onClose={() => setPurging(false)} />
        )}
        {ask && (
          <div role="alertdialog" className="mb-4 rounded-xl border border-border/60 bg-background p-4 text-sm">
            <p className="text-foreground">{t(recovery.kind === "downloaded" ? "a_restore_q_downloaded" : "a_restore_q")}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={restore.isPending}
                onClick={() => restore.mutate()}
                className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
              >
                {restore.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {t("a_restore")}
              </button>
              <button type="button" onClick={() => setAsk(false)} className={pill}>{t("cancel")}</button>
            </div>
          </div>
        )}

        {query.isPending ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}</p>
        ) : query.isError || !project ? (
          <div role="alert" className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-4">
            <p className="text-sm text-destructive">{query.error && pvgErrorCode(query.error.message) !== "unavailable" ? t(`e_${pvgErrorCode(query.error.message)}`) : t("d_error")}</p>
            <button type="button" className={pill} onClick={() => void query.refetch()}><RotateCcw className="h-3.5 w-3.5" /> {t("retry")}</button>
          </div>
        ) : (
          <Details
            project={project}
            t={t}
            date={date}
            filmActions={(film) =>
              mayResolve && film.needsReview && film.status !== "ready" ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {film.status !== "failed" && (
                    <button type="button" className={pill} disabled={resolve.isPending} onClick={() => resolve.mutate({ videoId: film.id, action: "recheck" })}>
                      <RefreshCw className="h-3.5 w-3.5" /> {t("a_recheck")}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`${pill} border-destructive/40 text-destructive`}
                    disabled={resolve.isPending}
                    onClick={() => { if (window.confirm(t("a_fail_q"))) resolve.mutate({ videoId: film.id, action: "confirm_failed" }); }}
                  >
                    {t("a_fail")}
                  </button>
                </div>
              ) : null
            }
          />
        )}
      </div>
    </div>
  );
}

function Details({ project, t, date, filmActions }: {
  project: PvgProjectDetails; t: T; date: (v: string | null) => string; filmActions: (film: PvgFilm) => ReactNode;
}) {
  const state = (s: string | null) => (!s ? "—" : hasPvgAdminText(`s_${s}`) ? t(`s_${s}`) : s);
  const filesOf = (ownerId: string, ...categories: string[]) =>
    categories.map((c) => project.files.find((f) => f.ownerId === ownerId && f.category === c) ?? null);
  const voiceFiles = (ownerId: string) => project.files.filter((f) => f.ownerId === ownerId && f.kind === "audio");
  const label = (f: PvgFile) => (hasPvgAdminText(`cat_${f.category}`) ? t(`cat_${f.category}`) : f.category);
  const hasVoice = project.voiceovers.length + project.recordings.length + project.speechChecks.length > 0
    || project.people.some((p) => voiceFiles(p.id).length > 0);

  return (
    <div className="space-y-5 text-xs">
      <dl className="grid gap-3 text-muted-foreground sm:grid-cols-2">
        <Item label={t("c_user")} value={project.email ?? "—"} />
        <Item label={t("f_user")} value={project.userId} />
        <Item label={t("d_recipient")} value={project.recipientName ?? "—"} />
        <Item label={t("d_occasion")} value={project.occasion ?? "—"} />
        <Item label={t("c_dates")} value={`${date(project.createdAt)} / ${date(project.updatedAt)}`} />
        <Item label={t("d_duration")} value={project.durationSeconds !== null ? t("seconds", { n: project.durationSeconds }) : "—"} />
        <Item label={t("c_delivery")} value={deliveryText(project, t, date)} />
        <Item label={t("c_deadline")} value={deadlineText(project, t, date)} />
        <Item label={t("c_storage")} value={t(project.routing === "r2" ? "st_r2" : "st_legacy")} />
        <Item label={t("d_status_raw")} value={project.status || "—"} />
        {project.deletedAt && <Item label={t("d_deleted")} value={date(project.deletedAt)} />}
        {project.restoredAt && <Item label={t("d_restored")} value={date(project.restoredAt)} />}
        {project.cleanupStatus && <Item label={t("d_removal")} value={`${project.cleanupStatus}${project.cleanupError ? ` · ${project.cleanupError}` : ""}`} />}
      </dl>
      <div className="rounded-xl border border-border/60 p-3">
        <p className="mb-2 font-medium text-foreground">{t("rc_title")}</p>
        <RecoveryInfo projectId={project.id} userId={project.userId} recovery={project.recovery} t={t} date={date} />
      </div>
      {project.deferredRemovals > 0 && <p className="text-muted-foreground">{t("d_deferred", { n: project.deferredRemovals })}</p>}
      {project.sceneDescription && <Text label={t("d_scene_text")} value={project.sceneDescription} />}
      {project.greetingText && <Text label={t("d_greeting")} value={project.greetingText} />}
      {!project.mediaAllowed && <p className="rounded-lg border border-border/60 p-3 text-muted-foreground">{t("d_no_media")}</p>}

      <Section title={t("d_people")} empty={project.people.length === 0} t={t}>
        <ul className="grid gap-3 sm:grid-cols-2">
          {project.people.map((person) => {
            const [optimized, original] = filesOf(person.id, "optimized_photo", "uploaded_photo");
            return (
              <li key={person.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-xl border border-border/60 p-3">
                <Thumb file={optimized ?? original} empty={t("d_no_file")} />
                <div className="min-w-0 text-muted-foreground">
                  <p className="truncate text-foreground">{person.name ?? "—"}{person.role ? ` · ${person.role}` : ""}</p>
                  <p className="break-all">{person.id}</p>
                  {person.voiceName && <p>{t("d_voice")}: {person.voiceName}{person.voiceSource ? ` · ${person.voiceSource}` : ""}</p>}
                  {person.extraPhotos > 0 && <p>{t("d_extra", { n: person.extraPhotos })}</p>}
                  {original?.url && optimized?.url && (
                    <a href={original.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">{t("cat_uploaded_photo")}</a>
                  )}
                  {person.partText && <p className="mt-1 line-clamp-3">{person.partText}</p>}
                  {voiceFiles(person.id).map((f) => <Audio key={f.key} file={f} label={label(f)} empty={t("d_no_file")} />)}
                </div>
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title={t("d_scenes")} empty={project.scenes.length === 0} t={t}>
        <ul className="grid gap-3 sm:grid-cols-2">
          {project.scenes.map((scene) => {
            const [image] = filesOf(scene.id, "start_scene");
            return (
              <li key={scene.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-xl border border-border/60 p-3">
                <Thumb file={image ?? null} empty={t("d_no_file")} />
                <div className="min-w-0 text-muted-foreground">
                  <p className="text-foreground">{state(scene.status)}{scene.selected ? ` · ${t("d_selected")}` : ""}</p>
                  <p className="break-all">{scene.id}</p>
                  <p>{t("d_created")}: {date(scene.createdAt)}</p>
                  {scene.completedAt && <p>{t("d_completed")}: {date(scene.completedAt)}</p>}
                  {scene.status !== "ready" && scene.status !== "failed" && scene.waitDeadline && <p>{t("d_waiting", { d: date(scene.waitDeadline) })}</p>}
                  {(scene.generatorKey || scene.generatorModel) && <p>{t("d_engine")}: {[scene.generatorKey, scene.generatorModel].filter(Boolean).join(" · ")}</p>}
                  {scene.errorCode && <p className="text-destructive">{t("d_failure")}: {scene.errorCode}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title={t("d_films")} empty={project.films.length === 0} t={t}>
        <ul className="space-y-3">
          {project.films.map((film) => {
            const [plain, mixed, sound] = filesOf(film.id, "final_video", "mixed_final", "film_sound");
            return (
              <li key={film.id} className="rounded-xl border border-border/60 p-3 text-muted-foreground">
                <p className="text-foreground">
                  {state(film.status)}
                  {film.delivered ? ` · ${t("d_delivered_film")}` : film.selected ? ` · ${t("d_selected")}` : ""}
                  {film.durationSeconds !== null && ` · ${t("seconds", { n: film.durationSeconds })}`}
                </p>
                <p className="break-all">{film.id}</p>
                <p>{t("d_created")}: {date(film.createdAt)}{film.completedAt ? ` · ${t("d_completed")}: ${date(film.completedAt)}` : ""}</p>
                {(film.engine || film.engineModel || film.lipsyncEngine) && <p>{t("d_engine")}: {[film.engine, film.engineModel, film.lipsyncEngine].filter(Boolean).join(" · ")}</p>}
                {film.submissionState && <p>{t("d_sent")}: {state(film.submissionState)}</p>}
                {film.providerOperation && <p className="break-all">{t("d_operation")}: {film.providerOperation}</p>}
                {(film.reconcileAttempts > 0 || film.callbackCount > 0) && (
                  <p>{t("d_reconcile", { n: film.reconcileAttempts, d: date(film.lastReconcileAt), c: film.callbackCount })}</p>
                )}
                {film.needsReview && <p className="font-medium text-foreground">{t("stage_review")}{film.reviewReason ? ` · ${film.reviewReason}` : ""}</p>}
                {(film.errorCode || film.lastReconcileError) && <p className="text-destructive">{t("d_failure")}: {[film.errorCode, film.lastReconcileError].filter(Boolean).join(" · ")}</p>}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Video label={t("d_without_music")} file={plain ?? null} empty={t("d_no_file")} />
                  {(film.hasMusicMix || mixed) && <Video label={t("d_with_music")} file={mixed ?? null} empty={t("d_no_file")} />}
                </div>
                {sound && <Audio file={sound} label={label(sound)} empty={t("d_no_file")} />}
                {filmActions(film)}
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title={t("d_voice")} empty={!hasVoice} t={t}>
        <ul className="space-y-3">
          {project.voiceovers.map((v) => (
            <li key={v.id} className="rounded-xl border border-border/60 p-3 text-muted-foreground">
              <p className="text-foreground">{t("d_voiceover")}{v.voiceName ? ` · ${v.voiceName}` : ""}{v.language ? ` · ${v.language}` : ""}</p>
              <p>
                {[v.provider, v.model].filter(Boolean).join(" · ") || "—"}
                {v.durationSeconds !== null && ` · ${t("seconds", { n: Math.round(v.durationSeconds) })}`}
                {v.characters !== null && ` · ${t("chars", { n: v.characters })}`}
                {v.generatedAt && ` · ${date(v.generatedAt)}`}
              </p>
              {v.text && <p className="mt-1 line-clamp-4 whitespace-pre-wrap">{v.text}</p>}
              {voiceFiles(v.id).map((f) => <Audio key={f.key} file={f} label={label(f)} empty={t("d_no_file")} />)}
            </li>
          ))}
          {project.recordings.map((r) => (
            <li key={r.id} className="rounded-xl border border-border/60 p-3 text-muted-foreground">
              <p className="text-foreground">{t("d_recording")} · {state(r.status)}{r.language ? ` · ${r.language}` : ""}</p>
              <p>
                {date(r.createdAt)}
                {r.durationSeconds !== null && ` · ${t("seconds", { n: Math.round(r.durationSeconds) })}`}
              </p>
              {r.error && <p className="text-destructive">{t("d_failure")}: {r.error}</p>}
              {voiceFiles(r.id).map((f) => <Audio key={f.key} file={f} label={label(f)} empty={t("d_no_file")} />)}
            </li>
          ))}
          {project.speechChecks.map((c) => (
            <li key={c.id} className="rounded-xl border border-border/60 p-3 text-muted-foreground">
              <p className="text-foreground">{t("d_speech")} · {state(c.status)}{c.language ? ` · ${c.language}` : ""}</p>
              <p>{date(c.createdAt)}{c.settledAt ? ` → ${date(c.settledAt)}` : ""}</p>
            </li>
          ))}
        </ul>
      </Section>

      {project.jobs.length > 0 && (
        <Section title={t("d_jobs")} empty={false} t={t}>
          <ul className="space-y-2">
            {project.jobs.map((job) => (
              <li key={job.id} className="rounded-lg border border-border/60 p-3 text-muted-foreground">
                <p className="text-foreground">
                  {hasPvgAdminText(`fn_${job.functionId}`) ? t(`fn_${job.functionId}`) : job.functionId} · {state(job.status)}
                </p>
                <p>
                  {date(job.queuedAt)}
                  {job.finishedAt ? ` → ${date(job.finishedAt)}` : job.waitDeadline ? ` · ${t("d_waiting", { d: date(job.waitDeadline) })}` : ""}
                  {` · ${t("d_attempts", { n: job.attempts })}`}
                  {job.generatorKey ? ` · ${job.generatorKey}` : ""}
                </p>
                {job.errorCode && <p className="text-destructive">{t("d_failure")}: {job.errorCode}</p>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <section>
        <h4 className="text-sm font-semibold text-foreground">{t("d_files")}</h4>
        <p className="mb-2 mt-1 text-muted-foreground">{t("d_files_note")}</p>
        {project.files.length === 0 ? (
          <p className="text-muted-foreground">{t("d_none")}</p>
        ) : (
          <ul className="space-y-2">
            {project.files.map((f) => (
              <li key={`${f.category}:${f.ownerId}:${f.key}`} className="rounded-lg border border-border/60 p-3 text-muted-foreground">
                <p className="font-medium text-foreground">
                  {label(f)}
                  {hasPvgAdminText(`life_${f.lifecycle}`) && ` · ${t(`life_${f.lifecycle}`)}`} · {t(f.provider === "r2" ? "st_r2" : "st_legacy")}
                </p>
                <p className="break-all">{f.key}</p>
                <p className={f.primary === "recorded" && !f.removed ? "" : "text-destructive"}>
                  {f.removed ? `${t("p_removed")} · ` : ""}
                  {f.primary === "other" ? t("p_other", { s: f.primaryRaw }) : t(`p_${f.primary}`)}
                  {f.sizeBytes !== null && ` · ${f.sizeBytes.toLocaleString()} B`}
                </p>
                <p className={f.backup === "failed" ? "text-destructive" : ""}>
                  {t(`k_${f.backup}`)}
                  {f.backup === "verified" && f.backupVerifiedAt && ` · ${date(f.backupVerifiedAt)}`}
                  {f.checksumMatch !== null && ` · ${t(f.checksumMatch ? "sum_match" : "sum_mismatch")}`}
                  {f.backupError && ` · ${f.backupError}`}
                </p>
                {f.checksum && <p className="break-all">SHA-256: {f.checksum.replace(/^sha256:/, "")}</p>}
                {f.url && f.kind === "other" && (
                  <a href={f.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">{t("open")}</a>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Section({ title, empty, t, children }: { title: string; empty: boolean; t: T; children: ReactNode }) {
  return (
    <section>
      <h4 className="mb-2 text-sm font-semibold text-foreground">{title}</h4>
      {empty ? <p className="text-muted-foreground">{t("d_none")}</p> : children}
    </section>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="font-medium text-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}

function Text({ label, value }: { label: string; value: string }) {
  return (
    <div className="text-muted-foreground">
      <p className="font-medium text-foreground">{label}</p>
      <p className="whitespace-pre-wrap break-words">{value}</p>
    </div>
  );
}

function Thumb({ file, empty }: { file: PvgFile | null; empty: string }) {
  if (!file?.url) return <div className="flex h-24 w-24 items-center justify-center rounded-lg bg-muted p-2 text-center text-[10px] text-muted-foreground">{empty}</div>;
  return (
    <a href={file.url} target="_blank" rel="noreferrer">
      <img src={file.url} alt="" loading="lazy" className="h-24 w-24 rounded-lg bg-muted object-cover" />
    </a>
  );
}

function Video({ label, file, empty }: { label: string; file: PvgFile | null; empty: string }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 font-medium text-foreground">{label}</p>
      {file?.url ? <video src={file.url} controls playsInline preload="none" className="max-h-64 w-full rounded-lg bg-black" /> : <p>{empty}</p>}
    </div>
  );
}

function Audio({ label, file, empty }: { label: string; file: PvgFile; empty: string }) {
  return (
    <div className="mt-2 min-w-0">
      <p className="mb-1 font-medium text-foreground">{label}</p>
      {file.url ? <audio src={file.url} controls preload="none" className="w-full" /> : <p>{empty}</p>}
    </div>
  );
}

/** Super Admin only: who may work with customers' video greetings. Each tick is one audited grant or revoke. */
function Permissions({ t }: { t: T }) {
  const load = useServerFn(loadPvgGrants);
  const change = useServerFn(setPvgGrantState);
  const [rows, setRows] = useState<PvgGrantRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);

  const reload = useCallback(async () => {
    try {
      const result = await load();
      setRows(result.ok ? result.rows : null);
      setFailed(!result.ok);
    } catch {
      setRows(null);
      setFailed(true);
    }
  }, [load]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function toggle(userId: string, permission: PvgPermission, grant: boolean) {
    setPending(true);
    let ok = false;
    try {
      ok = (await change({ data: { userId, permission, grant } })).ok;
    } catch {
      ok = false;
    }
    // The ticks always show what is stored, never what was clicked.
    await reload();
    if (!ok) setFailed(true);
    setPending(false);
  }

  return (
    <section className={`${card} mt-8`}>
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><ShieldCheck className="h-4 w-4" /> {t("perm_title")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{t("perm_hint")}</p>
      {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("perm_unavailable")}</p>}
      {rows && rows.length === 0 && <p className="mt-2 text-xs text-muted-foreground">{t("perm_none")}</p>}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-3">
          {rows.map((r) => (
            <li key={r.userId} className="rounded-lg border border-border/50 bg-background px-3 py-2">
              <p className="truncate text-xs font-medium text-foreground">{r.email ?? r.userId} · {t(`role_${r.role}`)}</p>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5">
                {PVG_PERMISSIONS.map((permission) => (
                  <label key={permission} className="flex items-center gap-1.5 text-xs text-foreground">
                    <input type="checkbox" checked={r.permissions.includes(permission)} disabled={pending} onChange={(e) => void toggle(r.userId, permission, e.target.checked)} />
                    {t(`perm_${permission}`)}
                  </label>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
