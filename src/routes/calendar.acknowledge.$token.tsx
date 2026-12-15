import { useState, type ReactNode } from "react";
import { createFileRoute, Link, type ErrorComponentProps } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { BellOff, CheckCircle2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { confirmCalendarAckFn, loadCalendarAckFn } from "@/lib/greeting-calendar/reminders.functions";
import { useI18n } from "@/lib/i18n";

// The page behind "Acknowledged — stop reminders" in a reminder email. Opening it
// (also by a mail scanner or a link preview) changes nothing: reminders stop only
// after the button here is pressed. The signed token in the address is the only key.
export const Route = createFileRoute("/calendar/acknowledge/$token")({
  loader: ({ params }) => loadCalendarAckFn({ data: { token: params.token.slice(0, 160) } }),
  headers: () => ({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" }),
  head: () => ({
    meta: [
      { title: "Stop reminders — Project Joy Greeting Calendar" },
      { name: "description", content: "Confirm a Greeting Calendar reminder to stop today's hourly reminders." },
      { property: "og:title", content: "Stop reminders — Project Joy Greeting Calendar" },
      { property: "og:description", content: "Confirm a Greeting Calendar reminder to stop today's hourly reminders." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  errorComponent: AckError,
  notFoundComponent: () => <Frame><Message textKey="calendar_ack_page_invalid" /></Frame>,
  component: AckPage,
});

function Frame({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <main className="min-h-screen bg-background px-4 py-8 sm:px-6">
      <div className="mx-auto w-full max-w-md space-y-6">
        <p className="font-display text-lg font-semibold text-primary">Project Joy</p>
        <section className="rounded-3xl border border-border/60 bg-card/70 p-5 sm:p-6">{children}</section>
        <p className="text-sm">
          <Link to="/dashboard/calendar" className="font-medium text-foreground underline underline-offset-4">
            <span>{t("calendar_ack_open")}</span>
          </Link>
        </p>
      </div>
    </main>
  );
}

function Message({ textKey, done = false }: { textKey: string; done?: boolean }) {
  const { t } = useI18n();
  return (
    <p role="status" className="flex items-start gap-3 text-sm text-foreground">
      {done && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
      <span>{t(textKey)}</span>
    </p>
  );
}

function AckError({ reset }: ErrorComponentProps) {
  const { t } = useI18n();
  return (
    <Frame>
      <Message textKey="calendar_ack_error" />
      <Button type="button" variant="outline" className="mt-4 min-h-11" onClick={() => reset()}>
        <span>{t("calendar_retry")}</span>
      </Button>
    </Frame>
  );
}

function AckPage() {
  const { t, lang } = useI18n();
  const view = Route.useLoaderData();
  const { token } = Route.useParams();
  const confirm = useServerFn(confirmCalendarAckFn);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<"acknowledged" | "already" | "closed" | "invalid" | "error" | null>(null);

  if (view.state === "invalid") return <Frame><Message textKey="calendar_ack_page_invalid" /></Frame>;

  const state = result ?? view.state;
  const dateLabel = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${view.date}T00:00:00Z`));
  const press = async () => {
    if (busy) return;
    setBusy(true);
    try {
      setResult(await confirm({ data: { token } }));
    } catch {
      setResult("error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame>
      <h1 className="font-display text-xl font-semibold text-foreground"><span>{t("calendar_ack_page_title")}</span></h1>
      <div className="mt-4 rounded-2xl border border-border/60 bg-background/60 px-4 py-3">
        <p className="truncate text-sm font-medium text-foreground">{view.recipientName}</p>
        <p className="truncate text-sm text-muted-foreground">{view.occasion}</p>
        <p className="text-sm text-muted-foreground">{dateLabel}</p>
      </div>
      <div className="mt-4 space-y-4">
        {(state === "active" || state === "error") && (
          <>
            <p className="text-sm text-foreground"><span>{t("calendar_ack_page_body")}</span></p>
            <Button type="button" className="min-h-11 w-full whitespace-normal" disabled={busy} onClick={() => void press()}>
              <BellOff className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t("calendar_ack_button")}</span>
            </Button>
          </>
        )}
        {state === "error" && <p role="alert" className="text-sm text-destructive"><span>{t("calendar_ack_error")}</span></p>}
        {state === "acknowledged" && <Message textKey={result ? "calendar_ack_page_done" : "calendar_ack_page_already"} done />}
        {state === "already" && <Message textKey="calendar_ack_page_already" done />}
        {state === "closed" && <Message textKey="calendar_ack_page_closed" />}
        {state === "invalid" && <Message textKey="calendar_ack_page_invalid" />}
        <p className="text-xs text-muted-foreground"><span>{t("calendar_ack_page_note")}</span></p>
      </div>
    </Frame>
  );
}
