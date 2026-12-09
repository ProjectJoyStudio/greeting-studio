import type { Dict, Lang } from "../types";

/** Strings for a generation request that waits for a free generator. */
export const GENERATION_QUEUE_I18N: Record<Lang, Dict> = {
  en: {
    gq_waiting: "All generators are busy right now. Your request is saved and waiting for a free one — you can leave this page, nothing will be charged twice.",
  },
  ru: {
    gq_waiting: "Все генераторы сейчас заняты. Ваш запрос сохранён и ждёт свободного — страницу можно закрыть, повторного списания не будет.",
  },
  de: {
    gq_waiting: "Alle Generatoren sind gerade belegt. Ihre Anfrage ist gespeichert und wartet auf einen freien – Sie können die Seite verlassen, es wird nichts doppelt berechnet.",
  },
  uk: {
    gq_waiting: "Усі генератори зараз зайняті. Ваш запит збережено, він чекає на вільний — сторінку можна закрити, повторного списання не буде.",
  },
  fr: {
    gq_waiting: "Tous les générateurs sont occupés. Votre demande est enregistrée et attend qu’un générateur se libère — vous pouvez quitter la page, rien ne sera facturé deux fois.",
  },
  pl: {
    gq_waiting: "Wszystkie generatory są teraz zajęte. Twoje zamówienie jest zapisane i czeka na wolny — możesz opuścić stronę, nic nie zostanie naliczone dwa razy.",
  },
};
