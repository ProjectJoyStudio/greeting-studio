// Password recovery helpers shared by the sign-in, "forgot password" and "new password" pages.

const AUTH_PAGES = ["/login", "/register", "/forgot-password", "/reset-password"];

/**
 * Accepts only a path inside this site to return to after recovery (for example `/gift/<token>`).
 * Anything that could leave the site, or that points back at the sign-in pages, is refused.
 */
export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  // Backslashes, whitespace and control characters are how a "path" is made to read as another host.
  if (/[\\\s\u0000-\u001f\u007f]/.test(value)) return null;
  const path = value.split(/[?#]/)[0] ?? "";
  if (AUTH_PAGES.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  return value;
}

/** Address the recovery e-mail returns to: always this site's "new password" page. */
export function recoveryRedirectUrl(origin: string, returnTo?: unknown): string {
  const back = safeReturnPath(returnTo);
  return `${origin}/reset-password${back ? `?redirect=${encodeURIComponent(back)}` : ""}`;
}

/**
 * True only when the request never reached the sign-in service or the service itself failed.
 * Every other answer is shown as the same neutral message, so the page never reveals
 * whether an address belongs to an account.
 */
export function isTransportFailure(error: unknown): boolean {
  const e = error as { status?: unknown; name?: unknown } | null;
  const status = typeof e?.status === "number" ? e.status : 0;
  return status === 0 || status >= 500 || e?.name === "AuthRetryableFetchError";
}
