// Read-only Customers page (Order 44). The list starts from the sign-in records, so every registered
// account appears even without a profile, wallet or order; names and statuses come from My Profile,
// balances from the wallet, completions from the shared Overview policy, activity from the existing reader. Nothing is written.
import { CUSTOMER_PAGE_SIZE, CUSTOMER_ROLE_PRIORITY, type CustomerRole, type CustomerCredits, type CustomerDetailsData, type CustomerRow, type CustomersData, type CustomerStatusFilter } from "./customers";
import { measureCustomer, scan } from "./reward-candidates.server";
import { readCompletedOrders, ownerCompletedCounts } from "./completed-orders.server";

type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Account { id: string; email: string; registeredAt: string | null; signInBlocked: boolean; emailConfirmed: boolean }
interface Profile { name: string; status: string | null; language: string | null }
const text = (v: unknown): string | null => typeof v === "string" && v ? v : null;

function account(u: Row): Account {
  const banned = text(u["banned_until"]);
  return {
    id: String(u["id"]), email: text(u["email"]) ?? "", registeredAt: text(u["created_at"]),
    signInBlocked: banned !== null && Date.parse(banned) > Date.now(),
    emailConfirmed: text(u["email_confirmed_at"]) !== null || text(u["confirmed_at"]) !== null,
  };
}
/** Every sign-in record, read in pages. */
async function allAccounts(db: Db): Promise<Account[]> {
  const found: Account[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error || !data || !Array.isArray(data.users)) throw new Error("unavailable");
    for (const u of data.users) found.push(account(u as Row));
    if (data.users.length === 0 || !data.nextPage) break;
  }
  return found;
}
const profile = (r: Row): Profile => ({ name: (text(r["display_name"]) ?? "").trim(), status: text(r["account_status"]), language: text(r["preferred_language"]) });
const PROFILE = "id,display_name,account_status,preferred_language";
async function allProfiles(db: Db): Promise<Map<string, Profile>> {
  const found = new Map<string, Profile>();
  await scan(db, "profiles", PROFILE, null, r => { found.set(String(r["id"]), profile(r)); });
  return found;
}
/** Role labels only; authorization remains in customers.functions.ts. No role means a customer account. */
async function accountRoles(db: Db, userId: string | null = null): Promise<Map<string, CustomerRole>> {
  const found = new Map<string, CustomerRole>();
  await scan(db, "user_roles", "id,user_id,role", userId, r => {
    const role = CUSTOMER_ROLE_PRIORITY.find(value => value === r["role"]);
    if (!role) throw new Error("unavailable");
    const id = String(r["user_id"]);
    const previous = found.get(id);
    if (!previous || CUSTOMER_ROLE_PRIORITY.indexOf(role) < CUSTOMER_ROLE_PRIORITY.indexOf(previous)) found.set(id, role);
  });
  return found;
}
/** Wallets of the given accounts; an account without a wallet simply has no entry. Null when unreadable. */
async function wallets(db: Db, ids: string[]): Promise<Map<string, CustomerCredits> | null> {
  const found = new Map<string, CustomerCredits>();
  const int = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : 0;
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.from("credit_wallets").select("user_id,balance,purchased_balance,reserved").in("user_id", ids.slice(i, i + 100));
    if (error || !Array.isArray(data)) return null;
    for (const r of data as Row[]) found.set(String(r["user_id"]), { bonus: int(r["balance"]), purchased: int(r["purchased_balance"]), reserved: int(r["reserved"]) });
  }
  return found;
}
const NO_WALLET: CustomerCredits = { bonus: 0, purchased: 0, reserved: 0 };
const row = (a: Account, p: Profile | undefined, credits: Map<string, CustomerCredits> | null, completedOrders: number | null, role: CustomerRole): CustomerRow => ({
  userId: a.id, role, name: p?.name ?? "", email: a.email, registeredAt: a.registeredAt, status: p?.status ?? null,
  signInBlocked: a.signInBlocked, credits: credits ? credits.get(a.id) ?? NO_WALLET : null, completedOrders,
});

export async function readCustomers(search: string, status: CustomerStatusFilter, page: number): Promise<CustomersData> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db: Db = supabaseAdmin;
  try {
    const [roles, accounts, profiles] = await Promise.all([accountRoles(db), allAccounts(db), allProfiles(db)]);
    const needle = search.toLowerCase();
    const exactId = UUID.test(search);
    const matching = accounts.filter(a => {
      const p = profiles.get(a.id);
      // Keep recorded profile status separate from the current sign-in restriction.
      if (status === "active" && (p?.status !== "active" || a.signInBlocked)) return false;
      if (status === "suspended" && p?.status !== "suspended" && !a.signInBlocked) return false;
      if (status === "deleted" && p?.status !== "deleted") return false;
      if (status === "none" && p?.status != null) return false;
      if (!needle) return true;
      if (exactId) return a.id.toLowerCase() === needle;
      return a.email.toLowerCase().includes(needle) || (p?.name ?? "").toLowerCase().includes(needle) || a.id.toLowerCase().includes(needle);
    }).sort((a, b) => (b.registeredAt ?? "").localeCompare(a.registeredAt ?? "") || a.id.localeCompare(b.id));
    const shown = matching.slice((page - 1) * CUSTOMER_PAGE_SIZE, page * CUSTOMER_PAGE_SIZE);
    const credits = await wallets(db, shown.map(a => a.id));
    const completed = await readCompletedOrders(db, shown.map(a => a.id)).catch(() => null);
    const rows = shown.map(a => row(a, profiles.get(a.id), credits, completed === null ? null : Object.values(ownerCompletedCounts(completed, a.id)).reduce((sum, n) => sum + n, 0), roles.get(a.id) ?? "customer"));
    return { allowed: true, unavailable: false, total: matching.length, page, rows };
  } catch { return { allowed: true, unavailable: true, total: 0, page: 1, rows: [] }; }
}

export async function readCustomerDetails(userId: string): Promise<CustomerDetailsData> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db: Db = supabaseAdmin;
  try {
    const { data: auth, error: authError } = await db.auth.admin.getUserById(userId);
    if (authError || !auth?.user) return { allowed: true, unavailable: false, customer: null };
    const roles = await accountRoles(db, userId);
    const { data: found, error: profileError } = await db.from("profiles").select(PROFILE).eq("id", userId).maybeSingle();
    if (profileError) throw new Error("unavailable");
    const p = found ? profile(found as Row) : undefined;
    const [credits, figures, completed] = await Promise.all([wallets(db, [userId]), measureCustomer(db, userId), readCompletedOrders(db, [userId]).catch(() => null)]);
    const counts = completed === null ? null : ownerCompletedCounts(completed, userId);
    const products = figures.products && counts ? {
      cards: { ...figures.products.cards, completed: counts.cards }, live: { ...figures.products.live, completed: counts.live },
      video: { ...figures.products.video, completed: counts.video }, books: { ...figures.products.books, completed: counts.books },
      other: { ...figures.products.other, completed: counts.other },
    } : null;
    const a = account(auth.user as Row);
    return { allowed: true, unavailable: false, customer: {
      ...row(a, p, credits, counts === null ? null : Object.values(counts).reduce((sum, n) => sum + n, 0), roles.get(a.id) ?? "customer"), hasProfile: p !== undefined, language: p?.language ?? null,
      emailConfirmed: a.emailConfirmed, activeDays: figures.activeDays, lastActivity: figures.lastActivity, products,
    } };
  } catch { return { allowed: true, unavailable: true, customer: null }; }
}
