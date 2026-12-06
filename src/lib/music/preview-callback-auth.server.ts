/** Independent external-scheduler credential; never reuses managed cron or user keys. */
export async function authenticateMusicPreviewCallback(request: Request, secret: string | undefined) {
  if (!secret || secret.length < 32) return Response.json({ error: "music_preview_callback_not_configured" }, { status: 503 });
  const header = request.headers.get("Authorization") ?? "";
  if (!header.startsWith("Bearer ") || header.length > 512) return Response.json({ error: "unauthorized" }, { status: 401 });
  const supplied = header.slice(7);
  // Fixed-size digests and no early-exit byte comparisons on private material.
  const encoder = new TextEncoder();
  const [expected, actual] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(secret)),
    crypto.subtle.digest("SHA-256", encoder.encode(supplied)),
  ]);
  const a = new Uint8Array(expected), b = new Uint8Array(actual);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return difference === 0 ? null : Response.json({ error: "unauthorized" }, { status: 401 });
}