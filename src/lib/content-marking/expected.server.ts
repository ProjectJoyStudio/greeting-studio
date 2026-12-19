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

// The decoration library registers its items as decorations: the same documented purpose the
// library writes when it creates one (order 32.2).
const asDecoration = (operations: OperationInput[]): OperationInput[] => operations.map((o) => ({ ...o, detail: { ...(o.detail ?? {}), purpose: "decoration" } }));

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
      // An edit whose source cannot be found is recorded as exactly that (order 32): its origin
      // stays unknown, neither an ordinary edit of human material nor AI content.
      out.push({ ...base, kind: "standard_edit", ...(source ? { sources: [decorationKey(source, name)] } : { detail: { source_unestablished: true } }) });
    }
  }
  return out;
}

// ---- Shared library material made from generated content (order 32) ---------------------------------
// A catalog picture copied from a customer's generated card, a library track published from a
// music generation and a synthesized voice sample each keep, in their own product row, where they
// come from. That row proves the copy; the origin itself is proven by the source's own record,
// which is answered first. Uploads keep no such link and answer nothing.
const catalogOperation = (assetId: string): string => `catalog:asset:${assetId}`;
const voiceOperation = (voiceId: string, language: string, generatedAt: string): string => `voice_sample:${voiceId}:${language}:${Date.parse(generatedAt)}`;

async function catalogAssetOperations(id: string, key: ContentKey, since: string | null): Promise<OperationInput[]> {
  if (!UUID.test(id)) return [];
  const row = await one("media_assets", "id, purpose, metadata, created_at", "id", id);
  const metadata = (row?.["metadata"] && typeof row["metadata"] === "object" ? row["metadata"] : {}) as Row;
  // A link an administrator recovered for a historical picture (order 32.1): the file is
  // byte for byte the picture of a generated card (identical SHA-256, saved with the link by
  // content_marking_admin_catalog_link). The generation is proven by the source's own row. It is
  // answered for earlier pictures too, because recovering it was an explicit decision, and it is
  // dated as the historical content it is, so it never becomes a new background job.
  const link = (metadata["source_link"] && typeof metadata["source_link"] === "object" ? metadata["source_link"] : null) as Row | null;
  if (row && link) {
    const kind = link["kind"] === "card" ? "card" : link["kind"] === "draft" ? "draft" : null;
    const sourceId = text(link["id"]);
    const proof = text(link["proof"]);
    if (!kind || !sourceId || !UUID.test(sourceId) || (proof !== "recorded_sha256" && proof !== "computed_sha256")) return [];
    const source = await one(kind === "card" ? "user_greeting_cards" : "user_card_drafts", "id, prompt, created_at", "id", sourceId);
    if (!source || !text(source["prompt"])?.trim()) return [];
    return [{
      ...key, media: "image", kind: "ai_generate", operationKey: catalogOperation(id),
      detail: { recovered_link: true, source_kind: kind, proof }, ...when(source),
    }];
  }
  const card = text(metadata["source_card_id"]);
  if (!row || !card || !UUID.test(card) || earlier(row, since)) return [];
  const cardKey: ContentKey = { product: "create_card", contentRef: `card:${card}` };
  const source = await RESOLVERS["create_card|card"]!(card, cardKey, since);
  // The picture is an unchanged copy: it takes whatever origin its card has (unknown without one).
  return [...source, { ...key, media: "image", kind: "export", operationKey: catalogOperation(id), sources: [cardKey], ...when(row) }];
}

async function trackOperations(track: Row, name: "library" | "book_file", since: string | null): Promise<OperationInput[]> {
  const id = String(track["id"]);
  if (earlier(track, since)) return [];
  const draft = await one("admin_music_drafts", "id, music_operation_id, created_by", "published_track_id", id);
  const operation = draft ? text(draft["music_operation_id"]) : null;
  // A track that was uploaded, or whose generation is not recorded with it, answers nothing.
  if (!operation || !UUID.test(operation)) return [];
  const musicKey: ContentKey = { product: "music", contentRef: `operation:${operation}` };
  const source = await RESOLVERS["music|operation"]!(operation, musicKey, since);
  const path = text(track["storage_path"]);
  const key: ContentKey = name === "library" ? { product: "music", contentRef: `track:${id}` } : { product: "memory_book", contentRef: `file:${path ?? ""}`.slice(0, 500) };
  return [...source, {
    ...key, media: "audio", kind: "export", operationKey: `${name === "library" ? "music" : "memory_book"}:track:${id}`,
    userId: text(track["created_by"]), sources: [musicKey], ...when(track),
  }];
}

// The design and library material the product's records say was generated, copied from generated
// content or edited since origin recording began, with the operation each should have in the
// history. For the bounded background check.
export async function designOperationIndex(since: string | null, max: number): Promise<Array<{ key: ContentKey; operationKey: string }>> {
  const db = await service();
  const from = since ?? "1970-01-01T00:00:00Z";
  const half = Math.max(1, Math.floor(max / 5));
  const [assets, decorations, copies, tracks, voices] = await Promise.all([
    db.from("site_design_assets").select("id").eq("origin", "ai").gte("created_at", from).order("created_at", { ascending: false }).limit(half),
    db.from("memory_book_decorations").select("id, path").in("origin", ["ai", "edit"]).gte("created_at", from).order("created_at", { ascending: false }).limit(half),
    db.from("media_assets").select("id").eq("purpose", "catalog_background").not("metadata->>source_card_id", "is", null).gte("created_at", from).order("created_at", { ascending: false }).limit(half),
    db.from("admin_music_drafts").select("published_track_id").not("published_track_id", "is", null).not("music_operation_id", "is", null).gte("updated_at", from).order("updated_at", { ascending: false }).limit(half),
    db.from("voice_previews").select("voice_id, language, generated_at").gte("generated_at", from).order("generated_at", { ascending: false }).limit(half),
  ]);
  if (assets.error || decorations.error || copies.error || tracks.error || voices.error) throw new Error("product_record_unavailable");
  const out: Array<{ key: ContentKey; operationKey: string }> = [];
  for (const row of (copies.data ?? []) as Row[]) {
    out.push({ key: { product: "create_card", contentRef: `catalog_asset:${String(row["id"])}` }, operationKey: catalogOperation(String(row["id"])) });
  }
  for (const row of (tracks.data ?? []) as Row[]) {
    const id = String(row["published_track_id"]);
    out.push({ key: { product: "music", contentRef: `track:${id}` }, operationKey: `music:track:${id}` });
  }
  for (const row of (voices.data ?? []) as Row[]) {
    const generated = text(row["generated_at"]);
    if (!generated) continue;
    const voice = String(row["voice_id"]), language = String(row["language"]);
    out.push({ key: { product: "other", contentRef: `voice_sample:${voice}:${language}`.slice(0, 500) }, operationKey: voiceOperation(voice, language, generated) });
  }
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
      return decoration ? asDecoration(await decorationOperations(decoration, "book_file", since)) : [];
    }
    // A track of the shared music library, by the file reference a book stores for it (order 32).
    const track = await one("music_tracks", "id, storage_path, created_by, created_at", "storage_path", path);
    if (track) return trackOperations(track, "book_file", since);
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
  // A catalog picture copied unchanged from a customer's generated card (order 32).
  "create_card|catalog_asset": catalogAssetOperations,
  // A library track published from a recorded music generation (order 32).
  "music|track": async (id, _key, since) => {
    if (!UUID.test(id)) return [];
    const track = await one("music_tracks", "id, storage_path, created_by, created_at", "id", id);
    return track ? trackOperations(track, "library", since) : [];
  },
  // A synthesized voice sample: every row of the sample table is a voice engine's output (order 32).
  "other|voice_sample": async (id, key, since) => {
    const at = id.indexOf(":");
    const voice = id.slice(0, at), language = id.slice(at + 1);
    if (at <= 0 || !UUID.test(voice) || !/^[a-z-]{2,12}$/i.test(language)) return [];
    const db = await service();
    const { data, error } = await db.from("voice_previews").select("voice_id, language, model_key, generated_at").eq("voice_id", voice).eq("language", language).limit(1);
    if (error) throw new Error("product_record_unavailable");
    const row = ((data ?? []) as Row[])[0];
    const generated = row ? text(row["generated_at"]) : null;
    if (!row || !generated || earlier({ created_at: generated }, since)) return [];
    return [{ ...key, media: "audio", kind: "ai_generate", operationKey: voiceOperation(voice, language, generated), generator: text(row["model_key"]), occurredAt: generated }];
  },
  // A library decoration under its own name: saved from the generator, or edited from another one.
  "site_design|decoration": async (id, _key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("memory_book_decorations", DECORATION_COLUMNS, "id", id);
    return row ? asDecoration(await decorationOperations(row, "library", since)) : [];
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
