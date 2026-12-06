/** Safe for both the Admin screen and provider checks; never render raw errors. */
export function safeGeneratorDiagnostic(error: unknown, secrets: readonly string[] = []): string {
  const message = error instanceof Error ? error.message
    : typeof error === "string" ? error
    : error && typeof error === "object" && "message" in error ? String(error.message)
    : "The backend check failed without an error description.";
  let safe = message;
  for (const secret of secrets) {
    if (secret.length >= 4) safe = safe.split(secret).join("[redacted]");
  }
  return safe
    .replace(/https?:\/\/[^\s<>"']+/gi, "[URL redacted]")
    .replace(/\bBearer\s+[^\s,;"'}]+/gi, "Bearer [redacted]")
    .replace(/\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]+|(?:sk-|r8_|sb_secret_)[\w-]+)\b/g, "[redacted]")
    .replace(/((?:api[_ -]?key|token|authorization|secret|password)["']?\s*[=:]\s*["']?)[^"'\s,;}]+/gi, "$1[redacted]")
    .replace(/\b[A-Za-z0-9_-]{48,}\b/g, "[redacted]")
    .replace(/<[^>]*>/g, " ")
    .replace(/[\r\n\t]+/g, " ").trim().slice(0, 350)
    || "The backend returned an empty error. Reload and sign in again.";
}

/** A catalogue miss is not a confirmed rejection of a paid inference request. */
export function runwareLookupResult(air: string, rows: Record<string, unknown>[]) {
  const raw = rows[0]?.["results"];
  if (!Array.isArray(raw)) return { state: "unknown" as const, code: "metadata_unavailable", detail: "Model search returned no readable catalogue. Music generation has not been checked." };
  const found = raw.some((row: unknown) => row !== null && typeof row === "object" && "air" in row && row.air === air);
  return found
    ? { state: "working" as const, code: "metadata_available", detail: "Provider and model metadata reachable. Paid generation and account balance are not verified." }
    : { state: "unknown" as const, code: "metadata_not_found", detail: "No exact model match in search. This does not establish that music generation is unavailable." };
}