import { Button } from "@/components/ui/button";
import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import {
  MEMORY_BOOK_DEMO_BUCKET,
  getMemoryBookDemoAdmin,
  listMemoryBookDemoMaterials,
  setMemoryBookDemo,
  type MemoryBookDemoKind,
  type MemoryBookDemoMaterial,
} from "@/lib/memory-book/demo-book.functions";
import {
  getMemoryBookRetention,
  setMemoryBookRetention,
} from "@/lib/memory-book/lifecycle.functions";
import { uploadReadyDesign } from "@/lib/memory-book/ready-designs.functions";
import { MemoryBookRecoveryAdmin } from "@/components/admin/memory-book/RecoveryPanel";
import { MemoryBookBooksPanel } from "@/components/admin/memory-book/BooksPanel";
import { MemoryBookTariffsPanel } from "@/components/admin/memory-book/TariffsPanel";
import { MemoryBookStoragePricesPanel } from "@/components/admin/memory-book/StoragePricesPanel";
import { MemoryBookHistoryPanel } from "@/components/admin/memory-book/HistoryPanel";
import { ReadyDesignsPanel } from "@/components/admin/memory-book/ReadyDesignsPanel";

export const Route = createFileRoute("/admin/memory-book")({
  head: () => ({ meta: [
    { title: "Memory Book administration — Project Joy" },
    { name: "description", content: "Manage Memory Book storage, libraries and tariffs in Project Joy." },
    { property: "og:title", content: "Memory Book administration — Project Joy" },
    { property: "og:description", content: "Memory Book storage, libraries and tariffs administration." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: AdminMemoryBookPage,
});

const TABS = ["books", "recovery", "tariffs", "storage", "retention", "materials", "history"] as const;
type AdminBookTab = (typeof TABS)[number];

/** Moves between the parts of the Memory Book administration area. */
function MemoryBookAdminTabs({
  tab,
  setTab,
}: {
  tab: AdminBookTab;
  setTab: (next: AdminBookTab) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-2">
      {TABS.map((item) => (
        <Button
          key={item}
          type="button"
          onClick={() => setTab(item)}
          variant="outline"
          className={`h-auto min-h-10 whitespace-normal px-3 py-1.5 text-sm transition ${
            tab === item
              ? "bg-primary/10 text-primary"
              : "border border-border/60 text-muted-foreground hover:bg-muted/50"
          }`}
        >
          {t(item === "recovery" ? "mbr_title" : `mba_tab_${item}`)}
        </Button>
      ))}
    </div>
  );
}

function kindForFile(name: string): MemoryBookDemoKind {
  const lower = name.toLowerCase();
  if (/\.(mp4|webm|mov|m4v)$/.test(lower)) return "video";
  if (/\.(png|jpe?g|webp|gif|avif)$/.test(lower)) return "image";
  return "book";
}

function AdminMemoryBookPage() {
  const { t } = useI18n();
  const load = useServerFn(getMemoryBookDemoAdmin);
  const save = useServerFn(setMemoryBookDemo);
  const listMaterials = useServerFn(listMemoryBookDemoMaterials);

  const [tab, setTab] = useState<AdminBookTab>("books");
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<MemoryBookDemoKind>("book");
  const [current, setCurrent] = useState<{ label: string | null; previewUrl: string | null }>({
    label: null,
    previewUrl: null,
  });
  const [materials, setMaterials] = useState<MemoryBookDemoMaterial[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshMaterials = useCallback(() => {
    listMaterials()
      .then((res) => setMaterials(res.materials))
      .catch(() => setMaterials([]));
  }, [listMaterials]);

  useEffect(() => {
    let active = true;
    load()
      .then((res) => {
        if (!active) return;
        setKind(res.kind);
        setUrl(res.url ?? "");
        setCurrent({ label: res.path ?? res.url, previewUrl: res.previewUrl });
      })
      .catch((e: unknown) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    refreshMaterials();
    return () => {
      active = false;
    };
  }, [load, refreshMaterials]);

  async function persist(next: {
    kind: MemoryBookDemoKind;
    url?: string | null;
    bucket?: string | null;
    path?: string | null;
  }) {
    setStatus(null);
    setError(null);
    try {
      const res = await save({ data: next });
      setKind(res.kind);
      setUrl(next.bucket ? "" : (next.url ?? ""));
      setCurrent({ label: next.path ?? next.url ?? null, previewUrl: res.url });
      setStatus(t("mb_admin_saved"));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function upload(file: File) {
    setStatus(null);
    setError(null);
    setUploading(true);
    try {
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = `${Date.now()}-${safe}`;
      const { error: upErr } = await supabase.storage
        .from(MEMORY_BOOK_DEMO_BUCKET)
        .upload(path, file, { upsert: true, contentType: file.type || undefined });
      if (upErr) throw new Error(upErr.message);
      await persist({ kind: kindForFile(file.name), bucket: MEMORY_BOOK_DEMO_BUCKET, path });
      refreshMaterials();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  if (tab === "recovery") return <div className="space-y-6"><MemoryBookAdminTabs tab={tab} setTab={setTab} /><MemoryBookRecoveryAdmin /></div>;
  if (tab === "books") {
    return (
      <div className="space-y-6">
        <MemoryBookAdminTabs tab={tab} setTab={setTab} />
        <MemoryBookBooksPanel />
      </div>
    );
  }
  if (tab === "tariffs") {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <MemoryBookAdminTabs tab={tab} setTab={setTab} />
        <MemoryBookTariffsPanel />

      </div>
    );
  }
  if (tab === "storage" || tab === "retention") {
    return <div className="mx-auto max-w-3xl space-y-6">
      <MemoryBookAdminTabs tab={tab} setTab={setTab} />
      {tab === "storage" ? <MemoryBookStoragePricesPanel /> : <RetentionSection />}
    </div>;
  }
  if (tab === "history") {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <MemoryBookAdminTabs tab={tab} setTab={setTab} />
        <MemoryBookHistoryPanel />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <MemoryBookAdminTabs tab={tab} setTab={setTab} />
      <h1 className="font-[Fraunces] text-2xl font-semibold">{t("mb_admin_title")}</h1>


      <section className="rounded-2xl border border-border/60 bg-card p-6 shadow-sm">
        <h2 className="text-lg font-semibold">{t("mb_admin_demo_title")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("mb_admin_demo_hint")}</p>

        {loading ? (
          <p className="mt-4 text-sm text-muted-foreground">{t("mb_admin_loading")}</p>
        ) : (
          <div className="mt-4 space-y-5">
            <p className="text-sm">
              <span className="font-medium">{t("mb_admin_current")}: </span>
              {current.label ? (
                <span className="break-all text-muted-foreground">{current.label}</span>
              ) : (
                <span className="text-muted-foreground">{t("mb_admin_none")}</span>
              )}
            </p>

            <div className="space-y-2">
              <label className="block text-sm font-medium" htmlFor="mb-demo-kind">
                {t("mb_admin_kind")}
              </label>
              <select
                id="mb-demo-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as MemoryBookDemoKind)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              >
                <option value="book">{t("mb_admin_kind_book")}</option>
                <option value="video">{t("mb_admin_kind_video")}</option>
                <option value="image">{t("mb_admin_kind_image")}</option>
              </select>
            </div>

            <div className="space-y-2">
              <label className="block text-sm font-medium" htmlFor="mb-demo-url">
                {t("mb_admin_url")}
              </label>
              <input
                id="mb-demo-url"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://"
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              />
              <div className="flex flex-wrap gap-3">
                <Button
                  type="button"
                  onClick={() => persist({ kind, url: url.trim() ? url.trim() : null })}
                  className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
                >
                  {t("mb_admin_save")}
                </Button>
                <Button
                  type="button"
                  onClick={() => persist({ kind: "book", url: null })}
                  className="rounded-lg border border-border px-4 py-2 text-sm font-medium"
                >
                  {t("mb_admin_clear")}
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">{t("mb_admin_upload")}</p>
              <input
                ref={fileRef}
                type="file"
                accept="image/*,video/*,.html,.htm,.pdf,.zip"
                disabled={uploading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void upload(file);
                }}
                className="block w-full text-sm"
              />
              {uploading && <p className="text-sm text-muted-foreground">{t("mb_admin_uploading")}</p>}
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">{t("mb_admin_existing")}</p>
              {materials.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("mb_admin_none")}</p>
              ) : (
                <ul className="max-h-72 space-y-1 overflow-y-auto rounded-lg border border-border/60 p-2">
                  {materials.map((m) => (
                    <li
                      key={`${m.bucket}/${m.path}`}
                      className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        <span className="text-muted-foreground">
                          {m.kind === "video"
                            ? t("mb_admin_kind_video")
                            : m.kind === "image"
                              ? t("mb_admin_kind_image")
                              : t("mb_admin_kind_book")}{" "}
                          ·{" "}
                        </span>
                        {m.label}
                      </span>
                      <Button
                        type="button"
                        onClick={() =>
                          persist({ kind: m.kind, bucket: m.bucket, path: m.path })
                        }
                        className="shrink-0 rounded-md border border-border px-3 py-1 text-xs font-medium"
                      >
                        {t("mb_admin_use")}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {status && <p className="text-sm text-emerald-600">{status}</p>}
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        )}
      </section>


      <LibrarySection />
    </div>
  );
}

/** Included retention for future completions, not provider files or paid access. */
function RetentionSection() {
  const { t } = useI18n();
  const read = useServerFn(getMemoryBookRetention);
  const write = useServerFn(setMemoryBookRetention);
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    read().then((res) => { if (active) { setValue(String(res.days)); setSaved(res.days); } })
      .catch(() => { if (active) setError(t("mba_action_failed")); });
    return () => { active = false; };
  }, [read, t]);
  async function save() {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 3650) { setError(t("mba_price_invalid")); return; }
    setBusy(true); setNote(null); setError(null);
    try { const res = await write({ data: { days: n } }); setSaved(res.days); setValue(String(res.days)); setNote(t("mb_admin_saved")); }
    catch { setError(t("mba_action_failed")); }
    finally { setBusy(false); }
  }
  return <section className="space-y-4 border-y border-border py-5">
    <h2 className="font-display text-lg font-semibold">{t("mba_included_deadline")}</h2>
    <p className="text-sm text-muted-foreground">{t("mba_retention_scope")}</p>
    <div className="flex flex-wrap items-end gap-3">
      <label className="space-y-1 text-sm" htmlFor="mb-retention"><span className="block">{t("mb_admin_retention_label")}</span>
      <input id="mb-retention" type="number" min={1} max={3650} value={value} disabled={saved === null || busy} onChange={(e) => setValue(e.target.value)} className="w-32 rounded-lg border border-border bg-background px-3 py-2" /></label>
      <span className="text-sm text-muted-foreground">{t("mba_current")}: {saved ?? "—"}</span>
      <Button disabled={saved === null || busy} onClick={() => void save()}>{t("mb_admin_save")}</Button>
    </div>
    <dl className="space-y-2 text-sm text-muted-foreground">
      <div>{t("mba_work_deadline")}</div><div>{t("mba_paid_deadline")}</div><div>{t("mba_provider_separate")}</div>
    </dl>
    {note && <p role="status" className="text-sm text-primary">{note}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}

/** Ready-made cover and leaf designs offered inside the creation flow. */
function LibrarySection() {
  const { t } = useI18n();
  const sendUpload = useServerFn(uploadReadyDesign);
  const [manage, setManage] = useState<"cover" | "leaf" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  async function upload(stage: "cover" | "leaf", file: File) {
    setBusy(stage);
    setNote(null);
    setFailure(null);
    try {
      const contentType = file.type || "image/jpeg";
      // The picture travels through Project Joy itself and is placed in the
      // shared new storage area there; the browser never contacts storage.
      const buffer = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < buffer.length; i += 8192) {
        binary += String.fromCharCode(...buffer.subarray(i, i + 8192));
      }
      const done = await sendUpload({
        data: { stage, fileName: file.name, contentType, dataBase64: btoa(binary) },
      }).catch(() => ({ ok: false, error: "network" }) as { ok: boolean; error?: string });

      if (done.ok) {
        setNote(t("mb_admin_saved"));
        return;
      }
      if (done.error && done.error !== "no_primary") throw new Error(done.error);

      // Only when the new area is unavailable: the previous way still works.
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const { error: upErr } = await supabase.storage
        .from("memory-book-library")
        .upload(`${stage}/${Date.now()}-${safe}`, file, {
          upsert: true,
          contentType: file.type || undefined,
        });
      if (upErr) throw new Error(upErr.message);
      setNote(t("mb_admin_saved"));
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  if (manage) {
    return <ReadyDesignsPanel stage={manage} onBack={() => setManage(null)} />;
  }

  return (
    <section className="rounded-2xl border border-border/60 bg-card p-6 shadow-sm">
      <h2 className="text-lg font-semibold">{t("mb_admin_library_title")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("mb_admin_library_hint")}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {(["cover", "leaf"] as const).map((stage) => (
          <Button
            key={stage}
            type="button"
            onClick={() => setManage(stage)}
            className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium"
          >
            {stage === "cover" ? t("mba_rd_open_covers") : t("mba_rd_open_leaves")}
          </Button>
        ))}
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {(["cover", "leaf"] as const).map((stage) => (
          <label key={stage} className="space-y-2 text-sm">
            <span className="font-medium">
              {stage === "cover" ? t("mb_admin_library_covers") : t("mb_admin_library_leaves")}
            </span>
            <input
              type="file"
              accept="image/*"
              disabled={busy !== null}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(stage, file);
                e.target.value = "";
              }}
              className="block w-full text-xs"
            />
          </label>
        ))}
      </div>
      {busy && <p className="mt-3 text-sm text-muted-foreground">{t("mb_admin_uploading")}</p>}
      {note && <p className="mt-3 text-sm text-emerald-600">{note}</p>}
      {failure && <p className="mt-3 text-sm text-destructive">{failure}</p>}
    </section>
  );
}

