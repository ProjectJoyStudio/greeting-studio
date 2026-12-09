import type { Dict, Lang } from "../types";

/** Strings for a generation request that waits for a free generator. */
export const GENERATION_QUEUE_I18N: Record<Lang, Dict> = {
  en: {
    gq_waiting: "All generators are busy right now. Your request is saved and waiting for a free one — you can leave this page, nothing will be charged twice.",
    gq_text_restored: "Your greeting text is ready and has been placed in the editor.",
    gq_text_ready: "Your generated greeting text is ready. Your current text was kept.",
    gq_text_use: "Use generated text",
    gq_status_waiting: "Waiting for a free generator…",
  },
  ru: {
    gq_waiting: "Все генераторы сейчас заняты. Ваш запрос сохранён и ждёт свободного — страницу можно закрыть, повторного списания не будет.",
    gq_text_restored: "Текст поздравления готов и вставлен в редактор.",
    gq_text_ready: "Сгенерированный текст поздравления готов. Ваш текущий текст сохранён.",
    gq_text_use: "Вставить готовый текст",
    gq_status_waiting: "Ждём свободный генератор…",
  },
  de: {
    gq_waiting: "Alle Generatoren sind gerade belegt. Ihre Anfrage ist gespeichert und wartet auf einen freien – Sie können die Seite verlassen, es wird nichts doppelt berechnet.",
    gq_text_restored: "Ihr Grußtext ist fertig und wurde in den Editor eingefügt.",
    gq_text_ready: "Ihr generierter Grußtext ist fertig. Ihr aktueller Text wurde beibehalten.",
    gq_text_use: "Generierten Text verwenden",
    gq_status_waiting: "Warten auf einen freien Generator…",
  },
  uk: {
    gq_waiting: "Усі генератори зараз зайняті. Ваш запит збережено, він чекає на вільний — сторінку можна закрити, повторного списання не буде.",
    gq_text_restored: "Текст привітання готовий і вставлений у редактор.",
    gq_text_ready: "Згенерований текст привітання готовий. Ваш поточний текст збережено.",
    gq_text_use: "Вставити готовий текст",
    gq_status_waiting: "Чекаємо на вільний генератор…",
  },
  fr: {
    gq_waiting: "Tous les générateurs sont occupés. Votre demande est enregistrée et attend qu’un générateur se libère — vous pouvez quitter la page, rien ne sera facturé deux fois.",
    gq_text_restored: "Votre texte de vœux est prêt et a été placé dans l’éditeur.",
    gq_text_ready: "Votre texte de vœux généré est prêt. Votre texte actuel a été conservé.",
    gq_text_use: "Utiliser le texte généré",
    gq_status_waiting: "En attente d’un générateur libre…",
  },
  pl: {
    gq_waiting: "Wszystkie generatory są teraz zajęte. Twoje zamówienie jest zapisane i czeka na wolny — możesz opuścić stronę, nic nie zostanie naliczone dwa razy.",
    gq_text_restored: "Tekst życzeń jest gotowy i został wstawiony do edytora.",
    gq_text_ready: "Wygenerowany tekst życzeń jest gotowy. Twój obecny tekst został zachowany.",
    gq_text_use: "Użyj wygenerowanego tekstu",
    gq_status_waiting: "Czekamy na wolny generator…",
  },
};
