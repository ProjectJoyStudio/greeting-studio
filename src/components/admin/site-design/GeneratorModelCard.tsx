// "Модель для оформления сайта": what the central generator configuration has
// assigned to website design, which registered image models could be assigned,
// what each is known to accept, and — for those who hold the central
// permission — the action that changes the assignment. Nothing is stored here:
// the Generators configuration is the only source.
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { GENERATION_FORMATS, type ModelCapabilities, type Support } from "@/lib/site-design/capabilities";
import { GENERATION_ASPECTS, type GeneratorInfo } from "@/lib/site-design/model";
import { assignSiteDesignGeneratorFn } from "@/lib/site-design/site-design.functions";
import { Confirm, badge, button, card, errorText, field, hint, label, primary, type T } from "./shared";

const usd = (value: number): string => `$${value.toFixed(value < 0.1 ? 4 : 2)}`;

function listed(t: T, cap: ModelCapabilities, state: Support, of: "aspects" | "formats"): string | null {
  const names = of === "aspects"
    ? GENERATION_ASPECTS.filter((a) => cap.aspects[a] === state)
    : GENERATION_FORMATS.filter((f) => cap.formats[f] === state).map((f) => f.toUpperCase());
  return names.length ? `${t(`cap_${state}`)}: ${names.join(", ")}` : null;
}

function Capabilities({ t, cap }: { t: T; cap: ModelCapabilities }) {
  const shapes = (["supported", "unverified", "unsupported"] as const).map((s) => listed(t, cap, s, "aspects")).filter(Boolean);
  const formats = cap.formatSelectable
    ? (["supported", "unverified", "unsupported"] as const).map((s) => listed(t, cap, s, "formats")).filter(Boolean)
    : [t("cap_format_fixed")];
  const sizes = GENERATION_ASPECTS.filter((a) => cap.sizes[a] && cap.aspects[a] !== "unsupported").map((a) => `${a} → ${cap.sizes[a]?.width}×${cap.sizes[a]?.height}`);
  return (
    <dl className="mt-2 space-y-1 text-[11px] leading-snug text-muted-foreground">
      <div><dt className="inline font-medium text-foreground">{t("cap_source")}: </dt><dd className="inline">{t(`cap_source_${cap.source}`)}</dd></div>
      <div><dt className="inline font-medium text-foreground">{t("cap_shapes")}: </dt><dd className="inline">{shapes.join(" · ")}</dd></div>
      {sizes.length > 0 && <div><dt className="inline font-medium text-foreground">{t("cap_sizes")}: </dt><dd className="inline">{sizes.join(", ")}</dd></div>}
      <div><dt className="inline font-medium text-foreground">{t("cap_resolutions")}: </dt><dd className="inline">{cap.resolutions ? cap.resolutions.join(", ") : t("cap_resolutions_none")}</dd></div>
      <div><dt className="inline font-medium text-foreground">{t("cap_formats")}: </dt><dd className="inline">{formats.join(" · ")}</dd></div>
      <div><dt className="inline font-medium text-foreground">{t("cap_transparency")}: </dt><dd className="inline">{t(cap.nativeTransparency === "stated" ? "cap_transparency_stated" : "cap_transparency_none")}</dd></div>
    </dl>
  );
}

export function GeneratorModelCard({ t, info, failed, onInfo }: { t: T; info: GeneratorInfo | null; failed: boolean; onInfo: (info: GeneratorInfo) => void }) {
  const assign = useServerFn(assignSiteDesignGeneratorFn);
  const [choice, setChoice] = useState({ primary: "", backup: "" });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [details, setDetails] = useState(false);

  const storedPrimary = info?.primary?.key ?? "";
  const storedBackup = info?.backup?.key ?? "";
  // The selects always start from what is stored, never from an earlier click.
  useEffect(() => { setChoice({ primary: storedPrimary, backup: storedBackup }); }, [storedPrimary, storedBackup]);

  async function save() {
    setBusy(true);
    setNote(null);
    try {
      const result = await assign({ data: { primary: choice.primary || null, backup: choice.backup || null } });
      if (!result.ok) { setNote({ ok: false, text: errorText(t, result.code) }); return; }
      onInfo(result.info);
      setNote({ ok: true, text: t("gen_assign_saved") });
    } catch {
      setNote({ ok: false, text: t("err_unavailable") });
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  const inService = info?.candidates.filter((c) => c.inService) ?? [];
  const labelOf = (key: string) => info?.candidates.find((c) => c.key === key)?.label ?? t("gen_not_selected");
  const changed = choice.primary !== storedPrimary || choice.backup !== storedBackup;
  const invalid = choice.primary !== "" && choice.primary === choice.backup;

  return (
    <section className={card}>
      <h2 className="text-sm font-semibold text-foreground">{t("gen_model_title")}</h2>
      {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("err_unavailable")}</p>}
      {info && (
        <>
          <p role="status" className={`mt-2 text-xs font-medium ${info.unavailable ? "text-destructive" : "text-foreground"}`}>
            {t(info.unavailable === "not_selected" ? "gen_state_not_selected" : info.unavailable === "model_off" ? "gen_state_model_off" : "gen_state_ready")}
          </p>
          <dl className="mt-2 space-y-1 text-xs text-foreground">
            <div><dt className="inline font-medium">{t("gen_primary")}: </dt><dd className="inline">{info.primary?.label ?? t("gen_not_selected")}</dd></div>
            <div><dt className="inline font-medium">{t("gen_backup")}: </dt><dd className="inline">{info.backup?.label ?? t("gen_not_selected")}</dd></div>
            <div><dt className="inline font-medium">{t("gen_reserves")}: </dt><dd className="inline">{info.reserves.length ? info.reserves.map((r) => r.label).join(", ") : t("gen_none")}</dd></div>
          </dl>
          <p className={`${hint} mt-2`}>{t("gen_model_hint")}</p>

          {info.canAssign ? (
            <div className="mt-4 rounded-lg border border-border/50 p-3">
              <h3 className="text-xs font-semibold text-foreground">{t("gen_assign_title")}</h3>
              <p className={`${hint} mt-1`}>{t("gen_assign_hint")}</p>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <label className={label}>{t("gen_primary")}
                  <select className={`${field} mt-1`} value={choice.primary} disabled={busy} onChange={(e) => setChoice({ ...choice, primary: e.target.value })}>
                    <option value="">{t("gen_not_selected")}</option>
                    {/* A stored model that is switched off stays visible, so the select never shows something else than what is saved. */}
                    {info.candidates.filter((c) => c.inService || c.key === storedPrimary).map((c) => <option key={c.key} value={c.key} disabled={!c.inService}>{c.label}{c.inService ? "" : ` — ${t("gen_candidate_off")}`}</option>)}
                  </select>
                </label>
                <label className={label}>{t("gen_backup")}
                  <select className={`${field} mt-1`} value={choice.backup} disabled={busy} onChange={(e) => setChoice({ ...choice, backup: e.target.value })}>
                    <option value="">{t("gen_not_selected")}</option>
                    {info.candidates.filter((c) => c.inService || c.key === storedBackup).map((c) => <option key={c.key} value={c.key} disabled={!c.inService || c.key === choice.primary}>{c.label}{c.inService ? "" : ` — ${t("gen_candidate_off")}`}</option>)}
                  </select>
                </label>
              </div>
              {inService.length === 0 && <p className={`${hint} mt-2`}>{t("gen_assign_none_in_service")}</p>}
              {invalid && <p role="alert" className="mt-2 text-xs text-destructive">{t("gen_assign_same")}</p>}
              <button type="button" className={`${primary} mt-3`} disabled={busy || !changed || invalid} onClick={() => setConfirming(true)}>{t("gen_assign_save")}</button>
            </div>
          ) : (
            <p className="mt-3 rounded-lg border border-border/50 p-3 text-xs text-foreground">{t("gen_assign_readonly")}</p>
          )}
          {note && <p role={note.ok ? "status" : "alert"} className={`mt-2 text-xs ${note.ok ? "text-foreground" : "text-destructive"}`}>{note.text}</p>}

          <div className="mt-4">
            <button type="button" className={button} aria-expanded={details} onClick={() => setDetails(!details)}>
              {t(details ? "gen_candidates_hide" : "gen_candidates_show")} · {info.candidates.length}
            </button>
            {details && (
              <>
                <p className={`${hint} mt-2`}>{t("gen_candidates_hint")}</p>
                <ul className="mt-2 grid gap-3 lg:grid-cols-2">
                  {info.candidates.map((c) => (
                    <li key={c.key} className="rounded-lg border border-border/50 bg-background p-3">
                      <p className="text-xs font-medium text-foreground">{c.label}</p>
                      <p className="mt-1 flex flex-wrap gap-1">
                        <span className={badge}>{c.provider}</span>
                        <span className={badge}>{t(c.inService ? "gen_candidate_on" : "gen_candidate_off")}</span>
                        {c.key === storedPrimary && <span className={badge}>{t("gen_primary")}</span>}
                        {c.key === storedBackup && <span className={badge}>{t("gen_backup")}</span>}
                        <span className={badge}>{t("gen_cost")}: {c.costUsd === null ? t("gen_cost_unknown") : usd(c.costUsd)}</span>
                      </p>
                      <Capabilities t={t} cap={c.capabilities} />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </>
      )}
      <Link to="/admin/generators" className={`${button} mt-4`}>{t("gen_open_generators")}</Link>

      <Confirm
        open={confirming} busy={busy} title={t("gen_assign_confirm_title")} confirm={t("gen_assign_save")} cancel={t("cancel")}
        onClose={() => setConfirming(false)} onConfirm={() => void save()}
        text={<>
          <p>{t("gen_primary")}: {choice.primary ? labelOf(choice.primary) : t("gen_not_selected")}</p>
          <p>{t("gen_backup")}: {choice.backup ? labelOf(choice.backup) : t("gen_not_selected")}</p>
          <p>{t("gen_assign_confirm_text")}</p>
        </>}
      />
    </section>
  );
}
