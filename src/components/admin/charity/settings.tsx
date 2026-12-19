// Appearance and Settings of the JOY Charity Donation Box: the value of one credit, the collection target,
// the illustration, the six-language texts and the on/off switch. The project owner's authorization is
// shown here but can never be granted from this page.
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { CharityChest } from "@/components/charity/CharityChest";
import { ILLUSTRATION_MAX_BYTES } from "@/lib/charity/admin-model";
import { replaceCharityIllustrationFn, restoreCharityIllustrationFn } from "@/lib/charity/admin.functions";
import { saveCharitySettingsFn } from "@/lib/charity/charity.functions";
import { RATE_RULE, TARGET_MAX, type CharityAdminSettings, type CharityCurrentCollection, type CharitySettingsPatch, type CharityTexts } from "@/lib/charity/model";
import { useCharityIllustration } from "@/lib/charity/public-state";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";

import { UnusedFiles } from "./files";
import { Availability, useCharityOverview } from "./home";
import {
  Field, IDLE, LangTabs, LangText, Loaded, Shell, StatusLine, card, credits, eur, fileToBase64, heading, hint, plainButton, primaryButton,
  useCh, useRefreshCharity, wide, type Status, type Tr,
} from "./shared";

type SaveFn = (patch: CharitySettingsPatch) => Promise<string | null>;

function Rate({ settings, save, t }: { settings: CharityAdminSettings; save: SaveFn; t: Tr }) {
  const [raw, setRaw] = useState(settings.rateEur ?? "");
  const [status, setStatus] = useState<Status>(IDLE);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setRaw(settings.rateEur ?? ""); }, [settings.rateEur]);
  async function submit() {
    const value = raw.trim().replace(",", ".");
    // The value stays decimal text end to end; the database checks range and precision again.
    if (value !== "" && (!/^\d{1,4}(\.\d{1,6})?$/.test(value) || Number(value) <= 0 || Number(value) > 1000)) { setStatus({ kind: "error", code: "invalid_rate" }); return; }
    setBusy(true);
    const code = await save({ rateEur: value === "" ? null : value });
    setBusy(false);
    setStatus(code ? { kind: "error", code } : { kind: "saved" });
  }
  return (
    <section className={`${card} space-y-2`} aria-label={t("rate_label")}>
      <h2 className={heading}>{t("rate_label")}</h2>
      <p className={hint}>{t("rate_text")}</p>
      <div className="grid max-w-md grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
        <Field label={t("rate_label")} note={`${t("rate_range")}: ${RATE_RULE.min} – ${RATE_RULE.max} EUR · ${t("rate_precision")}: ${RATE_RULE.decimals}`}>
          <input className={wide} inputMode="decimal" value={raw} onChange={(e) => setRaw(e.target.value)} placeholder={t("not_set")} />
        </Field>
        <button type="button" className={`${primaryButton} mb-5`} disabled={busy} onClick={() => void submit()}>{t("save")}</button>
      </div>
      <p className={hint}>{t("rate_current")}: {settings.rateEur ? eur(settings.rateEur) : t("not_set")}</p>
      <StatusLine status={status} t={t} />
    </section>
  );
}

function Target({ settings, current, save, t, lang }: { settings: CharityAdminSettings; current: CharityCurrentCollection | null; save: SaveFn; t: Tr; lang: Lang }) {
  const [raw, setRaw] = useState(settings.collectionTarget !== null ? String(settings.collectionTarget) : "");
  const [status, setStatus] = useState<Status>(IDLE);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setRaw(settings.collectionTarget !== null ? String(settings.collectionTarget) : ""); }, [settings.collectionTarget]);
  async function submit() {
    const value = raw.trim();
    if (value !== "" && (!/^\d{1,10}$/.test(value) || Number(value) < 1 || Number(value) > TARGET_MAX)) { setStatus({ kind: "error", code: "invalid_target" }); return; }
    setBusy(true);
    const code = await save({ collectionTarget: value === "" ? null : Number(value) });
    setBusy(false);
    setStatus(code ? { kind: "error", code } : { kind: "saved" });
  }
  const show = (value: number | null) => (value !== null ? `${credits(value, lang)} ${t("credits_unit")}` : t("not_set"));
  return (
    <section className={`${card} space-y-2`} aria-label={t("target_title")}>
      <h2 className={heading}>{t("target_title")}</h2>
      <p className={hint}>{t("target_text")}</p>
      <div className="grid max-w-md grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
        <Field label={t("target_field")} note={`1 – ${credits(TARGET_MAX, lang)}`}>
          <input className={wide} inputMode="numeric" value={raw} onChange={(e) => setRaw(e.target.value)} placeholder={t("not_set")} />
        </Field>
        <button type="button" className={`${primaryButton} mb-5`} disabled={busy} onClick={() => void submit()}>{t("save")}</button>
      </div>
      <p className={hint}>
        {t("target_current")}{current ? ` (№${current.number}, ${credits(current.collectedCredits, lang)} ${t("credits_unit")})` : ""}: {show(current?.targetCredits ?? null)}
        {" · "}{t("next_target")}: {show(settings.collectionTarget)}
      </p>
      <StatusLine status={status} t={t} />
    </section>
  );
}

function Illustration({ settings, t }: { settings: CharityAdminSettings; t: Tr }) {
  const replace = useServerFn(replaceCharityIllustrationFn);
  const restore = useServerFn(restoreCharityIllustrationFn);
  const refresh = useRefreshCharity();
  const saved = useCharityIllustration(settings.hasIllustration ? settings.illustrationVersion : null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  // The preview is the chosen file itself, shown from the administrator's own device.
  useEffect(() => {
    if (!file) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function run(work: () => Promise<{ ok: boolean; code?: string }>) {
    setBusy(true);
    setStatus(IDLE);
    let code: string | null = null;
    try {
      const result = await work();
      if (!result.ok) code = result.code ?? "failed";
    } catch { code = "failed"; }
    await refresh();
    setBusy(false);
    if (code) { setStatus({ kind: "error", code }); return; }
    setFile(null);
    setStatus({ kind: "saved" });
  }
  const frame = "flex h-28 w-28 items-center justify-center overflow-hidden rounded-2xl border border-border/60 bg-background";
  return (
    <section className={`${card} space-y-3`} aria-label={t("ill_title")}>
      <h2 className={heading}>{t("ill_title")}</h2>
      <p className={hint}>{t("ill_text")}</p>
      <div className="flex flex-wrap items-start gap-4">
        <figure className="space-y-1">
          <div className={frame}>
            {settings.hasIllustration && saved.data ? <img src={saved.data} alt={t("ill_current")} className="h-full w-full object-contain" />
              : <CharityChest title={t("ill_default")} className="h-24 w-24" />}
          </div>
          <figcaption className={hint}>{t("ill_current")}: {t(settings.hasIllustration ? "ill_custom" : "ill_default")}</figcaption>
        </figure>
        {preview && (
          <figure className="space-y-1">
            <div className={frame}><img src={preview} alt={t("ill_preview")} className="h-full w-full object-contain" /></div>
            <figcaption className={hint}>{t("ill_preview")}</figcaption>
          </figure>
        )}
      </div>
      <input type="file" accept="image/png,image/jpeg,image/webp" className="block text-xs text-muted-foreground" aria-label={t("ill_choose")} disabled={busy}
        onChange={(e) => {
          const chosen = e.target.files?.[0] ?? null;
          e.target.value = "";
          if (chosen && chosen.size > ILLUSTRATION_MAX_BYTES) { setFile(null); setStatus({ kind: "error", code: "too_large" }); return; }
          setStatus(IDLE);
          setFile(chosen);
        }} />
      <p className={hint}>{t("ill_formats")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy || !file}
          onClick={() => { if (file) void run(async () => replace({ data: { dataBase64: await fileToBase64(file), expectedVersion: settings.version } })); }}>
          {t("ill_save")}
        </button>
        {file && <button type="button" className={plainButton} disabled={busy} onClick={() => setFile(null)}>{t("cancel")}</button>}
        <button type="button" className={plainButton} disabled={busy || !settings.hasIllustration}
          onClick={() => void run(() => restore({ data: { expectedVersion: settings.version } }))}>
          {t("ill_restore")}
        </button>
      </div>
      <StatusLine status={status} t={t} />
    </section>
  );
}

function Texts({ settings, save, t, lang }: { settings: CharityAdminSettings; save: SaveFn; t: Tr; lang: Lang }) {
  const site = useI18n();
  const [tab, setTab] = useState<Lang>(lang);
  const [titles, setTitles] = useState<CharityTexts>(settings.titles);
  const [descriptions, setDescriptions] = useState<CharityTexts>(settings.descriptions);
  const [infos, setInfos] = useState<CharityTexts>(settings.infos);
  const [status, setStatus] = useState<Status>(IDLE);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setTitles(settings.titles); setDescriptions(settings.descriptions); setInfos(settings.infos); }, [settings.titles, settings.descriptions, settings.infos]);
  async function submit() {
    setBusy(true);
    const code = await save({ titles, descriptions, infos });
    setBusy(false);
    setStatus(code ? { kind: "error", code } : { kind: "saved" });
  }
  // The standard wording of the language being read is shown as an example of what an empty field falls back to.
  const standard = tab === site.lang;
  return (
    <section className={`${card} space-y-3`} aria-label={t("texts_title")}>
      <h2 className={heading}>{t("texts_title")}</h2>
      <p className={hint}>{t("texts_text")}</p>
      <LangTabs value={tab} onChange={setTab} filled={(code) => Boolean(titles[code] || descriptions[code] || infos[code])} t={t} />
      <LangText t={t} label={t("text_title")} lang={tab} value={titles} onChange={setTitles} max={120} {...(standard ? { placeholder: site.t("charity_title") } : {})} />
      <LangText t={t} label={t("text_description")} lang={tab} value={descriptions} onChange={setDescriptions} max={400} rows={3} {...(standard ? { placeholder: site.t("charity_desc") } : {})} />
      <LangText t={t} label={t("text_info")} note={t("text_info_note")} lang={tab} value={infos} onChange={setInfos} max={1500} rows={5} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy} onClick={() => void submit()}>{t("save")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </section>
  );
}

function Switch({ settings, save, t }: { settings: CharityAdminSettings; save: SaveFn; t: Tr }) {
  const [status, setStatus] = useState<Status>(IDLE);
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    const code = await save({ enabled: !settings.enabled });
    setBusy(false);
    setStatus(code ? { kind: "error", code } : { kind: "saved" });
  }
  return (
    <section className={`${card} space-y-2`} aria-label={t("switch_title")}>
      <h2 className={heading}>{t("switch_title")}</h2>
      <p className={hint}>{t("switch_text")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-foreground">{t(settings.enabled ? "switch_on" : "switch_off")}</span>
        <button type="button" className={settings.enabled ? plainButton : primaryButton} disabled={busy} onClick={() => void toggle()}>
          {t(settings.enabled ? "switch_disable" : "switch_enable")}
        </button>
      </div>
      <StatusLine status={status} t={t} />
    </section>
  );
}

export function CharitySettingsPage() {
  const { t, lang } = useCh();
  const q = useCharityOverview();
  const saveFn = useServerFn(saveCharitySettingsFn);
  const refresh = useRefreshCharity();
  const version = q.data?.ok ? q.data.data.settings.version : 0;
  /** Saves only the named settings and reloads the stored state; returns the reason when nothing was saved. */
  const save: SaveFn = async (patch) => {
    let code: string | null = null;
    try {
      const result = await saveFn({ data: { expectedVersion: version, ...patch } });
      if (!result.ok) code = result.code;
    } catch { code = "failed"; }
    await refresh();
    return code;
  };
  return (
    <Shell t={t} title={t("nav_settings")} intro={t("settings_intro")}>
      <Loaded q={q} t={t}>
        {(data) => (
          <>
            <Availability settings={data.settings} t={t} />
            <Switch settings={data.settings} save={save} t={t} />
            <Rate settings={data.settings} save={save} t={t} />
            <Target settings={data.settings} current={data.current} save={save} t={t} lang={lang} />
            <Illustration settings={data.settings} t={t} />
            <UnusedFiles t={t} lang={lang} />
            <Texts settings={data.settings} save={save} t={t} lang={lang} />
          </>
        )}
      </Loaded>
    </Shell>
  );
}
