// Unused charity pictures (Order 34.2): replaced box illustrations and report photographs that no report
// kept. Deleting one is a deliberate, confirmed action for a single picture; nothing here runs on its own.
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import type { UnusedFile } from "@/lib/charity/admin-model";
import { deleteCharityFileFn, loadCharityUnusedFilesFn } from "@/lib/charity/admin.functions";
import type { Lang } from "@/lib/i18n/types";

import {
  Badge, IDLE, Loaded, StatusLine, card, dangerButton, fmt, heading, hint, plainButton, useCharityQuery, useRefreshCharity, type Status, type Tr,
} from "./shared";

function FileRow({ file, t, lang }: { file: UnusedFile; t: Tr; lang: Lang }) {
  const remove = useServerFn(deleteCharityFileFn);
  const refresh = useRefreshCharity();
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);

  async function submit() {
    setBusy(true);
    let code: string | null = null;
    try {
      const result = await remove({ data: { fileId: file.id, confirmation: "DELETE" } });
      if (!result.ok) code = result.code;
    } catch { code = "failed"; }
    await refresh();
    setBusy(false);
    setOpen(false);
    setSure(false);
    setStatus(code ? { kind: "error", code } : IDLE);
  }

  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-xl border border-border/60 p-3">
      <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
        {file.url ? <img src={file.url} alt={t(`file_${file.kind}`)} loading="lazy" className="h-full w-full object-contain" /> : null}
      </div>
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-foreground">{t(`file_${file.kind}`)}</span>
          {file.removal_state === "partial" && <Badge tone="warn">{t("file_partial")}</Badge>}
          {file.busy && <Badge tone="muted">{t("file_busy")}</Badge>}
        </div>
        <p className={hint}>{t("file_stored")}: {fmt(file.created_at, lang)}{file.eligible ? "" : ` · ${t("file_wait")}`}</p>
        {!open && (
          <button type="button" className={dangerButton} disabled={!file.eligible || file.busy} onClick={() => { setOpen(true); setStatus(IDLE); }}>
            {t("file_delete")}
          </button>
        )}
        {open && (
          <div className="space-y-2">
            <label className="flex items-start gap-2 text-xs text-foreground">
              <input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} /> {t("file_delete_sure")}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={dangerButton} disabled={busy || !sure} onClick={() => void submit()}>{t("file_delete_do")}</button>
              <button type="button" className={plainButton} disabled={busy} onClick={() => { setOpen(false); setSure(false); }}>{t("cancel")}</button>
            </div>
          </div>
        )}
        <StatusLine status={status} t={t} />
      </div>
    </li>
  );
}

export function UnusedFiles({ t, lang }: { t: Tr; lang: Lang }) {
  const load = useServerFn(loadCharityUnusedFilesFn);
  const q = useCharityQuery(["files"], () => load());
  return (
    <section className={`${card} space-y-3`} aria-label={t("files_title")}>
      <h2 className={heading}>{t("files_title")}</h2>
      <p className={hint}>{t("files_text")}</p>
      <Loaded q={q} t={t}>
        {(data) => data.items.length === 0 ? <p className={hint}>{t("files_empty")}</p> : (
          <>
            <ul className="grid gap-2 sm:grid-cols-2">{data.items.map((file) => <FileRow key={file.id} file={file} t={t} lang={lang} />)}</ul>
            {data.total > data.items.length && <p className={hint}>{t("files_more")} ({data.items.length} / {data.total})</p>}
          </>
        )}
      </Loaded>
    </section>
  );
}
