// JOY Charity administration, server side (Order 34.1). Every interface is authorized in the database
// with is_full_admin (Admin and Super Admin); nothing here moves credits or money.

import type { Lang } from "@/lib/i18n/types";

import {
  EXPORT_MAX_ROWS, ILLUSTRATION_MAX_BYTES, PUBLIC_REPORT_PAGE_SIZE, REPORT_PHOTO_MAX_BYTES, donationsCsv, reportContentOf,
  type AdminDonation, type AdminRead, type AdminReport, type AdminWrite, type CharityStats, type CollectionsData,
  type DonationFilters, type DonationPage, type PublicReport, type PublicReports, type ReportContent, type ReportPhoto, type ReportsData,
} from "./admin-model";
import { texts } from "./model";

type Rpc = { data: unknown; error: { message: string } | null };
type Json = Record<string, unknown>;

async function call(fn: string, args: Json = {}): Promise<Rpc> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return (supabaseAdmin as unknown as { rpc: (fn: string, args: Json) => Promise<Rpc> }).rpc(fn, args);
}

const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** A read through an administrative database function: its answer, or why nothing can be shown. */
async function read<T>(fn: string, args: Json, shape: (answer: Json) => T): Promise<AdminRead<T>> {
  const { data, error } = await call(fn, args);
  if (error) {
    console.error(`Charity administration: ${fn} failed:`, error.message);
    return { ok: false, code: "unavailable" };
  }
  const answer = obj(data);
  if (answer["ok"] !== true) return { ok: false, code: answer["error"] === "forbidden" ? "forbidden" : "unavailable" };
  return { ok: true, data: shape(answer) };
}

/** A change through an administrative database function: done, or the database's reason code. */
async function write(fn: string, args: Json): Promise<AdminWrite<{ answer: Json }>> {
  const { data, error } = await call(fn, args);
  if (error) {
    console.error(`Charity administration: ${fn} failed:`, error.message);
    return { ok: false, code: "failed" };
  }
  const answer = obj(data);
  if (answer["ok"] === true) return { ok: true, answer };
  const remaining = answer["remaining"];
  return { ok: false, code: typeof answer["error"] === "string" ? answer["error"] : "failed", ...(typeof remaining === "number" ? { remaining } : {}) };
}

async function isFullAdmin(actor: string): Promise<boolean> {
  const { data, error } = await call("is_full_admin", { _user_id: actor });
  return !error && data === true;
}

// ---- General statistics ----

export const charityStats = (actor: string, from: string | null, to: string | null): Promise<AdminRead<CharityStats>> =>
  read("charity_admin_stats", { p_actor: actor, p_from: from, p_to: to }, (a) => a as unknown as CharityStats);

// ---- Donation history ----

const filterBody = (f: DonationFilters): Json => ({ q: f.q, from: f.from ?? "", to: f.to ?? "", collection: f.collection, status: f.status, scope: f.scope });
const pageOf = (a: Json): DonationPage => ({
  total: typeof a["total"] === "number" ? a["total"] : 0,
  credits: typeof a["credits"] === "number" ? a["credits"] : 0,
  amount_eur: typeof a["amount_eur"] === "string" ? a["amount_eur"] : "0",
  items: list(a["items"]) as AdminDonation[],
});

export const charityDonations = (actor: string, filters: DonationFilters, limit: number, offset: number): Promise<AdminRead<DonationPage>> =>
  read("charity_admin_donation_list", { p_actor: actor, p_filters: filterBody(filters), p_limit: limit, p_offset: offset }, pageOf);

/** The accounting export of the selected donations. Reports honestly when the selection is too large for one file. */
export async function charityDonationsCsv(actor: string, filters: DonationFilters): Promise<AdminRead<{ csv: string; rows: number; total: number; complete: boolean }>> {
  const rows: AdminDonation[] = [];
  let total = 0;
  for (let offset = 0; offset < EXPORT_MAX_ROWS; offset += 500) {
    const page = await charityDonations(actor, filters, 500, offset);
    if (!page.ok) return page;
    total = page.data.total;
    rows.push(...page.data.items);
    if (page.data.items.length < 500 || rows.length >= total) break;
  }
  const kept = rows.slice(0, EXPORT_MAX_ROWS);
  return { ok: true, data: { csv: donationsCsv(kept), rows: kept.length, total, complete: kept.length >= total } };
}

// ---- Collections ----

export const charityCollections = (actor: string, limit: number, offset: number): Promise<AdminRead<CollectionsData>> =>
  read("charity_admin_collections", { p_actor: actor, p_limit: limit, p_offset: offset }, (a) => a as unknown as CollectionsData);

const plain = async (result: Promise<AdminWrite<{ answer: Json }>>): Promise<AdminWrite> => {
  const r = await result;
  return r.ok ? { ok: true } : r;
};

export const closeCollectionEarly = (actor: string, collectionId: string, reason: string): Promise<AdminWrite> =>
  plain(write("charity_admin_collection_close", { p_actor: actor, p_collection_id: collectionId, p_reason: reason }));

export const confirmTransfer = (actor: string, input: { collectionId: string; reportId: string; credits: number; note: string; requestKey: string }): Promise<AdminWrite> =>
  plain(write("charity_admin_transfer_confirm", {
    p_actor: actor, p_collection_id: input.collectionId, p_report_id: input.reportId, p_credits: input.credits,
    p_note: input.note, p_request_key: input.requestKey,
  }));

/**
 * Reverses one mistaken confirmation through a separate correction record. The database keeps the original
 * confirmation, returns its credits to "awaiting transfer" and writes the audit entry in one transaction.
 */
export async function correctTransfer(actor: string, confirmationId: string, reason: string): Promise<AdminWrite<{ reportPublished: boolean }>> {
  const result = await write("charity_admin_transfer_correct", { p_actor: actor, p_confirmation_id: confirmationId, p_reason: reason, p_confirmed: true });
  if (!result.ok) return result;
  return { ok: true, reportPublished: result.answer["report_published"] === true };
}

// ---- Pictures: the existing protected system file store (working area with automatic backup) ----

async function storePicture(actor: string, folder: "illustration" | "reports", dataBase64: string, maxBytes: number): Promise<{ ok: true; photo: ReportPhoto } | { ok: false; code: string }> {
  const files = await import("@/lib/site-design/files.server");
  let bytes: Uint8Array;
  try {
    bytes = files.bytesOfBase64(dataBase64, maxBytes);
  } catch (err) {
    return { ok: false, code: err instanceof Error && err.message === "too_large" ? "too_large" : "bad_image" };
  }
  // The real format is read from the file's own bytes; a name or declared type is never trusted.
  const info = files.inspectImage(bytes);
  if (!info || info.width > 6000 || info.height > 6000) return { ok: false, code: "bad_image" };
  const path = `system/charity/${folder}/${crypto.randomUUID()}.${info.type === "jpeg" ? "jpg" : info.type}`;
  // The picture is listed before it is written, so no stored file is ever unknown to the cleanup list.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const listed = await supabaseAdmin.from("charity_files").insert({ kind: folder === "illustration" ? "illustration" : "report_photo", path, created_by: actor });
  if (listed.error) {
    console.error("Charity picture could not be listed:", listed.error.message);
    return { ok: false, code: "storage_unavailable" };
  }
  try {
    await files.storeSystemFile(path, bytes, info.mime);
  } catch (err) {
    console.error("Charity picture could not be stored:", err instanceof Error ? err.message : err);
    return { ok: false, code: "storage_unavailable" };
  }
  return { ok: true, photo: { bucket: "r2", path } };
}

async function sign(photos: ReportPhoto[], seconds: number): Promise<(string | null)[]> {
  if (!photos.length) return [];
  const { signFiles } = await import("@/lib/site-design/files.server");
  try {
    return await signFiles(photos, seconds);
  } catch {
    return photos.map(() => null);
  }
}

/** The replacement illustration's short-lived address, or null while the drawn chest is in use. */
export async function charityIllustrationUrl(): Promise<{ url: string | null; version: number }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.from("charity_settings").select("illustration_bucket, illustration_path, illustration_version").maybeSingle();
  const version = data?.illustration_version ?? 0;
  if (!data?.illustration_bucket || !data.illustration_path) return { url: null, version };
  const [url] = await sign([{ bucket: data.illustration_bucket, path: data.illustration_path }], 60 * 60 * 24);
  return { url: url ?? null, version };
}

/** Stores the new picture first and only then points the box at it: a failure leaves the previous picture in place. */
export async function replaceIllustration(actor: string, dataBase64: string, expectedVersion: number): Promise<AdminWrite> {
  if (!(await isFullAdmin(actor))) return { ok: false, code: "forbidden" };
  const stored = await storePicture(actor, "illustration", dataBase64, ILLUSTRATION_MAX_BYTES);
  if (!stored.ok) return stored;
  return plain(write("charity_admin_illustration_set", {
    p_actor: actor, p_bucket: stored.photo.bucket, p_path: stored.photo.path, p_expected_version: expectedVersion,
  }));
}

export const restoreDefaultIllustration = (actor: string, expectedVersion: number): Promise<AdminWrite> =>
  plain(write("charity_admin_illustration_set", { p_actor: actor, p_bucket: null, p_path: null, p_expected_version: expectedVersion }));

export async function uploadReportPhoto(actor: string, dataBase64: string): Promise<AdminWrite<{ photo: ReportPhoto; url: string | null }>> {
  if (!(await isFullAdmin(actor))) return { ok: false, code: "forbidden" };
  const stored = await storePicture(actor, "reports", dataBase64, REPORT_PHOTO_MAX_BYTES);
  if (!stored.ok) return stored;
  const [url] = await sign([stored.photo], 60 * 60 * 6);
  return { ok: true, photo: stored.photo, url: url ?? null };
}

// ---- Public reports ----

export async function charityReports(actor: string, limit: number, offset: number): Promise<AdminRead<ReportsData>> {
  const result = await read("charity_admin_report_list", { p_actor: actor, p_limit: limit, p_offset: offset }, (a) => ({
    total: typeof a["total"] === "number" ? a["total"] : 0,
    reports: list(a["reports"]).map((r) => ({ ...(r as AdminReport), content: reportContentOf(obj(r)["content"]) })),
    collection_options: list(a["collection_options"]) as ReportsData["collection_options"],
    photo_urls: {} as Record<string, string>,
  }));
  if (!result.ok) return result;
  const photos = result.data.reports.flatMap((r) => r.content.photos);
  const urls = await sign(photos, 60 * 60 * 6);
  photos.forEach((p, i) => {
    const url = urls[i];
    if (url) result.data.photo_urls[p.path] = url;
  });
  return result;
}

export async function saveReport(actor: string, input: { id: string | null; content: ReportContent; collections: string[]; expectedVersion: number }): Promise<AdminWrite<{ id: string; version: number }>> {
  const result = await write("charity_admin_report_save", {
    p_actor: actor, p_id: input.id, p_content: input.content, p_collections: input.collections, p_expected_version: input.expectedVersion,
  });
  if (!result.ok) return result;
  const id = result.answer["id"];
  const version = result.answer["version"];
  if (typeof id !== "string" || typeof version !== "number") return { ok: false, code: "failed" };
  return { ok: true, id, version };
}

export const reportAction = (actor: string, id: string, action: "publish" | "unpublish" | "archive" | "restore", expectedVersion: number): Promise<AdminWrite> =>
  plain(write("charity_admin_report_action", { p_actor: actor, p_id: id, p_action: action, p_expected_version: expectedVersion }));

/** What every visitor may read: published reports and lifetime totals in credits. Never a draft, a rate or a person. */
export async function publicCharityReports(page: number): Promise<PublicReports | null> {
  const { data, error } = await call("charity_public_report_page", { p_limit: PUBLIC_REPORT_PAGE_SIZE, p_offset: (page - 1) * PUBLIC_REPORT_PAGE_SIZE });
  if (error) {
    console.error("Public charity reports could not be read:", error.message);
    return null;
  }
  const a = obj(data);
  const reports: PublicReport[] = list(a["reports"]).map((row) => {
    const r = obj(row);
    const stored = obj(r["content"]);
    return {
      id: typeof r["id"] === "string" ? r["id"] : "",
      content: reportContentOf(stored),
      collections: list(stored["collections"]).filter((n): n is number => typeof n === "number"),
      first_published_at: typeof r["first_published_at"] === "string" ? r["first_published_at"] : null,
      published_at: typeof r["published_at"] === "string" ? r["published_at"] : null,
      photo_urls: [],
    };
  }).filter((r) => r.id);
  const photos = reports.flatMap((r) => r.content.photos);
  const urls = await sign(photos, 60 * 60 * 24);
  let at = 0;
  for (const report of reports) {
    for (let i = 0; i < report.content.photos.length; i += 1) {
      const url = urls[at];
      at += 1;
      if (url) report.photo_urls.push(url);
    }
    // Storage addresses stay on the server.
    report.content = { ...report.content, photos: [] };
  }
  return {
    total_credits: typeof a["total_credits"] === "number" ? a["total_credits"] : 0,
    completed_collections: typeof a["completed_collections"] === "number" ? a["completed_collections"] : 0,
    infos: texts(a["infos"]),
    total: typeof a["total"] === "number" ? a["total"] : 0,
    page,
    reports,
  };
}

// ---- Translation: only when an administrator presses the button, through the existing translation engines ----

export async function translateCharityText(actor: string, source: Lang, text: string, targets: Lang[]): Promise<AdminWrite<{ texts: Partial<Record<Lang, string>>; failed: Lang[] }>> {
  if (!(await isFullAdmin(actor))) return { ok: false, code: "forbidden" };
  const { translateCatalogTexts } = await import("@/lib/translation/catalog-engine.server");
  const done: Partial<Record<Lang, string>> = {};
  const failed: Lang[] = [];
  await Promise.all(targets.filter((lang) => lang !== source).map(async (lang) => {
    try {
      const [answer] = await translateCatalogTexts([text], source, lang);
      const value = (answer ?? "").trim();
      if (!value) throw new Error("empty");
      done[lang] = value;
    } catch (err) {
      console.error(`Charity text translation into ${lang} failed:`, err instanceof Error ? err.message : err);
      failed.push(lang);
    }
  }));
  return { ok: true, texts: done, failed };
}
