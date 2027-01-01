# src/lib/admin

- Administrator Activity Log reads only through the database functions admin_activity_page/actions/detail (they page, search and hide financial entries from Editors); admin_audit_log is append-only and directly readable by Admin and Super Admin only — never select it with an Editor session or load the whole history.

- Catalog card/taxonomy saves and shallow bulk changes use atomic authorized database functions; thumbnail resizing is browser-only and explicit, with source-asset leases and immutable R2 keys, so Worker-native image libraries and duplicate jobs are avoided.
