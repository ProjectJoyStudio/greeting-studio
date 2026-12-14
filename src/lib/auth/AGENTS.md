# src/lib/auth

- Password recovery: the e-mail link always targets /reset-password with an optional `redirect` validated by safeReturnPath (src/lib/auth/password-recovery.ts); the new-password form opens only after a PASSWORD_RECOVERY event, and the request page answers identically for any address — prevents open redirects, account probing and password changes from ordinary sessions.
