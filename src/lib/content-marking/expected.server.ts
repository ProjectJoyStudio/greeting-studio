// What a product's own generation records say (order 30.2).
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

type Resolver = (id: string, key: ContentKey, since: string | null) => Promise<OperationInput[]>;

const RESOLVERS: Record<string, Resolver> = {
  // Create Card: a row with a prompt is a picture a generator made.
  "create_card|card": async (id, key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("user_greeting_cards", "id, user_id, prompt, attempt_session_key, created_at", "id", id);
    if (!row || !text(row["prompt"])?.trim() || earlier(row, since)) return [];
    return [{ ...key, media: "image", kind: "ai_generate", operationKey: `create_card:artwork:${id}`, userId: text(row["user_id"]), projectId: id, orderId: text(row["attempt_session_key"]) }];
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
      userId: text(row["owner_user_id"]), projectId: cardId, orderId: text(row["order_id"]),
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
    return [{ ...key, media: "image", kind: "ai_generate", operationKey: `live_card:image:${id}`, userId: text(row["user_id"]), projectId: text(row["session_id"]), generator: text(row["generator_key"]) }];
  },
  "live_card|animation": async (id, key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("live_card_animations", "id, user_id, status, session_id, generator_key, source_card_id, storage_path, created_at", "id", id);
    if (!row || row["status"] !== "ready" || !text(row["storage_path"]) || earlier(row, since)) return [];
    const source = text(row["source_card_id"]);
    return [{
      ...key, media: "video", kind: "ai_generate", operationKey: `live_card:animation:${id}`,
      userId: text(row["user_id"]), projectId: text(row["session_id"]), generator: text(row["generator_key"]),
      ...(source ? { sources: [{ product: "live_card" as const, contentRef: `image:${source}` }] } : {}),
    }];
  },
  // Video greetings: a ready scene, a ready film, a synthesized voice.
  "pvg|scene": async (id, key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("pvg_scenes", "id, user_id, project_id, status, storage_path, created_at", "id", id);
    if (!row || row["status"] !== "ready" || !text(row["storage_path"]) || earlier(row, since)) return [];
    const project = String(row["project_id"]);
    return [{ ...key, media: "image", kind: "ai_generate", operationKey: `pvg:scene:${id}`, userId: text(row["user_id"]), projectId: project, sources: [{ product: "pvg", contentRef: `photos:${project}` }] }];
  },
  "pvg|film": async (id, key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("pvg_videos", "id, user_id, project_id, status, storage_path, video_generator_key, generator_key, created_at", "id", id);
    if (!row || row["status"] !== "ready" || !text(row["storage_path"]) || earlier(row, since)) return [];
    const project = String(row["project_id"]);
    return [{
      ...key, media: "video", kind: "ai_generate", operationKey: `pvg:film:${id}`, userId: text(row["user_id"]), projectId: project,
      generator: text(row["video_generator_key"]) ?? text(row["generator_key"]), sources: [{ product: "pvg", contentRef: `photos:${project}` }],
    }];
  },
  "pvg|voice": async (projectId, key, since) => {
    if (!UUID.test(projectId)) return [];
    const row = await one("pvg_voiceovers", "id, user_id, project_id, provider, model_id, storage_path, created_at", "project_id", projectId);
    const path = row ? text(row["storage_path"]) : null;
    if (!row || !path || earlier(row, since)) return [];
    return [{ ...key, media: "audio", kind: "ai_generate", operationKey: `pvg:voice:${path}`.slice(0, 300), userId: text(row["user_id"]), projectId, provider: text(row["provider"]), generator: text(row["model_id"]) }];
  },
  // Generated music: an operation whose file was saved.
  "music|operation": async (id, key, since) => {
    if (!UUID.test(id)) return [];
    const row = await one("music_generation_operations", "id, owner_user_id, order_id, product_order_id, submission_provider, storage_path, created_at", "id", id);
    if (!row || !text(row["storage_path"]) || earlier(row, since)) return [];
    return [{ ...key, media: "audio", kind: "ai_generate", operationKey: `music:operation:${id}`, userId: text(row["owner_user_id"]), projectId: text(row["product_order_id"]) ?? text(row["order_id"]), provider: text(row["submission_provider"]) }];
  },
  // Memory Book: a generated design, a page background made by "Improve Page", created music.
  // Photos and videos are the family's own material and are not looked up at all.
  "memory_book|file": async (path, key, since) => {
    if (/\/(photos|videos|materials)\//.test(path) || /\.(mp4|mov|webm)$/i.test(path)) return [];
    const [design, page, music] = await Promise.all([
      one("memory_book_designs", "id, user_id, book_id, source, created_at", "path", path),
      one("memory_book_pages", "book_id, user_id, updated_at", "background_path", path),
      one("memory_book_music_variants", "id, user_id, book_id, music_operation_id, created_at", "path", path),
    ]);
    if (design && design["source"] === "generated" && !earlier(design, since)) {
      return [{ ...key, media: "image", kind: "ai_generate", operationKey: `memory_book:design:${path}`.slice(0, 300), userId: text(design["user_id"]), projectId: text(design["book_id"]) }];
    }
    // A page row has no creation date of its own: its last change stands in for it.
    if (page && !earlier({ created_at: page["updated_at"] }, since)) {
      return [{ ...key, media: "image", kind: "ai_generate", operationKey: `memory_book:background:${path}`.slice(0, 300), userId: text(page["user_id"]), projectId: text(page["book_id"]) }];
    }
    if (music && !earlier(music, since)) {
      const operation = text(music["music_operation_id"]);
      return [{ ...key, media: "audio", kind: "ai_generate", operationKey: `memory_book:music:${operation ?? path}`.slice(0, 300), userId: text(music["user_id"]), projectId: text(music["book_id"]) }];
    }
    return [];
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
