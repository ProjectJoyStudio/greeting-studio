// Accounting access (Order 35): the Super Admin grants, changes, revokes and restores individual
// access. Super Admins never appear here: their access does not depend on this list. Every change is
// confirmed by the administrator, checked again on the server and written to the action history.
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { findAccountingUserFn, loadAccountingAccessFn, setAccountingAccessFn } from "@/lib/accounting/accounting.functions";
import {
  ACCOUNTING_PERMISSIONS, ACCOUNTING_SECTIONS, type AccessRow, type AccountingPermission, type AccountingSave, type FoundUser,
} from "@/lib/accounting/model";

import {
  Badge, Field, IDLE, Loaded, Note, StatusLine, card, dangerButton, heading, hint, plainButton, primaryButton,
  useAccountingQuery, useRefreshAccounting, wide, type Status, type Tr,
} from "./shared";

/** A permission whose subsection is built already works; the others are stored for later. */
const works = (permission: AccountingPermission): boolean =>
  ACCOUNTING_SECTIONS.some((s) => s.permission === permission && s.available);

function PermissionBoxes({ value, onChange, t, disabled }: { value: AccountingPermission[]; onChange: (next: AccountingPermission[]) => void; t: Tr; disabled?: boolean }) {
  const toggle = (permission: AccountingPermission) =>
    onChange(value.includes(permission) ? value.filter((p) => p !== permission) : ACCOUNTING_PERMISSIONS.filter((p) => p === permission || value.includes(p)));
  return (
    <ul className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
      {ACCOUNTING_PERMISSIONS.map((permission) => (
        <li key={permission}>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={value.includes(permission)} disabled={disabled} onChange={() => toggle(permission)} />
            <span className="min-w-0">
              {t(`perm_${permission}`)}
              {!works(permission) && <span className={`${hint} block`}>{t("perm_future")}</span>}
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/** One person's access: the permissions, a note, the confirmation and the buttons. */
function AccessEditor({ userId, email, row, t, onDone }: { userId: string; email: string | null; row: AccessRow | null; t: Tr; onDone?: () => void }) {
  const save = useServerFn(setAccountingAccessFn);
  const refresh = useRefreshAccounting();
  const [permissions, setPermissions] = useState<AccountingPermission[]>(row?.permissions ?? []);
  const [note, setNote] = useState(row?.note ?? "");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const active = row?.active ?? false;

  async function send(next: { permissions: AccountingPermission[]; active: boolean }) {
    setBusy(true);
    setStatus(IDLE);
    try {
      const result: AccountingSave = await save({ data: {
        userId, permissions: next.permissions, active: next.active, note: note.trim() ? note.trim() : null, expectedVersion: row?.version ?? 0,
      } });
      setStatus(result.ok ? { kind: "saved" } : { kind: "error", code: result.code });
      setConfirmed(false);
      await refresh();
      if (result.ok) onDone?.();
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-all text-sm font-medium text-foreground">{email ?? t("unknown_account")}</span>
        {row && <Badge tone={active ? "good" : "muted"}>{t(active ? "access_active" : "access_off")}</Badge>}
      </div>
      {row?.superAdmin && <p className={hint}>{t("row_is_super")}</p>}
      <PermissionBoxes value={permissions} onChange={setPermissions} t={t} disabled={busy} />
      <Field label={t("access_note_label")}>
        <input className={wide} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        <span>{t("confirm_access")}</span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {(!row || active) && (
          <button type="button" className={primaryButton} disabled={busy || !confirmed || permissions.length === 0}
            onClick={() => void send({ permissions, active: true })}>{t(row ? "save_access" : "grant")}</button>
        )}
        {row && active && (
          <button type="button" className={dangerButton} disabled={busy || !confirmed}
            onClick={() => void send({ permissions: row.permissions, active: false })}>{t("revoke")}</button>
        )}
        {row && !active && (
          <button type="button" className={primaryButton} disabled={busy || !confirmed || permissions.length === 0}
            onClick={() => void send({ permissions, active: true })}>{t("restore")}</button>
        )}
        {!row && onDone && <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>}
        <StatusLine status={status} t={t} />
      </div>
    </div>
  );
}

function FindUser({ t }: { t: Tr }) {
  const find = useServerFn(findAccountingUserFn);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<FoundUser | null>(null);
  async function run() {
    setBusy(true);
    setFound(null);
    try { setFound(await find({ data: { email: email.trim() } })); } catch { setFound({ ok: false, code: "failed" }); } finally { setBusy(false); }
  }
  const refusal = found && !found.ok ? (found.code === "no_account" || found.code === "forbidden" ? `err_${found.code}` : "err_failed") : null;
  return (
    <section className={`${card} space-y-3`}>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <div className="min-w-0 flex-1 basis-64">
          <Field label={t("find_email")}>
            <input type="email" className={wide} maxLength={254} value={email} autoComplete="off" onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </div>
        <button type="submit" className={primaryButton} disabled={busy || email.trim().length < 3}>{t("find")}</button>
      </form>
      {refusal && <p role="alert" className="text-xs text-destructive">{t(refusal)}</p>}
      {found?.ok && found.superAdmin && <p role="status" className="text-sm text-foreground">{found.email}: {t("found_super")}</p>}
      {found?.ok && !found.superAdmin && found.listed && <p role="status" className="text-sm text-foreground">{found.email}: {t("found_listed")}</p>}
      {found?.ok && !found.superAdmin && !found.listed && (
        <div className="border-t border-border/40 pt-3">
          <h3 className={`${heading} mb-2`}>{t("new_access")}</h3>
          <AccessEditor userId={found.userId} email={found.email} row={null} t={t} onDone={() => { setFound(null); setEmail(""); }} />
        </div>
      )}
    </section>
  );
}

export function AccessTab({ t }: { t: Tr }) {
  const load = useServerFn(loadAccountingAccessFn);
  const q = useAccountingQuery(["access"], () => load());
  return (
    <div className="space-y-3">
      <Note>{t("access_only_super")} {t("access_note")}</Note>
      <FindUser t={t} />
      <Loaded q={q} t={t}>
        {(rows) => rows.length === 0 ? <p className={`${card} ${hint}`}>{t("no_access_rows")}</p> : (
          <>
            {rows.map((row) => (
              <section key={`${row.userId}:${row.version}`} className={card}>
                <AccessEditor userId={row.userId} email={row.email} row={row} t={t} />
              </section>
            ))}
          </>
        )}
      </Loaded>
    </div>
  );
}
