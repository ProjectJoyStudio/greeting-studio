// Voice-to-text for Create Card and Live Cards text fields. Uses only the browser's built-in
// Web Speech API (no audio is recorded, stored or uploaded by Project Joy).
// Interim results are only previewed; only final results are appended, once.

import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";

const LOCALE: Record<Lang, string> = {
  ru: "ru-RU", uk: "uk-UA", de: "de-DE", en: "en-US", pl: "pl-PL", fr: "fr-FR",
};

const COPY: Record<Lang, Record<string, string>> = {
  ru: { nospeech: "Речь не распознана. Попробуйте ещё раз или продолжайте печатать.", limit: "Достигнут предел длины текста — часть продиктованного не добавлена.", stopped: "Запись остановлена — распознанный текст сохранён в поле.", start: "Голосовой ввод", stop: "Остановить", listening: "Слушаю… говорите", unsupported: "Голосовой ввод в этом браузере недоступен. Можно продиктовать текст через микрофон на клавиатуре устройства.", denied: "Доступ к микрофону запрещён. Разрешите его в настройках браузера или используйте микрофон клавиатуры.", nomic: "Микрофон не найден.", error: "Не удалось распознать речь. Попробуйте ещё раз — введённый текст сохранён.", network: "Распознавание недоступно (нет связи со службой браузера).", privacy: "Речь распознаёт ваш браузер; некоторые браузеры обрабатывают её на своих серверах. Project Joy не записывает и не хранит звук." },
  uk: { nospeech: "Мовлення не розпізнано. Спробуйте ще раз або продовжуйте друкувати.", limit: "Досягнуто межі довжини тексту — частину продиктованого не додано.", stopped: "Запис зупинено — розпізнаний текст збережено в полі.", start: "Голосове введення", stop: "Зупинити", listening: "Слухаю… говоріть", unsupported: "Голосове введення в цьому браузері недоступне. Можна продиктувати текст через мікрофон на клавіатурі пристрою.", denied: "Доступ до мікрофона заборонено. Дозвольте його в налаштуваннях браузера або скористайтеся мікрофоном клавіатури.", nomic: "Мікрофон не знайдено.", error: "Не вдалося розпізнати мовлення. Спробуйте ще раз — введений текст збережено.", network: "Розпізнавання недоступне (немає зв'язку зі службою браузера).", privacy: "Мовлення розпізнає ваш браузер; деякі браузери обробляють його на своїх серверах. Project Joy не записує й не зберігає звук." },
  de: { nospeech: "Keine Sprache erkannt. Versuchen Sie es erneut oder tippen Sie weiter.", limit: "Die maximale Textlänge ist erreicht – ein Teil des Diktats wurde nicht hinzugefügt.", stopped: "Aufnahme gestoppt – der erkannte Text bleibt im Feld.", start: "Spracheingabe", stop: "Stoppen", listening: "Ich höre zu… sprechen Sie", unsupported: "Spracheingabe ist in diesem Browser nicht verfügbar. Sie können über das Mikrofon der Gerätetastatur diktieren.", denied: "Mikrofonzugriff verweigert. Erlauben Sie ihn in den Browsereinstellungen oder nutzen Sie das Tastaturmikrofon.", nomic: "Kein Mikrofon gefunden.", error: "Sprache konnte nicht erkannt werden. Bitte erneut versuchen – Ihr Text bleibt erhalten.", network: "Erkennung nicht verfügbar (keine Verbindung zum Browserdienst).", privacy: "Die Erkennung erfolgt durch Ihren Browser; manche Browser verarbeiten Sprache auf eigenen Servern. Project Joy nimmt keinen Ton auf und speichert ihn nicht." },
  en: { nospeech: "No speech detected. Try again or continue typing.", limit: "The text length limit is reached — part of the dictation was not added.", stopped: "Recording stopped — recognized text stays in the field.", start: "Voice input", stop: "Stop", listening: "Listening… speak now", unsupported: "Voice input isn't available in this browser. You can dictate with your device keyboard's microphone.", denied: "Microphone access was denied. Allow it in your browser settings or use the keyboard microphone.", nomic: "No microphone found.", error: "Speech couldn't be recognized. Please try again — your text is kept.", network: "Recognition unavailable (no connection to the browser's service).", privacy: "Speech is recognized by your browser; some browsers process it on their own servers. Project Joy doesn't record or store audio." },
  pl: { nospeech: "Nie wykryto mowy. Spróbuj ponownie lub pisz dalej.", limit: "Osiągnięto limit długości tekstu — część dyktowanego tekstu nie została dodana.", stopped: "Nagrywanie zatrzymane — rozpoznany tekst pozostaje w polu.", start: "Wprowadzanie głosowe", stop: "Zatrzymaj", listening: "Słucham… mów", unsupported: "Wprowadzanie głosowe nie jest dostępne w tej przeglądarce. Możesz dyktować mikrofonem klawiatury urządzenia.", denied: "Odmówiono dostępu do mikrofonu. Zezwól w ustawieniach przeglądarki lub użyj mikrofonu klawiatury.", nomic: "Nie znaleziono mikrofonu.", error: "Nie udało się rozpoznać mowy. Spróbuj ponownie — wpisany tekst został zachowany.", network: "Rozpoznawanie niedostępne (brak połączenia z usługą przeglądarki).", privacy: "Mowę rozpoznaje przeglądarka; niektóre przetwarzają ją na swoich serwerach. Project Joy nie nagrywa ani nie przechowuje dźwięku." },
  fr: { nospeech: "Aucune parole détectée. Réessayez ou continuez à taper.", limit: "La longueur maximale du texte est atteinte — une partie de la dictée n'a pas été ajoutée.", stopped: "Enregistrement arrêté — le texte reconnu reste dans le champ.", start: "Saisie vocale", stop: "Arrêter", listening: "À l'écoute… parlez", unsupported: "La saisie vocale n'est pas disponible dans ce navigateur. Vous pouvez dicter avec le micro du clavier de l'appareil.", denied: "Accès au micro refusé. Autorisez-le dans les réglages du navigateur ou utilisez le micro du clavier.", nomic: "Aucun micro trouvé.", error: "La parole n'a pas pu être reconnue. Réessayez — votre texte est conservé.", network: "Reconnaissance indisponible (pas de connexion au service du navigateur).", privacy: "La reconnaissance est faite par votre navigateur ; certains la traitent sur leurs serveurs. Project Joy n'enregistre ni ne conserve l'audio." },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Recognition = any;

function getCtor(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const w = window as any;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

// Only one field may dictate at a time: starting a new session stops the other.
let activeSession: { owner: object; stop: () => void; finish: () => void } | null = null;

/**
 * Ends the dictation that is running right now and puts the phrase shown under
 * the field into the field first. Called by buttons that use the field's text,
 * so the last spoken words are never lost.
 */
export function finishActiveDictation() {
  activeSession?.finish();
}

export function VoiceInputButton({
  value,
  onChange,
  separator = " ",
  maxLength,
  disabled = false,
}: {
  value: string;
  onChange: (next: string) => void;
  /** Joins recognized text to existing text (", " for keyword lists). */
  separator?: string;
  /** The field's own length limit; dictated text never exceeds it. */
  maxLength?: number;
  disabled?: boolean;
}) {
  const { lang } = useI18n();
  const c = COPY[lang] ?? COPY.en;
  const [supported, setSupported] = useState<boolean | null>(null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const recRef = useRef<Recognition>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const maxRef = useRef(maxLength);
  maxRef.current = maxLength;
  const copyRef = useRef(c);
  copyRef.current = c;
  const owner = useRef({}).current;
  // What is shown under the field while speaking and is not yet in the field.
  const interimRef = useRef("");

  useEffect(() => { setSupported(getCtor() !== null); }, []);

  const stop = () => {
    const r = recRef.current;
    recRef.current = null;
    if (activeSession?.owner === owner) activeSession = null;
    if (r) { r.onresult = r.onerror = r.onend = null; try { r.abort(); } catch { /* ignore */ } }
    interimRef.current = "";
    setListening(false);
    setInterim("");
  };

  // Stop when the field/mode/page goes away or the tab is hidden.
  useEffect(() => {
    const onHide = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", onHide);
    return () => { document.removeEventListener("visibilitychange", onHide); stop(); };
  }, []);

  const append = (text: string) => {
    const t = text.trim();
    if (!t) return;
    const cur = valueRef.current;
    let joined = cur.trim() ? `${cur.replace(/[\s,]+$/, "")}${separator}${t}` : t;
    const max = maxRef.current;
    if (max !== undefined && joined.length > max) {
      setMessage(copyRef.current["limit"] ?? null);
      // Never shorten what the customer already has; drop only the overflow.
      if (cur.length >= max) return;
      joined = joined.slice(0, max);
    }
    valueRef.current = joined;
    onChangeRef.current(joined);
  };

  const finish = () => {
    const pending = interimRef.current;
    stop();
    if (pending.trim()) append(pending);
  };

  const start = () => {
    const Ctor = getCtor();
    if (!Ctor) { setSupported(false); return; }
    activeSession?.stop();
    stop();
    setMessage(null);
    let rec: Recognition;
    try { rec = new Ctor(); } catch { setSupported(false); return; }
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    rec.lang = LOCALE[lang] ?? "en-US";
    rec.interimResults = true;
    // Mobile engines repeat results in continuous mode; one phrase per tap there.
    rec.continuous = !mobile;
    rec.maxAlternatives = 1;
    const done = new Set<number>();
    rec.onresult = (e: Recognition) => {
      let live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) {
          if (!done.has(i)) { done.add(i); append(res[0]?.transcript ?? ""); }
        } else {
          live += res[0]?.transcript ?? "";
        }
      }
      interimRef.current = live;
      setInterim(live);
    };
    rec.onerror = (e: Recognition) => {
      const code = e?.error;
      if (code === "aborted") return;
      if (code === "no-speech") { setMessage(c.nospeech ?? null); return; }
      setMessage(code === "not-allowed" || code === "service-not-allowed" ? c.denied
        : code === "audio-capture" ? c.nomic
        : code === "network" ? c.network : c.error);
    };
    rec.onend = () => {
      if (recRef.current !== rec) return;
      recRef.current = null;
      if (activeSession?.owner === owner) activeSession = null;
      // The engine ended without finalizing the last phrase: keep what was shown.
      const pending = interimRef.current;
      interimRef.current = "";
      if (pending.trim()) append(pending);
      setListening(false);
      setInterim("");
    };
    recRef.current = rec;
    try { rec.start(); setListening(true); activeSession = { owner, stop, finish }; } catch { recRef.current = null; setMessage(c.error); }
  };

  if (supported === null) return null;
  if (!supported) {
    return <p className="mt-1 text-xs text-muted-foreground">🎙 {c.unsupported}</p>;
  }

  return (
    <div className="mt-1.5 space-y-1">
      <button
        type="button"
        onClick={listening ? () => { finish(); setMessage(c.stopped ?? null); } : start}
        aria-pressed={listening}
        disabled={disabled && !listening}
        aria-label={listening ? c.stop : c.start}
        className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition ${
          listening
            ? "animate-pulse border-destructive/50 bg-destructive/10 text-destructive"
            : "border-border/60 bg-background text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
        }`}
      >
        {listening ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        {listening ? `${c.stop} · ${c.listening}` : c.start}
      </button>
      {listening && interim && <p className="text-xs italic text-muted-foreground">{interim}</p>}
      {message && <p role="alert" className="text-xs text-destructive">{message}</p>}
      {listening && <p className="text-[11px] text-muted-foreground">{c.privacy}</p>}
    </div>
  );
}
