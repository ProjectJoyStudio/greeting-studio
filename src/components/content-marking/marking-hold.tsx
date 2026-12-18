// The customer's message for a finished file that is not ready to leave yet because its AI
// content marking is still missing (order 30.2). One place for all products: the server says
// which of the three situations it is, this shows the translated message with what the customer
// can do. None of the actions creates anything again or costs credits.
import { toast } from "sonner";
import { holdKindOf, type HoldKind } from "@/lib/content-marking/hold";

type Translate = (key: string) => string;

export const holdTitle = (kind: HoldKind, t: Translate): string => t(`mark_hold_${kind}_title`);
export const holdText = (kind: HoldKind, t: Translate): string => t(`mark_hold_${kind}_desc`);

const openSupport = (): void => {
  window.location.assign("/dashboard/support");
};

/** Shows the message for one kind of hold. `retry` asks the server again for the same file. */
export function notifyMarkingHold(kind: HoldKind, t: Translate, retry?: () => void): void {
  const action = kind === "failed"
    ? { label: t("mark_hold_contact_support"), onClick: openSupport }
    : retry ? { label: t("mark_hold_check_again"), onClick: retry } : undefined;
  const options = { description: holdText(kind, t), duration: 12_000, ...(action ? { action } : {}) };
  if (kind === "failed") toast.error(holdTitle(kind, t), options);
  else toast.message(holdTitle(kind, t), options);
}

/**
 * For a download or share that failed: a marking hold gets its own clear message, anything else
 * keeps the page's usual error text. Returns true when it was a hold.
 */
export function notifyDeliveryProblem(error: unknown, t: Translate, fallbackKey: string, retry?: () => void): boolean {
  const kind = holdKindOf(error);
  if (kind) {
    notifyMarkingHold(kind, t, retry);
    return true;
  }
  toast.error(t(fallbackKey));
  return false;
}

/** The same message inside a page, where a toast would be missed. */
export function MarkingHoldNotice({ kind, t, onRetry }: { kind: HoldKind; t: Translate; onRetry?: () => void }) {
  return (
    <div role={kind === "failed" ? "alert" : "status"} className="rounded-xl border border-border bg-muted/60 p-3 text-sm">
      <p className="font-medium text-foreground">{holdTitle(kind, t)}</p>
      <p className="mt-1 text-muted-foreground">{holdText(kind, t)}</p>
      {kind === "failed" ? (
        <a href="/dashboard/support" className="mt-2 inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">{t("mark_hold_contact_support")}</a>
      ) : onRetry ? (
        <button type="button" onClick={onRetry} className="mt-2 inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">{t("mark_hold_check_again")}</button>
      ) : null}
    </div>
  );
}
