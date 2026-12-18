// Origin record for AI content marking of a NEW track in the shared music library, under the
// track's own name and under the file reference a Memory Book stores for it.
// A track published from a recorded music generation takes that generation's origin; any other
// new track is an upload whose origin is not known. Earlier tracks get no record. Never throws.
export async function noteLibraryTrack(trackId: string, origin: { operationId?: string | null; actor: string }): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.from("music_tracks").select("storage_path").eq("id", trackId).maybeSingle();
    const { noteLibraryItem } = await import("@/lib/content-marking/library.server");
    const { contentKeys } = await import("@/lib/content-marking/products.server");
    const how = origin.operationId ? "copy" as const : "upload" as const;
    const source = origin.operationId ? contentKeys.music(origin.operationId) : null;
    await noteLibraryItem(contentKeys.libraryTrack(trackId), { how, operationKey: `music:track:${trackId}`, media: "audio", actor: origin.actor, source });
    const path = (data as { storage_path?: string | null } | null)?.storage_path;
    if (path) await noteLibraryItem(contentKeys.bookFile(path), { how, operationKey: `memory_book:track:${trackId}`, media: "audio", actor: origin.actor, source });
  } catch (error) {
    console.error("Content marking: a library track's origin could not be recorded.", error instanceof Error ? error.message : "error");
  }
}
