// Administrator Activity Log: client-safe shapes, section grouping and filter rules.
// The database functions admin_activity_* decide what a caller may see; nothing here grants access.

export const ACTIVITY_PAGE_SIZE = 20;

/** Administration sections, each made of the technical prefixes its actions are recorded under. */
export const ACTIVITY_SECTIONS = {
  greeting_cards: ["user_card", "purge_card_draft", "settings", "first_free_greeting"],
  live_cards: ["live_card", "live_card_image", "live_greeting"],
  video_greetings: ["pvg_draft", "pvg_project"],
  memory_book: ["memory_book"],
  music: ["music", "shared_music"],
  voice: ["voice_model"],
  generators: ["generator"],
  storage: ["storage", "showcase_cleanup"],
  site_design: ["site_design"],
  announcement_ticker: ["announcement_ticker"],
  gift_cards: ["gift_card_design"],
  greeting_calendar: ["greeting_calendar"],
  support: ["support"],
  content_marking: ["content_marking"],
  staff_access: ["permission"],
  customers: ["dev_test_account"],
  prices: ["product"],
  credits: ["test_credits", "reward_credits"],
  provider_finance: ["provider_finance"],
  accounting: ["accounting"],
  charity: ["charity"],
} as const satisfies Record<string, readonly string[]>;

export type KnownActivitySection = keyof typeof ACTIVITY_SECTIONS;
export type ActivitySection = KnownActivitySection | "other";

export const ACTIVITY_SECTION_KEYS = Object.keys(ACTIVITY_SECTIONS) as KnownActivitySection[];

/** Sections whose records an Editor never receives; hidden from an Editor's section filter. */
export const FINANCIAL_ACTIVITY_SECTIONS: readonly ActivitySection[] = ["prices", "credits", "provider_finance", "accounting", "charity"];

const PREFIX_SECTION = new Map<string, KnownActivitySection>(
  ACTIVITY_SECTION_KEYS.flatMap((key) => ACTIVITY_SECTIONS[key].map((prefix) => [prefix, key] as const)),
);

export const activityPrefix = (action: string): string => action.split(".")[0] ?? "";

export function activitySection(action: string): ActivitySection {
  return PREFIX_SECTION.get(activityPrefix(action)) ?? "other";
}

/** Prefix filter for the database: a known section lists its prefixes, "other" excludes every known one. */
export function sectionPrefixes(section: string): { prefixes: string[]; exclude: boolean } | null {
  if (section === "other") return { prefixes: [...PREFIX_SECTION.keys()], exclude: true };
  const known = (ACTIVITY_SECTIONS as Record<string, readonly string[]>)[section];
  return known ? { prefixes: [...known], exclude: false } : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string): boolean => UUID.test(value.trim());

export interface ActivityFilterInput {
  employee: string;
  customer: string;
  action: string;
  section: string;
  /** Calendar days (YYYY-MM-DD) in the viewer's own timezone; both inclusive. */
  from: string;
  to: string;
}

export interface ActivityFilters {
  employee?: string;
  customer?: string;
  action?: string;
  section?: string;
  from?: string;
  to?: string;
}

function dayStart(day: string, addDays: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + addDays);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Only the filters that are set; the end day is included whole. */
export function buildActivityFilters(input: ActivityFilterInput): ActivityFilters {
  const out: ActivityFilters = {};
  const employee = input.employee.trim();
  const customer = input.customer.trim();
  if (employee) out.employee = employee;
  if (customer) out.customer = customer;
  if (input.action) out.action = input.action;
  if (input.section) out.section = input.section;
  const from = dayStart(input.from, 0);
  const to = dayStart(input.to, 1);
  if (from) out.from = from;
  if (to) out.to = to;
  return out;
}

export const activityPageCount = (total: number): number => Math.max(1, Math.ceil(Math.max(0, total) / ACTIVITY_PAGE_SIZE));

export interface ActivityRow {
  id: string;
  created_at: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  actor_user_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  affected_user_id: string | null;
  affected_email: string | null;
}

export interface ActivityPage {
  total: number;
  /** false for an Editor: financial records are left out. */
  full: boolean;
  rows: ActivityRow[];
}

export interface ActivityDetail {
  previous_data: string | null;
  new_data: string | null;
  /** true when money-related values were hidden. */
  redacted: boolean;
}
