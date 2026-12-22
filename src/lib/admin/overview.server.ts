// Admin → Overview, server side. Every figure comes from an existing order register, the authentication
// account list, confirmed credit purchases, or Accounting's own summaries. Nothing is written or consolidated.

import type { AdminMoneyMetric, AdminOverviewData } from "./overview";

// The project's typed client does not expose PostgREST's aggregate select syntax.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
type Row = Record<string, unknown>;
type Pair = { active: number | null; completed: number | null };

async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

async function counted(query: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> {
  const { count, error } = await query;
  if (error || typeof count !== "number") throw new Error("unavailable");
  return count;
}

/** Reads aggregate rows, never a whole growing table. */
async function aggregateRows(db: Loose, table: string, columns: string, order: string[], filter?: (query: Loose) => Loose): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    let query = db.from(table).select(columns);
    if (filter) query = filter(query);
    for (const column of order) query = query.order(column);
    const { data, error } = await query.range(from, from + 999);
    if (error) throw new Error("unavailable");
    const rows = (data ?? []) as Row[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

const key = (row: Row, session = "session_key"): string | null => {
  const user = row["user_id"];
  const attempt = row[session];
  return typeof user === "string" && typeof attempt === "string" ? `${user}|${attempt}` : null;
};

/** Create Card orders are attempt sessions; a card without one, or a wholly standalone draft, is its own order. */
async function createCardOrders(db: Loose): Promise<Pair> {
  const completedFilter = (query: Loose) => query.or("closed_at.not.is.null,completed_at.not.is.null,delivered_card_id.not.is.null");
  const [sessions, marked, byCards, standaloneCompleted, standaloneActive, standaloneDrafts, linkedRows, legacyRows] = await Promise.all([
    counted(db.from("user_card_attempt_sessions").select("id", { count: "exact", head: true })),
    aggregateRows(db, "user_card_attempt_sessions", "user_id,session_key", ["user_id", "session_key"], completedFilter),
    aggregateRows(db, "user_greeting_cards", "user_id,attempt_session_key,count()", ["user_id", "attempt_session_key"], (query) => query
      .not("attempt_session_key", "is", null).or("delivered_at.not.is.null,retention_started_at.not.is.null")),
    counted(db.from("user_greeting_cards").select("id", { count: "exact", head: true })
      .is("attempt_session_key", null).or("delivered_at.not.is.null,retention_started_at.not.is.null")),
    counted(db.from("user_greeting_cards").select("id", { count: "exact", head: true })
      .is("attempt_session_key", null).is("delivered_at", null).is("retention_started_at", null)
      .is("deleted_at", null).is("permanently_deleted_at", null)),
    counted(db.from("user_card_drafts").select("id", { count: "exact", head: true })
      .is("source_session_key", null).is("source_card_id", null).is("deleted_at", null).is("permanently_deleted_at", null)),
    aggregateRows(db, "user_card_attempt_sessions", "free_order_id", ["free_order_id"], (query) => query.not("free_order_id", "is", null)),
    aggregateRows(db, "orders", "status,count()", ["status"]),
  ]);

  const completedSessions = new Set<string>();
  for (const row of [...marked, ...byCards]) {
    const value = key(row, row["attempt_session_key"] === undefined ? "session_key" : "attempt_session_key");
    if (value) completedSessions.add(value);
  }

  // The earlier orders register is linked to an attempt session where one exists; never count that order twice.
  const linkedIds = linkedRows.map((row) => row["free_order_id"]).filter((id): id is string => typeof id === "string");
  const linkedByStatus = new Map<string, number>();
  for (let from = 0; from < linkedIds.length; from += 200) {
    const ids = linkedIds.slice(from, from + 200);
    const rows = await aggregateRows(db, "orders", "status,count()", ["status"], (query) => query.in("id", ids));
    for (const row of rows) linkedByStatus.set(String(row["status"]), Number(row["count"] ?? 0) + (linkedByStatus.get(String(row["status"])) ?? 0));
  }
  const activeLegacyStatuses = new Set(["draft", "awaiting_payment", "paid", "queued", "processing", "review"]);
  let activeLegacy = 0;
  let completedLegacy = 0;
  for (const row of legacyRows) {
    const status = String(row["status"]);
    const remaining = Number(row["count"] ?? 0) - (linkedByStatus.get(status) ?? 0);
    if (activeLegacyStatuses.has(status)) activeLegacy += remaining;
    if (status === "completed") completedLegacy += remaining;
  }

  return {
    active: sessions - completedSessions.size + standaloneActive + standaloneDrafts + activeLegacy,
    completed: completedSessions.size + standaloneCompleted + completedLegacy,
  };
}

async function liveCardOrders(userId: string): Promise<Pair> {
  const { requireLive, searchLiveOrders } = await import("./live-orders/orders.server");
  await requireLive(userId, "live_view");
  const activeStages = ["draft", "generating", "generated"] as const;
  const completedStages = ["completed", "delivered"] as const;
  const closedStages = ["deleted", "purging", "removed"] as const;
  const read = (stage: (typeof activeStages)[number] | (typeof completedStages)[number] | (typeof closedStages)[number]) =>
    searchLiveOrders({ field: null, value: "", stage, page: 0 });
  const [active, completed, closed] = await Promise.all([
    Promise.all(activeStages.map(read)), Promise.all(completedStages.map(read)), Promise.all(closedStages.map(read)),
  ]);
  return {
    active: active.reduce((sum, result) => sum + result.total, 0),
    // A deleted stage no longer says whether the order had first been completed; never invent that history.
    completed: closed.some((result) => result.total > 0) ? null : completed.reduce((sum, result) => sum + result.total, 0),
  };
}

async function videoGreetingOrders(userId: string): Promise<Pair> {
  const { requirePvg, searchPvgProjects } = await import("./pvg-projects/projects.server");
  await requirePvg(userId, "pvg_view");
  const [unfinished, failed, completed, deleted, removed] = await Promise.all([
    searchPvgProjects({ field: null, value: "", stage: "unfinished", page: 0 }),
    searchPvgProjects({ field: null, value: "", stage: "failed", page: 0 }),
    searchPvgProjects({ field: null, value: "", stage: "completed", page: 0 }),
    searchPvgProjects({ field: null, value: "", stage: "deleted", page: 0 }),
    searchPvgProjects({ field: null, value: "", stage: "removed", page: 0 }),
  ]);
  return {
    active: unfinished.total - failed.total,
    completed: deleted.total + removed.total > 0 ? null : completed.total,
  };
}

async function memoryBookOrders(db: Loose): Promise<Pair> {
  const [active, completed] = await Promise.all([
    counted(db.from("memory_book_projects").select("id", { count: "exact", head: true })
      .eq("status", "active").gt("expires_at", new Date().toISOString())),
    counted(db.from("memory_book_projects").select("id", { count: "exact", head: true }).eq("status", "completed")),
  ]);
  return { active, completed };
}

async function orderTotals(userId: string): Promise<Pair> {
  const db = await service();
  const [cards, live, videos, books] = await Promise.all([
    createCardOrders(db), liveCardOrders(userId), videoGreetingOrders(userId), memoryBookOrders(db),
  ]);
  const sum = (values: Array<number | null>): number | null => values.some((value) => value === null)
    ? null : (values as number[]).reduce((total, value) => total + value, 0);
  return {
    active: sum([cards.active, live.active, videos.active, books.active]),
    completed: sum([cards.completed, live.completed, videos.completed, books.completed]),
  };
}

/** Counts actual authentication accounts, following the provider's pages until the last one. */
async function registeredUsers(): Promise<number> {
  const db = await service();
  let total = 0;
  for (let page = 1; ; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error || !data) throw new Error("unavailable");
    const users = data.users ?? [];
    total += users.length;
    if (users.length < 1000) return total;
  }
}

/** Only a paid purchase with its confirmation timestamp counts; its separately recorded gift credits do not. */
async function creditsSold(): Promise<number> {
  const db = await service();
  const { data, error } = await db.from("credit_purchase_orders").select("status,credits.sum()")
    .eq("status", "paid").not("confirmed_at", "is", null);
  if (error || !Array.isArray(data)) throw new Error("unavailable");
  return data.reduce((sum: number, row: Row) => sum + Number(row["sum"] ?? 0), 0);
}

const money = (amounts: AdminMoneyMetric["amounts"], zeroCurrency: string): AdminMoneyMetric => ({ amounts, zeroCurrency });

/** Accounting supplies the figures and their completeness; this page never totals accounting records itself. */
async function financialTotals(userId: string): Promise<{ revenue: AdminMoneyMetric | null; costs: AdminMoneyMetric | null }> {
  const [{ accountingRights }, { financialsData }, { buildOverview }, { addAmounts }] = await Promise.all([
    import("../accounting/accounting.server"), import("../accounting/overview.server"),
    import("../accounting/overview"), import("../accounting/income"),
  ]);
  const rights = await accountingRights(userId);
  const data = await financialsData(userId, rights, {
    // This predates the service and leaves the existing 400-month accounting window enough room.
    period: "custom", from: "2000-01-01", to: new Date().toISOString().slice(0, 10), compare: false, purpose: "report",
  });
  const view = buildOverview(data);

  let revenue: AdminMoneyMetric | null = null;
  if (data.income?.ready && view.currencies.every((line) => line.income.unknown === 0)) {
    revenue = money(view.currencies.flatMap((line) => line.currency && line.income.amount !== null
      ? [{ currency: line.currency, amount: line.income.amount }] : []), data.reportingCurrency);
  }

  let costs: AdminMoneyMetric | null = null;
  const incompleteProvider = view.gaps.some((gap) => gap === "provider_missing" || gap === "provider_partial" || gap === "provider_unknown_ops");
  if (data.expenses?.ready && !incompleteProvider
    && view.currencies.every((line) => line.expenses.unknown === 0 && line.fees.unknown === 0)) {
    const amounts = view.currencies.flatMap((line) => {
      if (!line.currency) return [];
      // Fees + entered costs + provider consumption. Payments and top-ups are deliberately absent;
      // provider statements replace that month's provider figures, and estimates are not actual costs.
      const amount = addAmounts(addAmounts(addAmounts(addAmounts(null, line.fees.amount), line.expenses.amount), line.providerConfirmed), line.providerReported);
      return amount === null ? [] : [{ currency: line.currency, amount }];
    });
    costs = money(amounts, data.reportingCurrency);
  }
  return { revenue, costs };
}

export async function readAdminOverview(userId: string): Promise<AdminOverviewData> {
  const [orders, users, credits, financial] = await Promise.all([
    orderTotals(userId).catch((): Pair => ({ active: null, completed: null })),
    registeredUsers().catch(() => null),
    creditsSold().catch(() => null),
    financialTotals(userId).catch(() => ({ revenue: null, costs: null })),
  ]);
  return {
    activeOrders: orders.active,
    completedOrders: orders.completed,
    registeredUsers: users,
    creditsSold: credits,
    revenue: financial.revenue,
    costs: financial.costs,
  };
}
