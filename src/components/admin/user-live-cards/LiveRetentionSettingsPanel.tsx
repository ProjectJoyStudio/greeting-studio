import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { getLiveRetentionSettings, setLiveRetentionSetting } from "@/lib/admin/live-retention.functions";
import { UNIT_HOURS, toHours, type RetentionKind, type RetentionUnit } from "@/lib/greeting-card/retention";

const UNITS: RetentionUnit[] = ["hours", "days", "months", "years"];

function split(hours: number): { amount: number; unit: RetentionUnit } {
  for (const u of ["years", "months", "days"] as const) {
    if (hours % UNIT_HOURS[u] === 0) return { amount: hours / UNIT_HOURS[u], unit: u };
  }
  return { amount: hours, unit: "hours" };
}

function Row({ kind, hours }: { kind: RetentionKind; hours: number }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const save = useServerFn(setLiveRetentionSetting);
  const [amount, setAmount] = useState(split(hours).amount);
  const [unit, setUnit] = useState<RetentionUnit>(split(hours).unit);
  const [confirm, setConfirm] = useState<{ affected: number; wouldExpire: number } | null>(null);
  useEffect(() => {
    const s = split(hours);
    setAmount(s.amount);
    setUnit(s.unit);
  }, [hours]);

  const m = useMutation({
    mutationFn: (confirmShorten: boolean) =>
      save({ data: { kind, hours: toHours(amount, unit), confirmShorten } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setConfirm({ affected: res.affected, wouldExpire: res.wouldExpire });
        return;
      }
      setConfirm(null);
      toast.success(`${t("crt_saved")} · ${t("crt_recalc_done").replace("{n}", String(res.affected))}`);
      qc.invalidateQueries({ queryKey: ["admin-live-retention"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "error"),
  });

  const valid = Number.isFinite(amount) && amount > 0 && toHours(amount, unit) >= 1;
  return (
    <div className="space-y-2 rounded-xl border border-border/60 p-4">
      <p className="text-sm font-medium">{t(kind === "completed" ? "crt_completed" : "crt_deleted")}</p>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="number"
          min={1}
          aria-label={t(kind === "completed" ? "crt_completed" : "crt_deleted")}
          value={amount}
          onChange={(e) => {
            setAmount(Number(e.target.value));
            setConfirm(null);
          }}
          className="w-28 rounded-lg border border-border/60 bg-background px-3 py-2 text-sm"
        />
        <select
          value={unit}
          onChange={(e) => {
            setUnit(e.target.value as RetentionUnit);
            setConfirm(null);
          }}
          className="rounded-lg border border-border/60 bg-background px-3 py-2 text-sm"
        >
          {UNITS.map((u) => (
            <option key={u} value={u}>
              {t(`crt_unit_${u}`)}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!valid || m.isPending}
          onClick={() => m.mutate(false)}
          className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {m.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("crt_save")}
        </button>
      </div>
      {m.isError && <p role="alert" className="text-sm text-destructive">{m.error.message}</p>}
      {confirm && (
        <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <p>{t("crt_shorten_warning").replace("{n}", String(confirm.affected))}</p>
          {confirm.wouldExpire > 0 && (
            <p className="font-medium text-destructive">{t("crt_would_expire").replace("{n}", String(confirm.wouldExpire))}</p>
          )}
          <button
            type="button"
            onClick={() => m.mutate(true)}
            className="rounded-full bg-destructive px-4 py-1.5 text-xs font-medium text-destructive-foreground"
          >
            {t("crt_confirm")}
          </button>
        </div>
      )}
    </div>
  );
}

/** Global Create Card keep periods (Admin and Super Admin only). */
export function LiveRetentionSettingsPanel() {
  const { t, lang } = useI18n();
  const fetch = useServerFn(getLiveRetentionSettings);
  const q = useQuery({ queryKey: ["admin-live-retention"], queryFn: () => fetch(), retry: false });
  return (
    <section className="mb-6 space-y-3 rounded-2xl border border-border/60 bg-card p-5" data-testid="live-retention">
      <h2 className="text-base font-semibold">Live Cards · {t("crt_title")}</h2>
      <p className="text-xs text-muted-foreground">{{ru:"Все заказы Live Cards: пересчёт от первоначальных событий; исторические даты без доказательств не меняются. Незавершённые заказы не истекают.",en:"All Live Cards orders: deadlines use original events. Historical dates without evidence stay unchanged. Unfinished orders never expire.",de:"Alle Live-Cards-Aufträge: Fristen ab ursprünglichen Ereignissen. Alte Daten ohne Nachweis bleiben unverändert. Unfertige Aufträge verfallen nicht.",uk:"Усі замовлення Live Cards: строки від початкових подій. Історичні дати без доказів не змінюються. Незавершені замовлення не закінчуються.",fr:"Toutes les commandes Live Cards : délais à partir des événements initiaux. Anciennes dates sans preuve inchangées. Les commandes inachevées n’expirent pas.",pl:"Wszystkie zamówienia Live Cards: terminy od pierwotnych zdarzeń. Historyczne daty bez dowodów pozostają bez zmian. Niedokończone zamówienia nie wygasają."}[lang]}</p>
      {q.isPending ? (
        <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("crt_loading")}
        </div>
      ) : q.isError && !q.data ? (
        <div role="alert" className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-4">
          <p className="text-sm text-destructive">{t("crt_load_error")}</p>
          <p className="text-xs text-muted-foreground">{q.error.message}</p>
          <button
            type="button"
            onClick={() => void q.refetch()}
            disabled={q.isFetching}
            className="inline-flex items-center gap-2 rounded-full border border-border/60 px-4 py-2 text-sm hover:bg-secondary disabled:opacity-50"
          >
            {q.isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
            {t("crt_retry")}
          </button>
        </div>
      ) : q.data ? (
        <>
          {q.isError && <p role="alert" className="text-sm text-destructive">{t("crt_load_error")}</p>}
          {!q.data.completedEnabled && <p role="status" className="text-xs text-muted-foreground">{{ru:"Срок после выдачи ещё не включён. Укажите период и сохраните его: пересчёт будет от исходной первой выдачи, не от даты сохранения настройки.",en:"Post-delivery expiry is not enabled. Save a duration to enable it; deadlines use the original first delivery, not today.",de:"Ablauf nach Auslieferung ist nicht aktiviert. Dauer speichern; Fristen beginnen mit der ursprünglichen Auslieferung, nicht heute.",uk:"Строк після видачі ще не ввімкнений. Збережіть період; відлік від початкової видачі, не від сьогодні.",fr:"L’expiration après remise n’est pas activée. Enregistrez une durée ; le calcul part de la première remise initiale.",pl:"Wygasanie po przekazaniu nie jest włączone. Zapisz okres; terminy liczone są od pierwotnego przekazania."}[lang]}</p>}
          <Row kind="completed" hours={q.data.completed} />
          <Row kind="deleted" hours={q.data.deleted} />

        </>
      ) : null}
    </section>
  );
}
