/** Both authenticated callers use the same durable claims and bounded processors. */
export async function processMusicCallback(source: "managed" | "preview") {
  const { processMusicQueue } = await import("./process.server");
  const { processCardMp4Queue } = await import("./card-mp4.server");
  const { refreshMusicQueueSignal, musicQueueHasWork, recordMusicCallback } = await import("./queue.server");
  try {
    if (!(await musicQueueHasWork())) {
      await recordMusicCallback(`${source}:idle`);
      return Response.json({ idle: true }, { headers: { "Cache-Control": "no-store" } });
    }
    const [music, mp4] = await Promise.allSettled([processMusicQueue(), processCardMp4Queue()]);
    const queue = await refreshMusicQueueSignal();
    await recordMusicCallback(music.status === "rejected" || mp4.status === "rejected" ? `${source}:error` : `${source}:processed:${music.value.processed}`);
    return Response.json({ music: music.status === "fulfilled" ? music.value : { error: "music_processing_unavailable" }, mp4: mp4.status === "fulfilled" ? mp4.value : { error: "mp4_processing_unavailable" }, ...queue }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    await recordMusicCallback(`${source}:error`).catch(() => undefined);
    return Response.json({ error: "music_processing_unavailable" }, { status: 503 });
  }
}