import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { MANUAL_CONFIRM_WORD } from "@/lib/cleanup/manual-input";
import { cardStorageVerdict } from "./card-storage";
import type { CreateCardOrderDetails, CreateCardOrderSummary, CreateCardOrderVariant, CreateCardVariantStatus, CreateCardSearchResult } from "./card-orders";

const uuid = z.string().trim().regex(/^[0-9a-f-]{36}$/i, "invalid_id");
const orderKeyInput = z.string().trim().min(1).max(220);

async function isAdminOrSuper(userId: string): Promise<boolean> {
  const { getAdmin } = await import("./deleted-cards.server");
  const db = await getAdmin();
  const [a, s] = await Promise.all([
    db.rpc("has_role", { _user_id: userId, _role: "admin" }),
    db.rpc("has_role", { _user_id: userId, _role: "super_admin" }),
  ]);
  return a.data === true || s.data === true;
}

async function mapPool<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(2, items.length) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i]!);
    }
  }));
  return out;
}

/** All users, all ages and all states. Search covers order/user/card/draft IDs. */
export const findRecoverableCards = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ query: z.string().trim().max(120), direction: z.enum(["asc", "desc"]).optional(), page: z.number().int().min(0).max(100000).optional() }).parse(d))
  .handler(async ({ data, context }): Promise<CreateCardSearchResult> => {
    const { assertCanRecoverCards, recordAdminAction } = await import("./deleted-cards.server");
    const { searchCreateCardOrders } = await import("./card-orders.server");
    await assertCanRecoverCards(context.userId);
    const result = await searchCreateCardOrders(data.query, data.direction ?? "desc",data.page ?? 0);
    const full = await context.supabase.rpc("is_full_admin",{_user_id:context.userId});
    if (full.error || full.data !== true) { result.rows = result.rows.map(row => ({...row,paid_credits:null})); result.stats.purchased = null; }
    await recordAdminAction({ actorUserId: context.userId, action: "user_card.order_search", entityType: "create_card_order", next: { query: data.query || "(all)", results: result.total, page:data.page ?? 0 } });
    return result;
  });

/** Expands one order and physically inspects every variant, without a 12-item cap. */
export const getCreateCardOrderDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ orderKey: orderKeyInput, page:z.number().int().min(0).max(100000).optional() }).parse(d))
  .handler(async ({ data, context }): Promise<CreateCardOrderDetails> => {
    const { assertCanRecoverCards, getAdmin } = await import("./deleted-cards.server");
    const { findCreateCardOrder } = await import("./card-orders.server");
    const { inspectCard } = await import("./card-storage.server");
    await assertCanRecoverCards(context.userId);
    const order = await findCreateCardOrder(data.orderKey,{page:data.page ?? 0});
    if (!order) throw new Error("order_not_found");
    const db = await getAdmin();
    const ownKeys = [...new Set([...order.cards.map(c => c.attempt_session_key),...order.drafts.map(d => d.source_session_key)].filter((key): key is string => Boolean(key)))];
    const ownContexts = ownKeys.length ? await db.from("user_card_attempt_sessions").select("session_key,generation_package_id,closed_at,delivery_channel").eq("user_id",order.user_id).in("session_key",ownKeys) : {data:[],error:null};
    if (ownContexts.error) throw new Error("orders_unavailable");
    const contexts = new Map((ownContexts.data ?? []).map(row => [row.session_key,row]));
    const { independentCardStatus } = await import("./card-order-policy");
    const [purger, draftAdmin] = await Promise.all([isAdminOrSuper(context.userId), db.rpc("staff_section", { _section: "user_drafts", _user_id: context.userId })]);
    const generationIds = [...order.cards.map((c) => c.id), ...order.drafts.map((d) => d.source_card_id).filter((x): x is string => !!x)];
    const { data: logs, error: logError } = generationIds.length
      ? await db.from("create_card_generation_log").select("card_id, saved_at, requested_at").in("card_id", generationIds)
      : { data: [], error: null };
    if (logError) throw new Error(logError.message);
    const generatedAt = new Map<string, string>();
    for (const log of logs ?? []) {
      if (log.card_id && log.saved_at) generatedAt.set(log.card_id, log.saved_at);
      else if (log.card_id && !generatedAt.has(log.card_id)) generatedAt.set(log.card_id, log.requested_at);
    }

    type Item = { id: string; kind: "card" | "draft"; card?: (typeof order.cards)[number]; draft?: (typeof order.drafts)[number] };
    const items: Item[] = [
      ...order.cards.map((card): Item => ({ id: card.id, kind: "card", card })),
      ...order.drafts.filter((draft) => !draft.restored_to_card_id).map((draft): Item => ({ id: draft.id, kind: "draft", draft })),
    ];
    const variants = await mapPool(items, async (item): Promise<CreateCardOrderVariant> => {
      const card = item.card;
      const draft = item.draft;
      const ownKey = card?.attempt_session_key ?? draft?.source_session_key;
      const own = ownKey ? contexts.get(ownKey) : null;
      const independent = Boolean(card?.generation_package_id || own?.generation_package_id);
      const isDelivered = Boolean(card && (independent ? card.delivered_at : order.delivery_identity_reliable && order.delivered_card_id === card.id));
      const deliveredFinalBucket = card?.delivered_final_storage_bucket ?? card?.final_storage_bucket ?? null;
      const deliveredFinalPath = card?.delivered_final_storage_path ?? card?.final_storage_path ?? null;
      const storage = card
        ? await inspectCard({ storage_bucket: card.storage_bucket, storage_path: card.storage_path, final_storage_bucket: deliveredFinalBucket, final_storage_path: deliveredFinalPath })
        : await (async () => {
            const source = await inspectCard({ storage_bucket: draft!.source_storage_bucket, storage_path: draft!.source_storage_path, final_storage_bucket: null, final_storage_path: null });
            if (source.verdict === "original_only") return source;
            return inspectCard({ storage_bucket: draft!.storage_bucket, storage_path: draft!.storage_path, final_storage_bucket: null, final_storage_path: null });
          })();
      const permanentlyDeleted = card?.permanently_deleted_at ?? draft?.permanently_deleted_at ?? null;
      const selected = !independent && Boolean(card && order.session?.card_id === card.id && order.status === "in_progress");
      let status: CreateCardVariantStatus;
      if (independent && card) status = independentCardStatus(card,own?.delivery_channel ?? null,Date.now());
      else if (permanentlyDeleted) status = "unavailable";
      else if (draft) status = "draft";
      else if (["completed","expired","historical_closed"].includes(order.status)) status = isDelivered ? (order.delivery_channel === "share" || card?.is_shared ? "shared" : "downloaded") : "historical";
      else if (card?.deleted_at) status = "deleted";
      else if (card?.recovered_at) status = "restored";
      else status = "unfinished";
      const expired = Boolean(card?.purge_after && (card.delivered_at || card.deleted_at) && Date.parse(card.purge_after)<=Date.now());
      const canRecover = independent ? !permanentlyDeleted && !expired && (isDelivered ? cardStorageVerdict(null,storage.final) === "final" : cardStorageVerdict(storage.original,null) === "original_only") : !permanentlyDeleted && (order.status === "in_progress"
        ? storage.verdict === "final" || storage.verdict === "original_only"
        : isDelivered && cardStorageVerdict(null, storage.final) === "final");
      const recoveryReason = canRecover ? null : expired ? "expired" : permanentlyDeleted ? "permanently_deleted" : order.status === "completed" && !isDelivered ? "completed_unselected" : order.status === "completed" && !order.delivery_identity_reliable ? "delivered_variant_unknown" : order.status === "completed" ? "delivered_final_unavailable" : "storage_unavailable";
      const deadlines = [card?.purge_after ?? null, draft?.purge_after ?? null, draft?.order_purge_after ?? null].filter((x): x is string => !!x && Number.isFinite(Date.parse(x)));
      return {
        id: item.id,
        kind: item.kind,
        source_card_id: draft?.source_card_id ?? null,
        title: card?.title ?? null,
        session_key: card?.attempt_session_key ?? draft?.source_session_key ?? null,
        recovery_mode: canRecover ? (isDelivered ? "redownload" : "edit") : null,
        created_at: generatedAt.get(card?.id ?? draft?.source_card_id ?? "") ?? card?.created_at ?? draft!.created_at,
        status,
        selected,
        deleted_at: card?.deleted_at ?? draft?.deleted_at ?? null,
        delivered_at: isDelivered ? card?.delivered_at ?? order.completed_at : null,
        recovered_at: card?.recovered_at ?? null,
        purge_after: deadlines.length ? new Date(Math.min(...deadlines.map(Date.parse))).toISOString() : null,
        permanently_deleted_at: permanentlyDeleted,
        has_final: Boolean(storage.final),
        storage,
        can_recover: canRecover,
        recovery_reason: recoveryReason,
        can_purge: card ? purger : draftAdmin.data === true,
        in_use: selected,
      };
    });
    variants.sort((a, b) => a.created_at.localeCompare(b.created_at));
    const { session: _session, cards: _cards, drafts: _drafts, ...summary } = order;
    const full = await context.supabase.rpc("is_full_admin",{_user_id:context.userId});
    return { ...summary,paid_credits:full.data === true && !full.error ? summary.paid_credits : null, variants };
  });

async function recoverVariant(input: { actorUserId: string; orderKey: string; imageId: string; kind: "card" | "draft"; reason: string | null }) {
  const { assertCanRecoverCards, getAdmin, recordAdminAction, recoverCardForOwner } = await import("./deleted-cards.server");
  const { findCreateCardOrder } = await import("./card-orders.server");
  const { inspectCard, inspectFile, repairCopies } = await import("./card-storage.server");
  await assertCanRecoverCards(input.actorUserId);
  const order = await findCreateCardOrder(input.orderKey,{imageId:input.imageId});
  if (!order) throw new Error("order_not_found");
  const db = await getAdmin();

  const selectedCard = input.kind === "card" ? order.cards.find(c => c.id === input.imageId) : null;
  const selectedDraft = input.kind === "draft" ? order.drafts.find(d => d.id === input.imageId) : null;
  const ownKey = selectedCard?.attempt_session_key ?? selectedDraft?.source_session_key;
  const own = ownKey ? await db.from("user_card_attempt_sessions").select("id,generation_package_id,closed_at").eq("user_id",order.user_id).eq("session_key",ownKey).maybeSingle() : {data:null,error:null};
  if (own.error) throw new Error("orders_unavailable");
  if (selectedCard?.generation_package_id || own.data?.generation_package_id) {
    let card = selectedCard;
    if (!card && selectedDraft?.source_card_id) {
      const original = await db.from("user_greeting_cards").select("*").eq("id",selectedDraft.source_card_id).eq("user_id",order.user_id).eq("generation_package_id",order.package_id!).maybeSingle();
      if (original.error) throw new Error("orders_unavailable");
      card = original.data as unknown as typeof selectedCard;
    }
    if (!card || card.permanently_deleted_at) throw new Error("card_not_found");
    if (card.purge_after && (card.delivered_at || card.deleted_at) && Date.parse(card.purge_after)<=Date.now()) throw new Error("card_expired");
    if (own.data?.closed_at && !card.delivered_at) throw new Error("order_already_completed");
    const delivered = Boolean(card.delivered_at);
    const file = delivered
      ? await inspectFile(card.delivered_final_storage_bucket ?? card.final_storage_bucket,card.delivered_final_storage_path ?? card.final_storage_path)
      : await inspectFile(card.storage_bucket,card.storage_path);
    if (cardStorageVerdict(delivered ? null : file,delivered ? file : null) !== (delivered ? "final" : "original_only")) throw new Error("storage_unavailable");
    const cleanup = await db.from("cleanup_operations").select("status").eq("entity_type","card").eq("entity_id",card.id).maybeSingle();
    if (cleanup.error || cleanup.data?.status === "IN_PROGRESS") throw new Error("card_state_changed");
    const repair = await repairCopies(file);
    if (repair?.startsWith("restore_failed:")) throw new Error("storage_unavailable");
    let update = db.from("user_greeting_cards").update({deleted_at:null,deleted_by:null,recovered_at:new Date().toISOString(),recovered_by:input.actorUserId}).eq("id",card.id).eq("user_id",order.user_id).eq("generation_package_id",order.package_id!).is("permanently_deleted_at",null);
    update = card.deleted_at ? update.eq("deleted_at",card.deleted_at) : update.is("deleted_at",null);
    update = card.delivered_at ? update.eq("delivered_at",card.delivered_at) : update.is("delivered_at",null);
    update = card.purge_after ? update.eq("purge_after",card.purge_after) : update.is("purge_after",null);
    const written = await update.select("id");
    if (written.error || !written.data?.length) throw new Error("card_state_changed");
    if (selectedDraft) {
      const linked = await db.from("user_card_drafts").update({restored_to_card_id:card.id,restored_at:new Date().toISOString(),restored_by:input.actorUserId}).eq("id",selectedDraft.id).eq("user_id",order.user_id).is("restored_to_card_id",null);
      if (linked.error) throw new Error("card_state_changed");
    }
    await recordAdminAction({actorUserId:input.actorUserId,action:"user_card.independent_recovered",entityType:"user_greeting_card",entityId:card.id,affectedUserId:order.user_id,previous:{deleted_at:card.deleted_at,purge_after:card.purge_after},next:{reason:input.reason,repair,package_unchanged:true,retention_unchanged:true,credits_charged:0,editing_reopened:!delivered}});
    return {ok:true as const,mode:delivered ? "redownload" as const : "edit" as const,purgeAfter:card.purge_after,verdict:delivered ? "final" as const : "original_only" as const,repairs:repair ? [repair] : []};
  }

  if (order.status === "completed") {
    if (input.kind !== "card" || !order.delivery_identity_reliable || order.delivered_card_id !== input.imageId) throw new Error("completed_order_only_delivered_variant");
    const card = order.cards.find((c) => c.id === input.imageId);
    if (!card || card.permanently_deleted_at) throw new Error("card_not_found");
    const bucket = card.delivered_final_storage_bucket ?? card.final_storage_bucket;
    const path = card.delivered_final_storage_path ?? card.final_storage_path;
    if (!path) throw new Error("delivered_final_unavailable");
    const final = await inspectFile(bucket, path);
    if (cardStorageVerdict(null, final) !== "final") throw new Error("delivered_final_unavailable");
    const repair = await repairCopies(final);
    if (!card.delivered_final_storage_path) {
      const { error } = await db.from("user_greeting_cards").update({ delivered_final_storage_bucket: bucket, delivered_final_storage_path: path }).eq("id", card.id).is("delivered_final_storage_path", null);
      if (error) throw new Error(error.message);
    }
    const res = await recoverCardForOwner(card.id, input.actorUserId, input.reason);
    await recordAdminAction({ actorUserId: input.actorUserId, action: "user_card.delivered_variant_recovered", entityType: "create_card_order", entityId: order.id, affectedUserId: order.user_id, next: { card_id: card.id, final_path: path, repair, retention_unchanged: true, editing_reopened: false } });
    return { ...res, mode: "redownload" as const, verdict: "final" as const, repairs: repair ? [repair] : [] };
  }

  if (order.session?.closed_at) throw new Error("order_already_completed");
  if (input.kind === "card") {
    const card = order.cards.find((c) => c.id === input.imageId);
    if (!card || card.permanently_deleted_at) throw new Error("card_not_found");
    const inv = await inspectCard({ ...card, final_storage_bucket: null, final_storage_path: null });
    if (inv.verdict === "none") throw new Error("Card file is no longer available in storage.");
    if (inv.verdict === "unknown") throw new Error("storage_check_unavailable");
    const repair = await repairCopies(inv.original);
    const now = new Date().toISOString();
    const { error } = await db.from("user_greeting_cards").update({ deleted_at: null, deleted_by: null, recovered_at: now, recovered_by: input.actorUserId }).eq("id", card.id).eq("user_id", order.user_id).is("permanently_deleted_at", null);
    if (error) throw new Error(error.message);
    if (order.session) {
      const { data: selected, error: selectError } = await db.from("user_card_attempt_sessions").update({ card_id: card.id, selected_at_ms: Date.now(), updated_at: now }).eq("id", order.session.id).is("closed_at", null).select("id");
      if (selectError) throw new Error(selectError.message);
      if (!selected?.length) throw new Error("order_already_completed");
    }
    await recordAdminAction({ actorUserId: input.actorUserId, action: "user_card.open_order_variant_recovered", entityType: "create_card_order", entityId: order.id, affectedUserId: order.user_id, previous: { deleted_at: card.deleted_at, purge_after: card.purge_after }, next: { card_id: card.id, selected: true, credits_charged: 0, repair, reason: input.reason } });
    return { ok: true as const, mode: "edit" as const, purgeAfter: card.purge_after, verdict: inv.verdict, repairs: repair ? [repair] : [] };
  }

  const draft = order.drafts.find((d) => d.id === input.imageId);
  if (!draft || draft.permanently_deleted_at || draft.restored_to_card_id) throw new Error("draft_not_found");
  if (!draft.user_id || !draft.source_card_id || !draft.source_session_key || !order.session || order.session.closed_at) throw new Error("draft_order_unavailable");
  const source = await inspectFile(draft.source_storage_bucket, draft.source_storage_path);
  const draftCopy = await inspectFile(draft.storage_bucket, draft.storage_path);
  const sourceAvailable = cardStorageVerdict(source, null) === "original_only";
  const original = sourceAvailable ? source : draftCopy;
  if (cardStorageVerdict(original, null) === "none") throw new Error("Card file is no longer available in storage.");
  if (cardStorageVerdict(original, null) === "unknown") throw new Error("storage_check_unavailable");
  const repair = await repairCopies(original);
  const chosenBucket = sourceAvailable ? draft.source_storage_bucket ?? "user-greeting-cards" : draft.storage_bucket;
  const chosenPath = sourceAvailable ? draft.source_storage_path! : draft.storage_path;
  const existing = order.cards.find((c) => c.id === draft.source_card_id);
  if (existing && (existing.storage_bucket !== chosenBucket || existing.storage_path !== chosenPath)) throw new Error("draft_identity_conflict");
  const cardId = existing?.id ?? draft.source_card_id;
  const now = new Date().toISOString();
  if (!existing) {
    const { data: log } = await db.from("create_card_generation_log").select("saved_at").eq("card_id", draft.source_card_id).order("saved_at", { ascending: false }).limit(1).maybeSingle();
    const { error } = await db.from("user_greeting_cards").insert({
      id: draft.source_card_id,
      user_id: draft.user_id,
      status: "preview",
      prompt: draft.prompt,
      keywords: draft.keywords ?? [],
      greeting_text: draft.greeting_text ?? "",
      greeting_mode: "manual",
      language: "en",
      text_design: {},
      storage_bucket: chosenBucket,
      storage_path: chosenPath,
      storage_routing: chosenBucket === "r2" ? "r2" : "legacy",
      attempt_session_key: draft.source_session_key,
      created_at: log?.saved_at ?? draft.created_at,
      recovered_at: now,
      recovered_by: input.actorUserId,
    });
    if (error) throw new Error(error.message);
  } else {
    const { error } = await db.from("user_greeting_cards").update({ deleted_at: null, deleted_by: null, recovered_at: now, recovered_by: input.actorUserId }).eq("id", existing.id);
    if (error) throw new Error(error.message);
  }
  // Keep the draft as a linked storage/audit record, not a second generation.
  // Parent-card cleanup covers both this working copy and the original file.
  const { error: draftUpdateError } = await db.from("user_card_drafts").update({ restored_to_card_id: cardId, restored_at: now, restored_by: input.actorUserId }).eq("id", draft.id).is("restored_to_card_id", null);
  if (draftUpdateError) throw new Error(draftUpdateError.message);
  const { data: selected, error: selectError } = await db.from("user_card_attempt_sessions").update({ card_id: cardId, selected_at_ms: Date.now(), updated_at: now }).eq("id", order.session.id).is("closed_at", null).select("id");
  if (selectError) throw new Error(selectError.message);
  if (!selected?.length) throw new Error("order_already_completed");
  await recordAdminAction({ actorUserId: input.actorUserId, action: "user_card.draft_recovered_to_order", entityType: "create_card_order", entityId: order.id, affectedUserId: order.user_id, previous: { draft_id: draft.id, source_card_id: draft.source_card_id }, next: { card_id: cardId, selected: true, credits_charged: 0, files_deleted: false, repair, reason: input.reason } });
  return { ok: true as const, mode: "edit" as const, purgeAfter: draft.purge_after ?? draft.order_purge_after, verdict: "original_only" as const, repairs: repair ? [repair] : [] };
}

export const recoverCardVariant = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ orderKey: orderKeyInput, imageId: uuid, kind: z.enum(["card", "draft"]), reason: z.string().trim().max(300).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    try { return await recoverVariant({ actorUserId: context.userId, orderKey: data.orderKey, imageId: data.imageId, kind: data.kind, reason: data.reason ?? null }); }
    catch (error) {
      const { recordAdminAction } = await import("./deleted-cards.server");
      await recordAdminAction({actorUserId:context.userId,action:"user_card.recovery_refused",entityType:"user_greeting_card",entityId:data.imageId,next:{order_key:data.orderKey,code:error instanceof Error ? error.message.slice(0,100) : "recovery_failed"}});
      throw error;
    }
  });

/** Backward-compatible card action, now subject to the same order rules. */
export const recoverCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ cardId: uuid, reason: z.string().trim().max(300).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const { orderKeyForCard } = await import("./card-orders.server");
    const key = await orderKeyForCard(data.cardId);
    if (!key) throw new Error("card_not_found");
    return recoverVariant({ actorUserId: context.userId, orderKey: key, imageId: data.cardId, kind: "card", reason: data.reason ?? null });
  });

async function purgeVariant(input: { actorUserId: string; orderKey: string; imageId: string; kind: "card" | "draft" }) {
  const { getAdmin, recordAdminAction } = await import("./deleted-cards.server");
  const { findCreateCardOrder } = await import("./card-orders.server");
  const { adminManualPurge } = await import("@/lib/cleanup/manual.server");
  const order = await findCreateCardOrder(input.orderKey,{imageId:input.imageId});
  if (!order) throw new Error("order_not_found");
  const db = await getAdmin();

  if (input.kind === "draft") {
    // Existing draft permissions and the explicit 30-day retirement rule stay
    // intact. Active drafts are retired first; physical deletion is due later.
    const { data: allowed } = await db.rpc("staff_section", { _section: "user_drafts", _user_id: input.actorUserId });
    if (allowed !== true) throw new Error("forbidden");
    const draft = order.drafts.find((d) => d.id === input.imageId);
    if (!draft) throw new Error("draft_not_found");
    if (draft.restored_to_card_id) throw new Error("draft_parent_cleanup_required");
    if (draft.permanently_deleted_at) return { outcome: "SKIPPED" as const, counts: null };
    if (!draft.deleted_at) {
      const { data: retired, error } = await db.rpc("retire_card_drafts", { _ids: [draft.id], _actor: input.actorUserId });
      if (error) throw new Error(error.message);
      await recordAdminAction({ actorUserId: input.actorUserId, action: "user_card.order_draft_retired", entityType: "user_card_draft", entityId: draft.id, affectedUserId: draft.user_id, previous: { deleted_at: null }, next: { retired, files_deleted: false } });
      return { outcome: "REFUSED_RETENTION" as const, counts: null };
    }
    return adminManualPurge({ type: "card_draft", id: draft.id, actorUserId: input.actorUserId, affectedUserId: draft.user_id, allowBeforeRetention: false, auditAction: "user_card.order_draft_purged", auditEntityType: "user_card_draft" });
  }

  if (!(await isAdminOrSuper(input.actorUserId))) throw new Error("forbidden");
  const card = order.cards.find((c) => c.id === input.imageId);
  if (!card) throw new Error("card_not_found");
  if (card.permanently_deleted_at) return { outcome: "SKIPPED" as const, counts: null };

  // If the selected image in an open order is deleted, atomically move the
  // durable selection to another valid variant (or clear it) before cleanup.
  if (!card.generation_package_id && order.status === "in_progress" && order.session?.card_id === card.id) {
    const replacements = await db.from("user_greeting_cards").select("id").eq("user_id",order.user_id).eq("attempt_session_key",card.attempt_session_key!).is("generation_package_id",null).neq("id",card.id).is("deleted_at",null).is("delivered_at",null).is("permanently_deleted_at",null).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(1);
    if (replacements.error) throw new Error("orders_unavailable");
    const replacement = replacements.data?.[0];
    const { data: changed, error } = await db.from("user_card_attempt_sessions").update({ card_id: replacement?.id ?? null, selected_at_ms: Date.now(), updated_at: new Date().toISOString() }).eq("id", order.session.id).is("closed_at", null).eq("card_id", card.id).select("id");
    if (error) throw new Error(error.message);
    if (!changed?.length) throw new Error("active_variant_changed_retry");
    await recordAdminAction({ actorUserId: input.actorUserId, action: "user_card.active_variant_reassigned", entityType: "create_card_order", entityId: order.id, affectedUserId: order.user_id, previous: { card_id: card.id }, next: { card_id: replacement?.id ?? null, other_variants_preserved: true } });
  }

  const now = new Date().toISOString();
  const patch: { deleted_at: string; deleted_by?: string; is_shared: boolean } = { deleted_at: card.deleted_at ?? now, is_shared: false };
  if (!card.deleted_at) patch.deleted_by = input.actorUserId;
  const { error } = await db.from("user_greeting_cards").update(patch).eq("id", card.id).eq("user_id", order.user_id).is("permanently_deleted_at", null);
  if (error) throw new Error(error.message);
  await recordAdminAction({ actorUserId: input.actorUserId, action: "user_card.variant_purge_prepared", entityType: "create_card_order", entityId: order.id, affectedUserId: order.user_id, previous: { card_id: card.id, deleted_at: card.deleted_at, is_shared: card.is_shared }, next: { deleted_at: card.deleted_at ?? now, only_this_variant: true } });
  return adminManualPurge({ type: "card", id: card.id, actorUserId: input.actorUserId, affectedUserId: card.user_id, allowBeforeRetention: true, auditAction: "user_card.variant_purged", auditEntityType: "user_greeting_card" });
}

export const purgeCardVariant = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ orderKey: orderKeyInput, imageId: uuid, kind: z.enum(["card", "draft"]), confirm: z.literal(MANUAL_CONFIRM_WORD) }).parse(d))
  .handler(async ({ data, context }) => purgeVariant({ actorUserId: context.userId, orderKey: data.orderKey, imageId: data.imageId, kind: data.kind }));

/** Backward-compatible card purge, using the same variant-safe implementation. */
export const purgeCardPermanently = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ cardId: uuid, confirm: z.literal(MANUAL_CONFIRM_WORD) }).parse(d))
  .handler(async ({ data, context }) => {
    const { orderKeyForCard } = await import("./card-orders.server");
    const key = await orderKeyForCard(data.cardId);
    if (!key) throw new Error("card_not_found");
    return purgeVariant({ actorUserId: context.userId, orderKey: key, imageId: data.cardId, kind: "card" });
  });

export type RecoveryGrantRow = { user_id: string; email: string | null; granted_at: string };
async function assertAdminOnly(userId: string) {
  if (!(await isAdminOrSuper(userId))) throw new Error("forbidden");
}

/** Assistants holding the restricted card-recovery permission. */
export const listRecoveryGrants = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<RecoveryGrantRow[]> => {
    await assertAdminOnly(context.userId);
    const { getAdmin } = await import("./deleted-cards.server");
    const db = await getAdmin();
    const { data, error } = await db.from("admin_permissions").select("user_id, granted_at").eq("permission", "card_recovery");
    if (error) throw new Error(error.message);
    return Promise.all((data ?? []).map(async (r) => {
      const { data: u } = await db.auth.admin.getUserById(r.user_id);
      return { user_id: r.user_id, email: u?.user?.email ?? null, granted_at: r.granted_at };
    }));
  });

/** Admin/Super Admin grant or revoke recovery for one Editor (assistant). */
export const setRecoveryGrant = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ userId: uuid, grant: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdminOnly(context.userId);
    const { getAdmin, recordAdminAction } = await import("./deleted-cards.server");
    const db = await getAdmin();
    if (data.grant) {
      const { data: isEditor } = await db.rpc("has_role", { _user_id: data.userId, _role: "editor" });
      if (isEditor !== true) throw new Error("assistant_must_be_editor");
      const { error } = await db.from("admin_permissions").upsert({ user_id: data.userId, permission: "card_recovery", granted_by: context.userId }, { onConflict: "user_id,permission" });
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from("admin_permissions").delete().eq("user_id", data.userId).eq("permission", "card_recovery");
      if (error) throw new Error(error.message);
    }
    await recordAdminAction({ actorUserId: context.userId, action: data.grant ? "permission.card_recovery_granted" : "permission.card_recovery_revoked", entityType: "admin_permission", entityId: data.userId, affectedUserId: data.userId });
    return { ok: true as const };
  });

/** Short-lived signed URL: exact delivered final, otherwise the original variant. */
export const getCardThumbnail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ cardId: uuid, draft: z.boolean().optional() }).parse(d))
  .handler(async ({ data, context }): Promise<{ url: string | null; kind: "final" | "original" | null }> => {
    const { assertCanRecoverCards, getAdmin } = await import("./deleted-cards.server");
    await assertCanRecoverCards(context.userId);
    const { signedCustomerUrl } = await import("@/lib/storage/customer-files.server");
    const db = await getAdmin();
    if (data.draft) {
      const { data: d } = await db.from("user_card_drafts").select("storage_bucket, storage_path, permanently_deleted_at").eq("id", data.cardId).maybeSingle();
      const url = d && !d.permanently_deleted_at ? await signedCustomerUrl(d.storage_bucket, d.storage_path, 600).catch(() => null) : null;
      return url ? { url, kind: "original" } : { url: null, kind: null };
    }
    const { data: row, error } = await db.from("user_greeting_cards").select("storage_bucket, storage_path, final_storage_bucket, final_storage_path, delivered_final_storage_bucket, delivered_final_storage_path, delivered_media_type, delivered_at, permanently_deleted_at").eq("id", data.cardId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row || row.permanently_deleted_at) return { url: null, kind: null };
    if (row.delivered_at) {
      const bucket = row.delivered_media_type === "video/mp4" ? row.final_storage_bucket : row.delivered_final_storage_bucket ?? row.final_storage_bucket;
      const path = row.delivered_media_type === "video/mp4" ? row.final_storage_path : row.delivered_final_storage_path ?? row.final_storage_path;
      const fin = await signedCustomerUrl(bucket, path, 600).catch(() => null);
      return fin ? { url: fin, kind: "final" } : { url: null, kind: null };
    }
    const orig = await signedCustomerUrl(row.storage_bucket, row.storage_path, 600).catch(() => null);
    return orig ? { url: orig, kind: "original" } : { url: null, kind: null };
  });

/** Existing music history, projected to the caller's actual financial rights. No provider call. */
export const getAdministrativeCardMusicHistory = createServerFn({method:"POST"})
  .middleware([requireSupabaseAuth])
  .inputValidator((d:unknown) => z.object({ownerId:uuid,sessionKey:z.string().min(1).max(64)}).parse(d))
  .handler(async ({data,context}) => {
    const {assertCanRecoverCards} = await import("./deleted-cards.server");
    await assertCanRecoverCards(context.userId);
    const {ownMusicOrder,readMusicHistory} = await import("@/lib/music/operations.server");
    const order = await ownMusicOrder(data.ownerId,data.sessionKey);
    const items = await readMusicHistory({orderId:order.id,ownerId:data.ownerId,origin:"customer"});
    const full = await context.supabase.rpc("is_full_admin",{_user_id:context.userId});
    if (!full.error && full.data === true) return {financial:true as const,items};
    return {financial:false as const,items:items.map(item => ({id:item.id,title:item.title,createdAt:item.createdAt,kind:item.kind,language:item.language,status:item.status,duration:item.duration,selected:item.selected,includedInMp4:item.includedInMp4,deadline:item.deadline,bucket:item.bucket,path:item.path,primary:item.primary,backup:item.backup,checksumVerified:item.checksumVerified,url:item.url}))};
  });
