// The saved administrative settings as marking really uses them (order 32): the icon appearance
// and the stricter rules. Read from the database at the moment of use — once for a release gate,
// once for a marking run — and never kept between requests, so a saved change applies to the
// next file and an old value is never used by mistake.
// Rules that hold here:
//   * A setting can only choose among official icon variants inside fixed limits, or make a rule
//     stricter ("review"). Nothing read here can remove a mandatory marking.
//   * Settings that cannot be read are never replaced by a guess: the caller holds the file
//     (release) or leaves the record waiting (processing).
//   * A changed setting never reopens a finished record: a file that was verified, or needed
//     nothing, under the rules of its time keeps that decision (ruleFor), and a marked copy is
//     never made again because the icon's appearance changed.
import { appearanceSchema, ratesSchema, rulesSchema, type MarkRates, type MarkRules } from "./admin-model";
import { DEFAULT_MARK_LOOK, type MarkLook } from "./icon";
import { MARKING_RULE_VERSION, aiInvolved, type Media, type Origin } from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

export interface MarkingPolicy {
  look: MarkLook;
  rules: MarkRules;
  rulesVersion: number;
}

// The rule version of a decision made under an administrator's "review" rule. It differs from
// the central version only for items the rule covers, so saving a rule never makes the decisions
// of other products or media stale.
export const REVIEW_RULE_VERSION = `${MARKING_RULE_VERSION}+review`;
export const REVIEW_REASON = "administrator_rule_review";
export const REVIEW_CLEARED = "review_cleared";

export async function readMarkingPolicy(): Promise<MarkingPolicy> {
  const db = await service();
  const { data, error } = await db.from("content_marking_admin_config").select("section, value, version").in("section", ["appearance", "rules"]);
  if (error) throw new Error("content_marking_config_unavailable");
  let look = DEFAULT_MARK_LOOK;
  let rules: MarkRules = {};
  let rulesVersion = 0;
  for (const row of (data ?? []) as Array<{ section: string; value: unknown; version: number }>) {
    if (row.section === "appearance") {
      // A stored appearance this version cannot read is drawn as the default icon, which is
      // always a permitted appearance.
      const parsed = appearanceSchema.safeParse(row.value);
      if (parsed.success) {
        const a = parsed.data;
        look = {
          solid: a.variant === "solid", specific: a.label === "specific", sizePercent: a.sizePercent, marginPercent: a.marginPercent,
          corner: a.corner, tone: a.autoContrast ? "auto" : a.fixedTone, version: Number(row.version) || 0,
        };
      }
    } else if (row.section === "rules") {
      // A stricter rule that cannot be read must not silently become the standard rule.
      const parsed = rulesSchema.safeParse(row.value);
      if (!parsed.success) throw new Error("content_marking_rules_unreadable");
      rules = parsed.data;
      rulesVersion = Number(row.version) || 0;
    }
  }
  return { look, rules, rulesVersion };
}

/** Only the appearance, for previews. Throws when it cannot be read. */
export const readMarkLook = async (): Promise<MarkLook> => (await readMarkingPolicy()).look;

export const productHasReview = (policy: MarkingPolicy | null | undefined, product: string): boolean =>
  !!policy && Object.values(policy.rules[product] ?? {}).some((mode) => mode === "review");

const underReview = (policy: MarkingPolicy | null | undefined, product: string, media: Media, origin: Origin): boolean => {
  if (!policy || !aiInvolved(origin) || (media !== "image" && media !== "video" && media !== "audio")) return false;
  return policy.rules[product]?.[media] === "review";
};

export interface RuleChoice {
  version: string;
  // True = this decision is sent to a person by an administrator's rule.
  review: boolean;
}

// Which rules one file of one item is decided by. The administrator's review rule applies to
// AI-involved content of its product and media type, except
//   * a file whose decision under the central rules is already finished (verified, or nothing
//     required): historical files are not held or processed again by a later rule, and
//   * a file an administrator has reviewed and confirmed (the review record is closed as
//     "review_cleared"): it is then marked by the central rules.
export async function ruleFor(
  policy: MarkingPolicy | null | undefined,
  item: { provenanceId: string; version: number; product: string; media: Media; origin: Origin },
  outputRef: string,
): Promise<RuleChoice> {
  const standard: RuleChoice = { version: MARKING_RULE_VERSION, review: false };
  if (!underReview(policy, item.product, item.media, item.origin)) return standard;
  const db = await service();
  const { data, error } = await db.from("content_marking_records").select("rule_version, status, failure_reason")
    .eq("provenance_id", item.provenanceId).eq("provenance_version", item.version).eq("output_ref", outputRef)
    .in("rule_version", [MARKING_RULE_VERSION, REVIEW_RULE_VERSION]);
  if (error) throw new Error("content_marking_unavailable");
  for (const row of (data ?? []) as Array<{ rule_version: string; status: string; failure_reason: string | null }>) {
    if (row.rule_version === MARKING_RULE_VERSION && ["verified", "not_required"].includes(row.status)) return standard;
    if (row.rule_version === REVIEW_RULE_VERSION && row.status === "superseded" && row.failure_reason === REVIEW_CLEARED) return standard;
  }
  return { version: REVIEW_RULE_VERSION, review: true };
}

// The calculation rates saved in the administration, as they are at this moment (order 32.2).
// A marking run reads them once and writes the rate of each engine it used into that run's own
// record, so a later change of a rate never changes an earlier estimate. Null = they cannot be
// read: the run then records no rate and its cost stays unknown, never guessed.
export async function readEngineRates(): Promise<MarkRates | null> {
  try {
    const db = await service();
    const { data, error } = await db.from("content_marking_admin_config").select("value").eq("section", "rates").maybeSingle();
    if (error) return null;
    const parsed = ratesSchema.safeParse(data?.value ?? {});
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
