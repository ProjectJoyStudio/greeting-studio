# src/lib/auth

- Password recovery: the e-mail link always targets /reset-password with an optional `redirect` validated by safeReturnPath (src/lib/auth/password-recovery.ts); the new-password form opens only after a PASSWORD_RECOVERY event, and the request page answers identically for any address — prevents open redirects, account probing and password changes from ordinary sessions.
- Auth forms: text that changes or sits next to a conditionally shown node is wrapped in its own element and toggled with `hidden`, never added/removed beside bare text — browser page translation replaces text nodes and React then crashes the page (insertBefore/removeChild NotFoundError).
