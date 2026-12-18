// Gift card design library, server side: who may manage it, the list the
// store offers, and every change an administrator can make. The tables are
// closed to browsers; files are written only through the shared system-file
// writer (R2 primary, B2 backup queue) under system/gift-cards/designs/.
import {
  EMPTY_GIFT_CATALOG, GIFT_DESIGN_CATEGORY_MAX, GIFT_DESIGN_MAX_BYTES, GIFT_DESIGN_MIN_WIDTH, GIFT_DESIGN_NAME_MAX,
  DEFAULT_GIFT_BACK_LAYOUT, DEFAULT_GIFT_LAYOUT, GIFT_DESIGN_PERMISSION, NO_GIFT_DESIGN_RIGHTS, readGiftLayout,
  type GiftDesignAdmin, type GiftDesignCatalog, type GiftDesignRights, type GiftDesignRole, type GiftLayout,
} from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function service(): Promise<any> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** Rights of one signed-in user, read fresh on every request. Unreadable rights are no rights. */
export async function giftDesignRights(userId: string): Promise<GiftDesignRights> {
  try {
    const { staffStanding } = await import("@/lib/admin/generators/permissions.server");
    const standing = await staffStanding(userId);
    if (standing.superAdmin) return { allowed: true, superAdmin: true };
    if (!standing.role) return NO_GIFT_DESIGN_RIGHTS;
    return { allowed: standing.permissions.includes(GIFT_DESIGN_PERMISSION), superAdmin: false };
  } catch (err) {
    console.error("Gift card design rights could not be read; nothing is allowed.", err);
    return NO_GIFT_DESIGN_RIGHTS;
  }
}

export async function audit(actor: string, action: string, entityId: string | null, previous: unknown, next: unknown): Promise<void> {
  try {
    const { recordAdminAction } = await import("@/lib/admin/deleted-cards.server");
    await recordAdminAction({ actorUserId: actor, action: `gift_card_design.${action}`, entityType: "gift_card_design", entityId, previous, next });
  } catch (err) {
    console.error("Gift card design audit entry was not written:", err);
  }
}

/** Throws "forbidden" (and records the attempt) unless the caller may manage the library. */
export async function requireGiftDesigns(userId: string, attempted: string): Promise<GiftDesignRights> {
  const rights = await giftDesignRights(userId);
  if (!rights.allowed) {
    await audit(userId, "access_denied", null, null, { attempted, result: "refused" });
    throw new Error("forbidden");
  }
  return rights;
}

export async function listGiftDesignGrants() {
  const { listStaffGrants } = await import("@/lib/admin/generators/permissions.server");
  return listStaffGrants([GIFT_DESIGN_PERMISSION]);
}

export async function setGiftDesignGrant(actor: string, userId: string, grant: boolean): Promise<void> {
  const { setStaffGrant } = await import("@/lib/admin/generators/permissions.server");
  await setStaffGrant(actor, userId, GIFT_DESIGN_PERMISSION, grant, "gift_card");
}

type Row = {
  id: string; name: string; category: string; bucket: string; path: string; mime_type: string; width: number; height: number;
  byte_size: number; layout: unknown; role: string; published: boolean; is_default: boolean; removal_state: string | null; created_at: string;
};
const roleOf = (r: Row): GiftDesignRole => (r.role === "back" ? "back" : "front");
const layoutOf = (r: Row): GiftLayout => readGiftLayout(r.layout, roleOf(r) === "back" ? DEFAULT_GIFT_BACK_LAYOUT : DEFAULT_GIFT_LAYOUT);
const COLUMNS = "id, name, category, bucket, path, mime_type, width, height, byte_size, layout, role, published, is_default, removal_state, created_at";

/** What the store offers: published designs that are neither deleted nor being removed. Never throws. */
export async function giftDesignCatalog(): Promise<GiftDesignCatalog> {
  try {
    const db = await service();
    const { data, error } = await db.from("gift_card_designs").select(COLUMNS)
      .eq("published", true).is("deleted_at", null).is("removal_state", null)
      .order("category").order("created_at");
    if (error) return EMPTY_GIFT_CATALOG;
    const rows = (data ?? []) as Row[];
    const { signFiles } = await import("@/lib/site-design/files.server");
    const urls = await signFiles(rows, 60 * 60 * 6);
    const designs = rows.flatMap((r, i) => {
      const url = urls[i];
      return url && roleOf(r) === "front" ? [{ id: r.id, name: r.name, category: r.category, url, layout: layoutOf(r) }] : [];
    });
    const chosen = rows.find((r) => r.is_default)?.id ?? null;
    // The one published common reverse side; without it every card keeps its earlier reverse side.
    const backAt = rows.findIndex((r) => roleOf(r) === "back");
    const backRow = rows[backAt];
    const backUrl = urls[backAt];
    return {
      defaultId: chosen && designs.some((d) => d.id === chosen) ? chosen : null, designs,
      back: backRow && backUrl ? { url: backUrl, layout: layoutOf(backRow) } : null,
    };
  } catch (err) {
    console.error("Gift card designs could not be read:", err);
    return EMPTY_GIFT_CATALOG;
  }
}

/** Everything the administrator manages: kept designs, and ones whose permanent deletion is unfinished. */
export async function listGiftDesigns(): Promise<GiftDesignAdmin[]> {
  const db = await service();
  const { data, error } = await db.from("gift_card_designs").select(COLUMNS)
    .or("and(deleted_at.is.null,removal_state.is.null),removal_state.in.(deleting,partial)")
    .order("created_at", { ascending: false });
  if (error) throw new Error("unavailable");
  const rows = (data ?? []) as Row[];
  const { signFiles, storageStates } = await import("@/lib/site-design/files.server");
  const [urls, states] = await Promise.all([signFiles(rows, 60 * 60 * 6), storageStates(rows)]);
  return rows.map((r, i) => ({
    id: r.id, name: r.name, category: r.category, url: urls[i] ?? null, layout: layoutOf(r), role: roleOf(r),
    published: r.published, isDefault: r.is_default, width: r.width, height: r.height, bytes: Number(r.byte_size), mimeType: r.mime_type,
    storage: states[i] ?? { primary: "unknown", backup: "none" },
    removal: r.removal_state === "deleting" || r.removal_state === "partial" ? r.removal_state : null,
    createdAt: r.created_at,
  }));
}

const cleanName = (value: string): string => value.trim().slice(0, GIFT_DESIGN_NAME_MAX);
const cleanCategory = (value: string): string => value.trim().slice(0, GIFT_DESIGN_CATEGORY_MAX);

/** Stores one new background picture as a hidden design. Its real format is read from the bytes. */
export async function uploadGiftDesign(actor: string, input: { name: string; category: string; role: GiftDesignRole; bytes: Uint8Array }): Promise<string> {
  const name = cleanName(input.name);
  if (!name) throw new Error("bad_request");
  if (input.bytes.byteLength > GIFT_DESIGN_MAX_BYTES) throw new Error("too_large");
  const { inspectImage, storeSystemFile } = await import("@/lib/site-design/files.server");
  const info = inspectImage(input.bytes);
  if (!info) throw new Error("bad_image");
  if (info.width < GIFT_DESIGN_MIN_WIDTH) throw new Error("too_small");
  const id = crypto.randomUUID();
  const key = `system/gift-cards/designs/${id}.${info.type === "jpeg" ? "jpg" : info.type}`;
  await storeSystemFile(key, input.bytes, info.mime);
  const db = await service();
  const { error } = await db.from("gift_card_designs").insert({
    id, name, category: cleanCategory(input.category), bucket: "r2", path: key, mime_type: info.mime,
    width: info.width, height: info.height, byte_size: input.bytes.byteLength, role: input.role,
    layout: input.role === "back" ? DEFAULT_GIFT_BACK_LAYOUT : DEFAULT_GIFT_LAYOUT, created_by: actor,
  });
  if (error) throw new Error("unavailable");
  // Origin record for AI content marking: an uploaded picture, origin unknown.
  {
    const marking = await import("@/lib/content-marking/library.server");
    const { contentKeys } = await import("@/lib/content-marking/products.server");
    await marking.noteLibraryItem(contentKeys.giftDesign(id), { how: "upload", operationKey: `gift_card:design:${id}`, media: "image", actor });
  }
  await audit(actor, "uploaded", id, null, { name, category: cleanCategory(input.category), role: input.role, bytes: input.bytes.byteLength, path: key });
  return id;
}

async function kept(id: string): Promise<Row> {
  const db = await service();
  const { data, error } = await db.from("gift_card_designs").select(COLUMNS).eq("id", id).is("deleted_at", null).is("removal_state", null).maybeSingle();
  if (error) throw new Error("unavailable");
  if (!data) throw new Error("not_found");
  return data as Row;
}

/** Name, category and text layers. The picture itself is never replaced. */
export async function updateGiftDesign(actor: string, id: string, input: { name: string; category: string; layout: GiftLayout }): Promise<void> {
  const before = await kept(id);
  const name = cleanName(input.name);
  if (!name) throw new Error("bad_request");
  const next = { name, category: cleanCategory(input.category), layout: readGiftLayout(input.layout, layoutOf(before)) };
  const db = await service();
  const { data, error } = await db.from("gift_card_designs").update(next).eq("id", id).is("deleted_at", null).is("removal_state", null).select("id");
  if (error) throw new Error("unavailable");
  if (!data?.length) throw new Error("not_found");
  await audit(actor, "updated", id, { name: before.name, category: before.category, layout: before.layout }, next);
}

/** Offers a design to customers or takes it out of their selection. A hidden design stops being the default. */
export async function setGiftDesignPublished(actor: string, id: string, published: boolean): Promise<void> {
  const before = await kept(id);
  if (published) {
    const { storedFilePresent } = await import("@/lib/site-design/files.server");
    if (!(await storedFilePresent(before.bucket, before.path))) throw new Error("storage_unverified");
  }
  const db = await service();
  if (published && roleOf(before) === "back") {
    // Only one common reverse side is in effect: the earlier one steps down first.
    const prior = await db.from("gift_card_designs").update({ published: false }).eq("role", "back").eq("published", true).neq("id", id);
    if (prior.error) throw new Error("unavailable");
  }
  const { data, error } = await db.from("gift_card_designs")
    .update(published ? { published: true } : { published: false, is_default: false })
    .eq("id", id).is("deleted_at", null).is("removal_state", null).select("id");
  if (error) throw new Error("unavailable");
  if (!data?.length) throw new Error("not_found");
  await audit(actor, published ? "published" : "hidden", id, { published: before.published, isDefault: before.is_default }, { published, role: roleOf(before) });
}

/** The design the store shows first. null = the built-in orange card. */
export async function setDefaultGiftDesign(actor: string, id: string | null): Promise<void> {
  const db = await service();
  const { data, error } = await db.rpc("gift_card_set_default_design", { _design: id });
  if (error) throw new Error("unavailable");
  if (data === "not_published") throw new Error("not_published");
  if (data !== "ok") throw new Error("unavailable");
  await audit(actor, "default_changed", id, null, { defaultId: id });
}
