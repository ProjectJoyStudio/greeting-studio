// JOY Charity administration: what the admin pages and the public reports page may ask the server.
// Admin and Super Admin only — the database refuses everyone else, Editors included.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import {
  COLLECTION_PAGE_SIZE, DONATION_PAGE_SIZE, ILLUSTRATION_MAX_BYTES, REPORT_PAGE_SIZE, REPORT_PHOTOS_MAX, REPORT_PHOTO_MAX_BYTES,
  type AdminRead, type AdminWrite, type CharityStats, type CollectionsData, type DonationPage, type PublicReports, type ReportPhoto, type ReportsData,
  type UnusedFiles,
} from "./admin-model";

const server = () => import("./admin.server");

const id = z.string().uuid();
const moment = z.string().datetime({ offset: true }).nullable();
const lang = z.enum(["en", "ru", "uk", "pl", "de", "fr"]);
const base64 = (maxBytes: number) => z.string().min(8).max(Math.ceil(maxBytes / 3) * 4 + 8);

export const loadCharityStatsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ from: moment, to: moment }).parse(input))
  .handler(async ({ data, context }): Promise<AdminRead<CharityStats>> => (await server()).charityStats(context.userId, data.from, data.to));

const filters = z.object({
  q: z.string().trim().max(80),
  from: moment,
  to: moment,
  collection: z.union([z.literal(""), z.literal("none"), id]),
  status: z.enum(["", "completed", "reversed"]),
  scope: z.enum(["real", "test", "all"]),
});

export const loadCharityDonationsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ filters, page: z.number().int().min(1).max(100_000) }).parse(input))
  .handler(async ({ data, context }): Promise<AdminRead<DonationPage>> =>
    (await server()).charityDonations(context.userId, data.filters, DONATION_PAGE_SIZE, (data.page - 1) * DONATION_PAGE_SIZE),
  );

export const exportCharityDonationsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ filters }).parse(input))
  .handler(async ({ data, context }): Promise<AdminRead<{ csv: string; rows: number; total: number; complete: boolean }>> =>
    (await server()).charityDonationsCsv(context.userId, data.filters),
  );

export const loadCharityCollectionsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ page: z.number().int().min(1).max(100_000) }).parse(input))
  .handler(async ({ data, context }): Promise<AdminRead<CollectionsData>> =>
    (await server()).charityCollections(context.userId, COLLECTION_PAGE_SIZE, (data.page - 1) * COLLECTION_PAGE_SIZE),
  );

export const closeCharityCollectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ collectionId: id, reason: z.string().trim().min(3).max(500) }).parse(input))
  .handler(async ({ data, context }): Promise<AdminWrite> => (await server()).closeCollectionEarly(context.userId, data.collectionId, data.reason));

export const confirmCharityTransferFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({
      collectionId: id, reportId: id, credits: z.number().int().min(1).max(1_000_000_000),
      note: z.string().trim().max(500), requestKey: id,
    }).parse(input),
  )
  .handler(async ({ data, context }): Promise<AdminWrite> => (await server()).confirmTransfer(context.userId, data));

/** Reverses a mistaken confirmation. The administrator's explicit confirmation and a reason are required. */
export const correctCharityTransferFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ confirmationId: id, reason: z.string().trim().min(3).max(500), confirmed: z.literal(true) }).parse(input))
  .handler(async ({ data, context }): Promise<AdminWrite<{ reportPublished: boolean }>> =>
    (await server()).correctTransfer(context.userId, data.confirmationId, data.reason),
  );

// ---- Unused pictures ----

export const loadCharityUnusedFilesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminRead<UnusedFiles>> => (await import("./file-removal.server")).unusedCharityFiles(context.userId));

/** Permanent deletion of ONE unused picture. Runs only when an administrator asks for it and confirms it. */
export const deleteCharityFileFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ fileId: id, confirmation: z.literal("DELETE") }).parse(input))
  .handler(async ({ data, context }): Promise<AdminWrite> => {
    try {
      return await (await import("./file-removal.server")).deleteCharityFile(context.userId, data.fileId);
    } catch (err) {
      console.error("Charity picture deletion failed:", err);
      return { ok: false, code: "failed" };
    }
  });

// ---- Illustration ----

export const loadCharityIllustrationFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ url: string | null; version: number }> => {
    try {
      return await (await server()).charityIllustrationUrl();
    } catch (err) {
      console.error("Charity illustration could not be read:", err);
      return { url: null, version: 0 };
    }
  },
);

export const replaceCharityIllustrationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ dataBase64: base64(ILLUSTRATION_MAX_BYTES), expectedVersion: z.number().int().min(1) }).parse(input))
  .handler(async ({ data, context }): Promise<AdminWrite> => (await server()).replaceIllustration(context.userId, data.dataBase64, data.expectedVersion));

export const restoreCharityIllustrationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ expectedVersion: z.number().int().min(1) }).parse(input))
  .handler(async ({ data, context }): Promise<AdminWrite> => (await server()).restoreDefaultIllustration(context.userId, data.expectedVersion));

// ---- Public reports ----

const langTexts = (max: number) =>
  z.object({ en: z.string().max(max), ru: z.string().max(max), uk: z.string().max(max), pl: z.string().max(max), de: z.string().max(max), fr: z.string().max(max) })
    .partial().strict();
const photo = z.object({ bucket: z.literal("r2"), path: z.string().regex(/^system\/charity\/reports\/[A-Za-z0-9_.-]+$/).max(200) }).strict();

const reportContent = z.object({
  titles: langTexts(200),
  foundation: z.string().trim().max(200),
  country: z.string().regex(/^([A-Z]{2})?$/),
  transfer_date: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/),
  amount: z.string().regex(/^(\d{1,12}(\.\d{1,2})?)?$/),
  currency: z.string().regex(/^([A-Z]{3})?$/),
  purposes: langTexts(2000),
  results: langTexts(2000),
  website: z.string().trim().max(300).regex(/^(https:\/\/[^\s<>"']{3,300})?$/),
  photos: z.array(photo).max(REPORT_PHOTOS_MAX),
}).strict();

const filled = (value: Partial<Record<string, string>>) =>
  Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].trim() !== "").map(([k, v]) => [k, v.trim()]));

export const loadCharityReportsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ page: z.number().int().min(1).max(100_000) }).parse(input))
  .handler(async ({ data, context }): Promise<AdminRead<ReportsData>> =>
    (await server()).charityReports(context.userId, REPORT_PAGE_SIZE, (data.page - 1) * REPORT_PAGE_SIZE),
  );

export const saveCharityReportFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ id: id.nullable(), content: reportContent, collections: z.array(id).max(200), expectedVersion: z.number().int().min(0) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<AdminWrite<{ id: string; version: number }>> =>
    (await server()).saveReport(context.userId, {
      id: data.id,
      content: { ...data.content, titles: filled(data.content.titles), purposes: filled(data.content.purposes), results: filled(data.content.results) },
      collections: data.collections,
      expectedVersion: data.expectedVersion,
    }),
  );

export const charityReportActionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ id, action: z.enum(["publish", "unpublish", "archive", "restore"]), expectedVersion: z.number().int().min(1) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<AdminWrite> => (await server()).reportAction(context.userId, data.id, data.action, data.expectedVersion));

export const uploadCharityReportPhotoFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ dataBase64: base64(REPORT_PHOTO_MAX_BYTES) }).parse(input))
  .handler(async ({ data, context }): Promise<AdminWrite<{ photo: ReportPhoto; url: string | null }>> =>
    (await server()).uploadReportPhoto(context.userId, data.dataBase64),
  );

/** The public reports page, one page at a time. No sign-in: it returns published reports and totals in credits only. */
export const loadPublicCharityReportsFn = createServerFn({ method: "GET" })
  .inputValidator((input) => z.object({ page: z.number().int().min(1).max(100_000) }).parse(input))
  .handler(async ({ data }): Promise<{ ok: true; data: PublicReports } | { ok: false }> => {
    try {
      const reports = await (await server()).publicCharityReports(data.page);
      return reports ? { ok: true, data: reports } : { ok: false };
    } catch (err) {
      console.error("Public charity reports could not be read:", err);
      return { ok: false };
    }
  });

/** Translation of one text into the other languages — only when an administrator asks for it. */
export const translateCharityTextFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ source: lang, text: z.string().trim().min(1).max(2000), targets: z.array(lang).min(1).max(5) }).parse(input))
  .handler(async ({ data, context }) => {
    try {
      return await (await server()).translateCharityText(context.userId, data.source, data.text, data.targets);
    } catch (err) {
      console.error("Charity text translation failed:", err);
      return { ok: false as const, code: "failed" };
    }
  });
