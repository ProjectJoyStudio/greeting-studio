// What a product's own generation records say (orders 30.2 and 30.3).
// A generator's work is first of all in the product's own record: the card row with its prompt,
// the finished animation, the ready scene, the music operation. That record is written before
// the origin record and survives when both the origin record and its failure record could not be
// saved. So it is the durable "unresolved" state: for an item that looks like content without AI
// origin, the release check asks here which generator operations the product's records prove,
// and the central code records the ones that are missing from the operation history.
// Rules:
//   * Only what the product record itself states is answered. An upload, a library item or a row
//     without the generator's marks answers nothing: genuine uploads are never called AI.
//   * A row created before origin recording began answers nothing: earlier content is never
//     labelled or reprocessed.
//   * The operation key is the one the product uses when it reports the operation, so recording
//     it again is recorded once.
//   * A product record that cannot be read throws: the caller must not treat that as "no AI".
import type { ContentKey, OperationInput } from "./records.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
type Row = Record<string, unknown>;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

async function one(table: string, columns: string, column: string, value: string): Promise<Row | null> {
  const db = await service();
  const { data, error } = await db.from(table).select(columns).eq(column, value).limit(1);
  if (error) throw new Error("product_record_unavailable");
  return ((data ?? []) as Row[])[0] ?? null;
}

// True when the row is from before origin recording began (or its age cannot be told).
const earlier = (row: Row, since: string | null): boolean => {
  const created = text(row["created_at"]);
  if (!since) return false;
  return !created || Date.parse(created) < Date.parse(since);
};

// The moment the product's record gives for the operation. An operation recorded now, after the
// fact, carries it, so the item is not mistaken for new content (order 30.3).
const when = (row: Row, column = "created_at"): { occurredAt: string } | Record<string, never> => {
  const at = text(row[column]);
  return at ? { occurredAt: at } : {};
};

type Resolver = (id: string, key: ContentKey, since: string | null) => Promise<OperationInput[]>;

// ---- Shared design material (order 30.3) ---------------------------------------------------------
// A decoration row says how it was made: "ai" (saved from the design generator), "edit" (an
// edited version or an edited copy of another decoration) or "upload". Only the first two are
// answered. An edit is proven AI only through what it was made from, so the whole line back to
// the first version is answered, oldest first: the generator's operation, then each edit with
// its source. An edited copy names its source in the administrative action log.
const DECORATION_COLUMNS = "id, path, origin, lineage_id, version, created_by, created_at";

async function decorationSource(row: Row): Promise<Row | null> {
  const db = await service();
  const lineage = text(row["lineage_id"]) ?? String(row["id"]);
  const version = Number(row["version"] ?? 1);
  if (version > 1) {
    const { data, error } = await db.from("memory_book_decorations").select(DECORATION_COLUMNS)
      .eq("lineage_id", lineage).lt("version", version).order("version", { ascending: false }).limit(1);
    if (error) throw new Error("product_record_unavailable");
    return ((data ?? []) as Row[])[0] ?? null;
  }
  // "Saved as new": the action log of that save names the decoration it was made from.
  const { data, error } = await db.from("admin_audit_log").select("previous_data")
    .eq("action", "site_design.decoration.saved_as_new").eq("entity_id", String(row["id"])).limit(1);
  if (error) throw new Error("product_record_unavailable");
  const previous = ((data ?? []) as Row[])[0]?.["previous_data"];
  const from = previous && typeof previous === "object" ? text((previous as Row)["from"]) : null;
  return from && UUID.test(from) ? one("memory_book_decorations", DECORATION_COLUMNS, "id", from) : null;
}

type DecorationName = "library" | "book_file";
const decorationKey = (row: Row, name: DecorationName): ContentKey =>
  name === "library"
    ? { product: "site_design", contentRef: `decoration:${String(row["id"])}` }
    : { product: "memory_book", contentRef: `file:${String(row["path"])}`.slice(0, 500) };
const decorationOperation = (row: Row, name: DecorationName): string =>
  `${name === "library" ? "site_design" : "memory_book"}:decoration:${String(row["id"])}`;

async function decorationOperations(row: Row, name: DecorationName, since: string | null): Promise<OperationInput[]> {
  // The line of this decoration, newest first, back to its first version (bounded).
  const line: Row[] = [];
  const seen = new Set<string>();
  for (let current: Row | null = row; current && line.length < 30 && !seen.has(String(current["id"])); ) {
    seen.add(String(current["id"]));
    line.push(current);
    if (current["origin"] !== "edit" || earlier(current, since)) break;
    current = await decorationSource(current);
  }
  const out: OperationInput[] = [];
  for (let i = line.length - 1; i >= 0; i--) {
    const item = line[i]!;
    if (earlier(item, since)) continue;
    const base = { ...decorationKey(item, name), media: "image" as const, operationKey: decorationOperation(item, name), userId: text(item["created_by"]), ...when(item) };
    if (item["origin"] === "ai") out.push({ ...base, kind: "ai_generate" });
    else if (item["origin"] === "edit") {
      const source = line[i + 1];
      out.push({ ...base, kind: "standard_edit", ...(source ? { sources: [decorationKey(source, name)] } : {}) });
    }
  }
  return out;
}

// The design material the product's records say was generated or edited since origin recording
// began, with the operation each should have in the history. For the bounded background check.
export async function designOperationIndex(since: string | null, max: number): Promise<Array<{ key: ContentKey; operationKey: string }>> {
  const db = await service();
  const from = since ?? "1970-01-01T00:00:00Z";
  const half = Math.max(1, Math.floor(max / 2));
  const [assets, decorations] = await Promise.all([
    db.from("site_design_assets").select("id").eq("origin", "ai").gte("created_at", from).order("created_at", { ascending: false }).limit(half),
    db.from("memory_book_decorations").select("id, path").in("origin", ["ai", "edit"]).gte("created_at", from).order("created_at", { ascending: false }).limit(half),
  ]);
  if (assets.error || decorations.error) throw new Error("product_record_unavailable");
  const out: Array<{ key: ContentKey; operationKey: string }> = [];
  for (const row of (assets.data ?? []) as Row[]) {
    out.push({ key: { product: "site_design", contentRef: `asset:${String(row["id"])}` }, operationKey: `site_design:asset:${String(row["id"])}` });
  }
  for (const row of (decorations.data ?? []) as Row[]) {
    out.push({ key: decorationKey(row, "library"), operationKey: decorationOperation(row, "library") });
    if (text(row["path"])) out.push({ key: decorationKey(row, "book_file"), operationKey: decorationOperation(row, "book_file") });
  }
  return out;
}

const RESOLVERS: Record<string, Resolver> = {
  // Create Card: a row with a prompt is a picture a generator made.
  "create_card|card": async (id, key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("user_greeting_cards", "id, user_id, prompt, attempt_session_key, created_at", "id", id);
    if (!row || !text(row["prompt"])?.trim() || earlier(row, since)) return [];
    return [{ ...key, media: "image", kind: "ai_generate", operationKey: `create_card:artwork:${id}`, userId: text(row["user_id"]), projectId: id, orderId: text(row["attempt_session_key"]), ...when(row) }];
  },
  // The card's film with music: the picture and the music it was put together from.
  "create_card|card_mp4": async (outputKey, key, since) => {
    const row = await one("create_card_mp4_jobs", "id, owner_user_id, card_id, order_id, status, input_snapshot, created_at", "output_key", outputKey);
    if (!row || !["ready", "delivered"].includes(String(row["status"])) || earlier(row, since)) return [];
    const snapshot = (row["input_snapshot"] && typeof row["input_snapshot"] === "object" ? row["input_snapshot"] : {}) as Row;
    const generation = text(snapshot["generationId"]);
    const cardId = text(row["card_id"]);
    if (!cardId) return [];
    return [{
      ...key, media: "video", kind: "compose", operationKey: `create_card:mp4:${String(row["id"])}`,
      userId: text(row["owner_user_id"]), projectId: cardId, orderId: text(row["order_id"]), ...when(row),
      sources: [
        { product: "create_card", contentRef: `card:${cardId}` },
        generation ? { product: "music", contentRef: `operation:${generation}` } : { product: "music", contentRef: `track:${text(snapshot["libraryTrackId"]) ?? "unknown"}` },
      ],
    }];
  },
  // Live Cards: only a picture recorded as generated; an uploaded one answers nothing.
  "live_card|image": async (id, key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("live_greeting_cards", "id, user_id, source, session_id, generator_key, storage_path, created_at", "id", id);
    if (!row || row["source"] !== "generated" || !text(row["storage_path"]) || earlier(row, since)) return [];
    return [{ ...key, media: "image", kind: "ai_generate", operationKey: `live_card:image:${id}`, userId: text(row["user_id"]), projectId: text(row["session_id"]), generator: text(row["generator_key"]), ...when(row) }];
  },
  "live_card|animation": async (id, key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("live_card_animations", "id, user_id, status, session_id, generator_key, source_card_id, storage_path, created_at", "id", id);
    if (!row || row["status"] !== "ready" || !text(row["storage_path"]) || earlier(row, since)) return [];
    const source = text(row["source_card_id"]);
    return [{
      ...key, media: "video", kind: "ai_generate", operationKey: `live_card:animation:${id}`,
      userId: text(row["user_id"]), projectId: text(row["session_id"]), generator: text(row["generator_key"]), ...when(row),
      ...(source ? { sources: [{ product: "live_card" as const, contentRef: `image:${source}` }] } : {}),
    }];
  },
  // Video greetings: a ready scene, a ready film, a synthesized voice.
  "pvg|scene": async (id, key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("pvg_scenes", "id, user_id, project_id, status, storage_path, created_at", "id", id);
    if (!row || row["status"] !== "ready" || !text(row["storage_path"]) || earlier(row, since)) return [];
    const project = String(row["project_id"]);
    return [{ ...key, media: "image", kind: "ai_generate", operationKey: `pvg:scene:${id}`, userId: text(row["user_id"]), projectId: project, ...when(row), sources: [{ product: "pvg", contentRef: `photos:${project}` }] }];
  },
  "pvg|film": async (id, key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("pvg_videos", "id, user_id, project_id, status, storage_path, video_generator_key, generator_key, created_at", "id", id);
    if (!row || row["status"] !== "ready" || !text(row["storage_path"]) || earlier(row, since)) return [];
    const project = String(row["project_id"]);
    return [{
      ...key, media: "video", kind: "ai_generate", operationKey: `pvg:film:${id}`, userId: text(row["user_id"]), projectId: project, ...when(row),
      generator: text(row["video_generator_key"]) ?? text(row["generator_key"]), sources: [{ product: "pvg", contentRef: `photos:${project}` }],
    }];
  },
  "pvg|voice": async (projectId, key, since) => {
    if (!UUID.test(projectId)) return [];
    const row = await one("pvg_voiceovers", "id, user_id, project_id, provider, model_id, storage_path, created_at", "project_id", projectId);
    const path = row ? text(row["storage_path"]) : null;
    if (!row || !path || earlier(row, since)) return [];
    return [{ ...key, media: "audio", kind: "ai_generate", operationKey: `pvg:voice:${path}`.slice(0, 300), userId: text(row["user_id"]), projectId, provider: text(row["provider"]), generator: text(row["model_id"]), ...when(row) }];
  },
  // Generated music: an operation whose file was saved.
  "music|operation": async (id, key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("music_generation_operations", "id, owner_user_id, order_id, product_order_id, submission_provider, storage_path, created_at", "id", id);
    if (!row || !text(row["storage_path"]) || earlier(row, since)) return [];
    return [{ ...key, media: "audio", kind: "ai_generate", operationKey: `music:operation:${id}`, userId: text(row["owner_user_id"]), projectId: text(row["product_order_id"]) ?? text(row["order_id"]), provider: text(row["submission_provider"]), ...when(row) }];
  },
  // Memory Book: a generated design, a page background made by "Improve Page", created music.
  // Photos and videos are the family's own material and are not looked up at all.
  "memory_book|file": async (path, key, since) => {
    if (/\/(photos|videos|materials)\//.test(path) || /\.(mp4|mov|webm)$/i.test(path)) return [];
    // A library decoration, by the file reference a book stores for it (order 30.3).
    if (path.startsWith("system/decorations/")) {
      const decoration = await one("memory_book_decorations", DECORATION_COLUMNS, "path", path);
      return decoration ? decorationOperations(decoration, "book_file", since) : [];
    }
    const [design, background, page, music] = await Promise.all([
      one("memory_book_designs", "id, user_id, book_id, source, created_at", "path", path),
      // Every background "Improve Page" created is kept with the moment it was made.
      one("memory_book_page_backgrounds", "id, user_id, book_id, created_at", "path", path),
      one("memory_book_pages", "book_id, user_id, updated_at", "background_path", path),
      one("memory_book_music_variants", "id, user_id, book_id, music_operation_id, created_at", "path", path),
    ]);
    if (design && design["source"] === "generated" && !earlier(design, since)) {
      return [{ ...key, media: "image", kind: "ai_generate", operationKey: `memory_book:design:${path}`.slice(0, 300), userId: text(design["user_id"]), projectId: text(design["book_id"]), ...when(design) }];
    }
    if (background) {
      if (earlier(background, since)) return [];
      return [{ ...key, media: "image", kind: "ai_generate", operationKey: `memory_book:background:${path}`.slice(0, 300), userId: text(background["user_id"]), projectId: text(background["book_id"]), ...when(background) }];
    }
    // A page background without its own record: the page's last change stands in for its date.
    if (page && !earlier({ created_at: page["updated_at"] }, since)) {
      return [{ ...key, media: "image", kind: "ai_generate", operationKey: `memory_book:background:${path}`.slice(0, 300), userId: text(page["user_id"]), projectId: text(page["book_id"]), ...when(page, "updated_at") }];
    }
    if (music && !earlier(music, since)) {
      const operation = text(music["music_operation_id"]);
      return [{ ...key, media: "audio", kind: "ai_generate", operationKey: `memory_book:music:${operation ?? path}`.slice(0, 300), userId: text(music["user_id"]), projectId: text(music["book_id"]), ...when(music) }];
    }
    return [];
  },
  // Website design: a file the design generator made (a result, or a background saved from one).
  // An uploaded background answers nothing.
  "site_design|asset": async (id, key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("site_design_assets", "id, origin, generation, created_by, created_at", "id", id);
    if (!row || row["origin"] !== "ai" || earlier(row, since)) return [];
    const generation = (row["generation"] && typeof row["generation"] === "object" ? row["generation"] : {}) as Row;
    const generator = text(generation["generatorKey"]);
    return [{ ...key, media: "image", kind: "ai_generate", operationKey: `site_design:asset:${id}`, userId: text(row["created_by"]), ...(generator ? { generator } : {}), ...when(row) }];
  },
  // A library decoration under its own name: saved from the generator, or edited from another one.
  "site_design|decoration": async (id, _key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("memory_book_decorations", DECORATION_COLUMNS, "id", id);
    return row ? decorationOperations(row, "library", since) : [];
  },
};

// Whether the product keeps a generation record for this kind of item at all.
export function hasGenerationRecord(key: ContentKey): boolean {
  return `${key.product}|${key.contentRef.split(":")[0]}` in RESOLVERS;
}

// The generator operations the product's own records prove for this item; empty when they prove
// none. Throws when the product record cannot be read.
export async function expectedOperations(key: ContentKey, recordingSince: string | null): Promise<OperationInput[]> {
  const at = key.contentRef.indexOf(":");
  if (at <= 0) return [];
  const resolver = RESOLVERS[`${key.product}|${key.contentRef.slice(0, at)}`];
  return resolver ? resolver(key.contentRef.slice(at + 1), key, recordingSince) : [];
}
