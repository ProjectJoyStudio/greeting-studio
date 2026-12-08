import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { getLiveRetentionSettings, setLiveExpiryEnabled, setLiveRetentionSetting } from "@/lib/admin/live-retention.functions";
import { UNIT_HOURS, toHours, type RetentionKind, type RetentionUnit } from "@/lib/greeting-card/retention";

const UNITS: RetentionUnit[] = ["hours", "days", "months", "years"];

function split(hours: number): { amount: number; unit: RetentionUnit } {
  for (const u of ["years", "months", "days"] as const) {
    if (hours % UNIT_HOURS[u] === 0) return { amount: hours / UNIT_HOURS[u], unit: u };
  }
  return { amount: hours, unit: "hours" };
}

type L = Record<"ru" | "en" | "de" | "uk" | "fr" | "pl", string>;
const TXT = {
  nowTitle: { ru: "Действует сейчас", en: "In effect now", de: "Aktuell wirksam", uk: "Діє зараз", fr: "En vigueur actuellement", pl: "Obowiązuje teraz" },
  nowHint: { ru: "Именно эти значения читает очистка Live Cards. Других действующих настроек хранения для Live Cards нет.", en: "These are the exact values the Live Cards cleanup reads. No other retention setting is in force for Live Cards.", de: "Genau diese Werte liest die Live-Cards-Bereinigung. Andere Aufbewahrungseinstellungen gelten für Live Cards nicht.", uk: "Саме ці значення читає очищення Live Cards. Інших чинних налаштувань зберігання для Live Cards немає.", fr: "Ce sont exactement les valeurs lues par le nettoyage Live Cards. Aucun autre réglage de conservation ne s’applique à Live Cards.", pl: "Dokładnie te wartości odczytuje czyszczenie Live Cards. Żadne inne ustawienia przechowywania nie obowiązują dla Live Cards." },
  after: { ru: "Срок после первого скачивания или отправки файла", en: "Period after the first download or file share", de: "Frist nach dem ersten Download oder Teilen der Datei", uk: "Строк після першого завантаження або надсилання файлу", fr: "Durée après le premier téléchargement ou partage du fichier", pl: "Okres po pierwszym pobraniu lub udostępnieniu pliku" },
  auto: { ru: "Автоматическое удаление после выдачи", en: "Automatic deletion after delivery", de: "Automatisches Löschen nach Auslieferung", uk: "Автоматичне видалення після видачі", fr: "Suppression automatique après remise", pl: "Automatyczne usuwanie po przekazaniu" },
  bin: { ru: "Срок восстановления после удаления", en: "Recovery period after deletion", de: "Wiederherstellungsfrist nach dem Löschen", uk: "Строк відновлення після видалення", fr: "Délai de récupération après suppression", pl: "Okres odzyskiwania po usunięciu" },
  on: { ru: "Включено", en: "On", de: "Ein", uk: "Увімкнено", fr: "Activée", pl: "Włączone" },
  off: { ru: "Выключено", en: "Off", de: "Aus", uk: "Вимкнено", fr: "Désactivée", pl: "Wyłączone" },
  offNote: { ru: "Пока выключено, выданные открытки не удаляются по сроку, а сохранённый срок ни на что не влияет.", en: "While off, delivered cards are not deleted by deadline and the saved period has no effect.", de: "Solange aus, werden ausgelieferte Karten nicht nach Frist gelöscht; die gespeicherte Frist wirkt nicht.", uk: "Поки вимкнено, видані листівки не видаляються за строком, а збережений строк ні на що не впливає.", fr: "Tant que c’est désactivé, les cartes remises ne sont pas supprimées à échéance et la durée enregistrée est sans effet.", pl: "Gdy wyłączone, przekazane kartki nie są usuwane po terminie, a zapisany okres nie ma skutku." },
  enable: { ru: "Включить автоматическое удаление", en: "Turn automatic deletion on", de: "Automatisches Löschen einschalten", uk: "Увімкнути автоматичне видалення", fr: "Activer la suppression automatique", pl: "Włącz automatyczne usuwanie" },
  disable: { ru: "Выключить автоматическое удаление", en: "Turn automatic deletion off", de: "Automatisches Löschen ausschalten", uk: "Вимкнути автоматичне видалення", fr: "Désactiver la suppression automatique", pl: "Wyłącz automatyczne usuwanie" },
  confirmOn: { ru: "После включения выданные открытки будут удаляться через {p} после первой выдачи. Сроки считаются от исходной даты выдачи, не от сегодняшнего дня. Выданных заказов: {n}. Уже с истёкшим сроком (попадут в ближайшую очистку): {x}.", en: "Once on, delivered cards are deleted {p} after their first delivery. Deadlines count from the original delivery date, not from today. Delivered orders: {n}. Already past the deadline (picked up by the next cleanup): {x}.", de: "Nach dem Einschalten werden ausgelieferte Karten {p} nach der ersten Auslieferung gelöscht. Fristen zählen ab dem ursprünglichen Datum, nicht ab heute. Ausgelieferte Aufträge: {n}. Bereits abgelaufen (nächste Bereinigung): {x}.", uk: "Після ввімкнення видані листівки видалятимуться через {p} після першої видачі. Строки рахуються від початкової дати видачі, не від сьогодні. Виданих замовлень: {n}. Уже з минулим строком (потраплять у найближче очищення): {x}.", fr: "Une fois activée, les cartes remises sont supprimées {p} après leur première remise. Les délais partent de la date de remise initiale, pas d’aujourd’hui. Commandes remises : {n}. Déjà échues (prochain nettoyage) : {x}.", pl: "Po włączeniu przekazane kartki będą usuwane {p} po pierwszym przekazaniu. Terminy liczone są od pierwotnej daty, nie od dziś. Przekazanych zamówień: {n}. Już po terminie (najbliższe czyszczenie): {x}." },
  confirmBtn: { ru: "Да, включить", en: "Yes, turn on", de: "Ja, einschalten", uk: "Так, увімкнути", fr: "Oui, activer", pl: "Tak, włącz" },
  cancel: { ru: "Отмена", en: "Cancel", de: "Abbrechen", uk: "Скасувати", fr: "Annuler", pl: "Anuluj" },
  turnedOn: { ru: "Автоматическое удаление включено. Пересчитано заказов: {n}.", en: "Automatic deletion is on. Orders recalculated: {n}.", de: "Automatisches Löschen ist ein. Neu berechnete Aufträge: {n}.", uk: "Автоматичне видалення ввімкнено. Перераховано замовлень: {n}.", fr: "Suppression automatique activée. Commandes recalculées : {n}.", pl: "Automatyczne usuwanie włączone. Przeliczono zamówień: {n}." },
  turnedOff: { ru: "Автоматическое удаление выключено. Сроки после выдачи сняты, даты выдачи не изменены.", en: "Automatic deletion is off. After-delivery deadlines were removed; delivery dates are unchanged.", de: "Automatisches Löschen ist aus. Fristen nach Auslieferung entfernt; Auslieferungsdaten unverändert.", uk: "Автоматичне видалення вимкнено. Строки після видачі знято, дати видачі не змінено.", fr: "Suppression automatique désactivée. Échéances après remise retirées ; dates de remise inchangées.", pl: "Automatyczne usuwanie wyłączone. Terminy po przekazaniu usunięto; daty przekazania bez zmian." },
  savedInactive: { ru: "Срок сохранён. Он начнёт действовать после включения автоматического удаления.", en: "Period saved. It takes effect once automatic deletion is turned on.", de: "Frist gespeichert. Sie gilt, sobald das automatische Löschen eingeschaltet ist.", uk: "Строк збережено. Він почне діяти після ввімкнення автоматичного видалення.", fr: "Durée enregistrée. Elle s’appliquera une fois la suppression automatique activée.", pl: "Okres zapisany. Zacznie obowiązywać po włączeniu automatycznego usuwania." },
  never: { ru: "Незавершённые и сохранённые, но не выданные открытки автоматически не удаляются.", en: "Unfinished cards and saved cards that were never delivered are not deleted automatically.", de: "Unfertige und gespeicherte, aber nicht ausgelieferte Karten werden nicht automatisch gelöscht.", uk: "Незавершені та збережені, але не видані листівки автоматично не видаляються.", fr: "Les cartes inachevées ou enregistrées mais jamais remises ne sont pas supprimées automatiquement.", pl: "Niedokończone oraz zapisane, lecz nieprzekazane kartki nie są usuwane automatycznie." },
} satisfies Record<string, L>;

function Row({ kind, hours, label, inactive = false }: { kind: RetentionKind; hours: number; label: string; inactive?: boolean }) {
  const { t, lang } = useI18n();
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
      toast.success(
        res.recalculated === false
          ? TXT.savedInactive[lang]
          : `${t("crt_saved")} · ${t("crt_recalc_done").replace("{n}", String(res.affected))}`,
      );
      qc.invalidateQueries({ queryKey: ["admin-live-retention"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "error"),
  });

  const valid = Number.isFinite(amount) && amount > 0 && toHours(amount, unit) >= 1;
  return (
    <div className="space-y-2 rounded-xl border border-border/60 p-4">
      <p className="text-sm font-medium">{label}</p>
      {inactive && <p className="text-xs text-muted-foreground">{TXT.offNote[lang]}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="number"
          min={1}
          aria-label={label}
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

function ExpirySwitch({ enabled, hours }: { enabled: boolean; hours: number }) {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const save = useServerFn(setLiveExpiryEnabled);
  const [ask, setAsk] = useState<{ affected: number; wouldExpire: number; hours: number } | null>(null);
  const m = useMutation({
    mutationFn: (v: { enabled: boolean; confirm: boolean }) => save({ data: v }),
    onSuccess: (res) => {
      if (!res.ok) {
        setAsk({ affected: res.affected, wouldExpire: res.wouldExpire, hours: res.hours });
        return;
      }
      setAsk(null);
      toast.success(res.enabled ? TXT.turnedOn[lang].replace("{n}", String(res.affected)) : TXT.turnedOff[lang]);
      qc.invalidateQueries({ queryKey: ["admin-live-retention"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "error"),
  });
  const p = split(ask?.hours ?? hours);
  return (
    <div className="space-y-2 rounded-xl border border-border/60 p-4" data-testid="live-expiry-switch">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium">
          {TXT.auto[lang]}:{" "}
          <span className={enabled ? "text-destructive" : "text-muted-foreground"}>{enabled ? TXT.on[lang] : TXT.off[lang]}</span>
        </p>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          disabled={m.isPending}
          onClick={() => m.mutate({ enabled: !enabled, confirm: false })}
          className="inline-flex items-center gap-2 rounded-full border border-border/60 px-4 py-2 text-sm font-medium hover:bg-secondary disabled:opacity-50"
        >
          {m.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          {enabled ? TXT.disable[lang] : TXT.enable[lang]}
        </button>
      </div>
      {!enabled && <p className="text-xs text-muted-foreground">{TXT.offNote[lang]}</p>}
      {ask && (
        <div role="alertdialog" className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <p>
            {TXT.confirmOn[lang]
              .replace("{p}", `${p.amount} ${t(`crt_unit_${p.unit}`)}`)
              .replace("{n}", String(ask.affected))
              .replace("{x}", String(ask.wouldExpire))}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => m.mutate({ enabled: true, confirm: true })}
              className="rounded-full bg-destructive px-4 py-1.5 text-xs font-medium text-destructive-foreground"
            >
              {TXT.confirmBtn[lang]}
            </button>
            <button type="button" onClick={() => setAsk(null)} className="rounded-full border border-border/60 px-4 py-1.5 text-xs">
              {TXT.cancel[lang]}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Global Live Cards keep periods — the only ones the Live Cards cleanup reads (Admin and Super Admin only). */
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
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm" data-testid="live-retention-effective">
            <p className="font-semibold">{TXT.nowTitle[lang]}</p>
            <ul className="mt-2 space-y-1">
              {(() => {
                const c = split(q.data.completed);
                const d = split(q.data.deleted);
                return (
                  <>
                    <li>{TXT.auto[lang]}: <strong>{q.data.completedEnabled ? TXT.on[lang] : TXT.off[lang]}</strong></li>
                    <li>{TXT.after[lang]}: <strong>{c.amount} {t(`crt_unit_${c.unit}`)}</strong>{!q.data.completedEnabled && ` — ${TXT.off[lang].toLowerCase()}`}</li>
                    <li>{TXT.bin[lang]}: <strong>{d.amount} {t(`crt_unit_${d.unit}`)}</strong></li>
                  </>
                );
              })()}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">{TXT.nowHint[lang]} {TXT.never[lang]}</p>
          </div>
          <ExpirySwitch enabled={q.data.completedEnabled} hours={q.data.completed} />
          <Row kind="completed" hours={q.data.completed} label={TXT.after[lang]} inactive={!q.data.completedEnabled} />
          <Row kind="deleted" hours={q.data.deleted} label={TXT.bin[lang]} />
        </>
      ) : null}
    </section>
  );
}
