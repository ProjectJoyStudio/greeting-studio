// JOY charity donation box, server side. Credits move only inside the database function charity_donate.

import {
  parseAdminDonations,
  parseAdminOverview,
  parseMyDonations,
  type CharityAdminDonation,
  type CharityAdminError,
  type CharityAdminSettings,
  type CharityAdminStats,
  type CharitySettingsPatch,
  type DonateResult,
  type MyDonations,
} from "./model";

async function service() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const answer = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

/** One donation of the signed-in customer. The same key never takes credits twice. */
export async function donateCredits(userId: string, credits: number, donationKey: string): Promise<DonateResult> {
  const db = await service();
  const { data, error } = await db.rpc("charity_donate", { _user_id: userId, _credits: credits, _donation_key: donationKey });
  if (error) {
    console.error("Charity donation failed:", error.message);
    return { ok: false, code: "failed" };
  }
  const result = answer(data);
  const balance = result["balance"];
  if (result["ok"] === true) {
    const donated = result["credits"];
    return {
      ok: true,
      credits: typeof donated === "number" ? donated : credits,
      balance: typeof balance === "number" ? balance : 0,
      reused: result["reused"] === true,
    };
  }
  const code = result["error"];
  if (code === "insufficient_credits") return { ok: false, code, ...(typeof balance === "number" ? { balance } : {}) };
  if (code === "unavailable" || code === "invalid_request") return { ok: false, code };
  return { ok: false, code: "failed" };
}

/** The signed-in customer's own donations: date, credits and status only. */
export async function myDonations(userId: string): Promise<MyDonations> {
  const db = await service();
  const { data, error } = await db.rpc("charity_my_donations", { _user_id: userId });
  if (error) throw new Error("unavailable");
  return parseMyDonations(data);
}

// ---- Prepared for the administrative section (Order 34.1). The database refuses anyone but Admin and Super Admin. ----

type AdminAnswer<T> = ({ ok: true } & T) | { ok: false; code: CharityAdminError };

const ADMIN_ERRORS: readonly CharityAdminError[] = ["forbidden", "invalid", "invalid_rate", "rate_required", "conflict"];
const adminError = (value: unknown): CharityAdminError => ADMIN_ERRORS.find((code) => code === value) ?? "failed";

export async function charityAdminOverview(
  actor: string,
): Promise<AdminAnswer<{ settings: CharityAdminSettings; stats: CharityAdminStats }>> {
  const db = await service();
  const { data, error } = await db.rpc("charity_admin_overview", { p_actor: actor });
  if (error) return { ok: false, code: "failed" };
  const result = answer(data);
  if (result["ok"] !== true) return { ok: false, code: adminError(result["error"]) };
  return { ok: true, ...parseAdminOverview(result) };
}

export async function charityAdminDonations(
  actor: string,
  limit: number,
  before: string | null,
): Promise<AdminAnswer<{ items: CharityAdminDonation[] }>> {
  const db = await service();
  const { data, error } = await db.rpc("charity_admin_donations", {
    p_actor: actor,
    p_limit: limit,
    // The generated type marks the argument as required; the function reads null as "from the newest".
    p_before: before as string,
  });
  if (error) return { ok: false, code: "failed" };
  const result = answer(data);
  if (result["ok"] !== true) return { ok: false, code: adminError(result["error"]) };
  return { ok: true, items: parseAdminDonations(result) };
}

export async function saveCharitySettings(
  actor: string,
  patch: CharitySettingsPatch,
  expectedVersion: number,
): Promise<AdminAnswer<{ version: number }>> {
  const db = await service();
  const body: Record<string, string | boolean | null | Record<string, string>> = {};
  if (patch.enabled !== undefined) body["enabled"] = patch.enabled;
  if (patch.rateEur !== undefined) body["rate_eur"] = patch.rateEur;
  if (patch.titles !== undefined) body["titles"] = { ...patch.titles };
  if (patch.descriptions !== undefined) body["descriptions"] = { ...patch.descriptions };
  if (patch.reportsPath !== undefined) body["reports_path"] = patch.reportsPath;
  const { data, error } = await db.rpc("charity_admin_settings_save", {
    p_actor: actor,
    p_patch: body,
    p_expected_version: expectedVersion,
  });
  if (error) return { ok: false, code: "failed" };
  const result = answer(data);
  if (result["ok"] !== true) return { ok: false, code: adminError(result["error"]) };
  const version = result["version"];
  return { ok: true, version: typeof version === "number" ? version : expectedVersion + 1 };
}
