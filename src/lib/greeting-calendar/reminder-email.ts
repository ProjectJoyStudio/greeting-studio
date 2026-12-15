// The reminder email in the six site languages. Pure: no secrets, no I/O.
// The customer's own words (recipient name, occasion) are inserted as written, never translated.
export type ReminderLang = "en" | "ru" | "uk" | "pl" | "de" | "fr";

export type ReminderEmailInput = {
  language: string;
  recipientName: string;
  occasion: string;
  occurrenceDate: string; // YYYY-MM-DD, the customer's calendar day
  scheduledFor: string; // ISO moment of this reminder
  timezone: string;
  calendarUrl: string;
  acknowledgeUrl: string;
};

type Copy = {
  subject: string; title: string; intro: string; recipient: string; occasion: string; date: string; time: string;
  manual: string; repeat: string; ack: string; ackNote: string; open: string; footer: string;
};

const COPY: Record<ReminderLang, Copy> = {
  en: {
    subject: "Reminder: {occasion} — {name}", title: "Greeting Calendar reminder",
    intro: "This is a reminder from your Project Joy Greeting Calendar.",
    recipient: "Recipient", occasion: "Occasion", date: "Date", time: "This reminder",
    manual: "Greetings are never sent automatically. Please send your greeting yourself.",
    repeat: "This reminder repeats every hour until you acknowledge it or until the end of this day in your calendar timezone.",
    ack: "Acknowledged — stop reminders",
    ackNote: "Acknowledging only confirms that you saw the reminder. It does not mean a greeting was sent. You will be asked to confirm on the page that opens.",
    open: "Open my Greeting Calendar", footer: "You receive this email because you added this event to your Greeting Calendar at Project Joy.",
  },
  ru: {
    subject: "Напоминание: {occasion} — {name}", title: "Напоминание из Календаря поздравлений",
    intro: "Это напоминание из вашего Календаря поздравлений Project Joy.",
    recipient: "Получатель", occasion: "Повод", date: "Дата", time: "Это напоминание",
    manual: "Поздравления никогда не отправляются автоматически. Пожалуйста, отправьте поздравление сами.",
    repeat: "Напоминание повторяется каждый час, пока вы его не подтвердите, или до конца этого дня в часовом поясе вашего календаря.",
    ack: "Подтверждаю — остановить напоминания",
    ackNote: "Подтверждение означает только то, что вы увидели напоминание. Оно не означает, что поздравление отправлено. На открывшейся странице нужно будет нажать кнопку подтверждения.",
    open: "Открыть мой Календарь поздравлений", footer: "Вы получили это письмо, потому что добавили это событие в Календарь поздравлений Project Joy.",
  },
  uk: {
    subject: "Нагадування: {occasion} — {name}", title: "Нагадування з Календаря привітань",
    intro: "Це нагадування з вашого Календаря привітань Project Joy.",
    recipient: "Отримувач", occasion: "Привід", date: "Дата", time: "Це нагадування",
    manual: "Привітання ніколи не надсилаються автоматично. Будь ласка, надішліть привітання самостійно.",
    repeat: "Нагадування повторюється щогодини, доки ви його не підтвердите, або до кінця цього дня в часовому поясі вашого календаря.",
    ack: "Підтверджую — зупинити нагадування",
    ackNote: "Підтвердження означає лише те, що ви побачили нагадування. Воно не означає, що привітання надіслано. На сторінці, що відкриється, потрібно буде натиснути кнопку підтвердження.",
    open: "Відкрити мій Календар привітань", footer: "Ви отримали цей лист, бо додали цю подію до Календаря привітань Project Joy.",
  },
  pl: {
    subject: "Przypomnienie: {occasion} — {name}", title: "Przypomnienie z Kalendarza życzeń",
    intro: "To przypomnienie z Twojego Kalendarza życzeń Project Joy.",
    recipient: "Odbiorca", occasion: "Okazja", date: "Data", time: "To przypomnienie",
    manual: "Życzenia nigdy nie są wysyłane automatycznie. Wyślij życzenia samodzielnie.",
    repeat: "Przypomnienie powtarza się co godzinę, dopóki go nie potwierdzisz, albo do końca tego dnia w strefie czasowej Twojego kalendarza.",
    ack: "Potwierdzam — zatrzymaj przypomnienia",
    ackNote: "Potwierdzenie oznacza tylko, że widzisz przypomnienie. Nie oznacza, że życzenia zostały wysłane. Na otwartej stronie trzeba będzie kliknąć przycisk potwierdzenia.",
    open: "Otwórz mój Kalendarz życzeń", footer: "Otrzymujesz tę wiadomość, ponieważ to wydarzenie zostało dodane do Twojego Kalendarza życzeń w Project Joy.",
  },
  de: {
    subject: "Erinnerung: {occasion} — {name}", title: "Erinnerung aus dem Grußkalender",
    intro: "Dies ist eine Erinnerung aus Ihrem Project Joy Grußkalender.",
    recipient: "Empfänger", occasion: "Anlass", date: "Datum", time: "Diese Erinnerung",
    manual: "Grüße werden nie automatisch versendet. Bitte senden Sie Ihren Gruß selbst.",
    repeat: "Diese Erinnerung wiederholt sich stündlich, bis Sie sie bestätigen oder bis zum Ende dieses Tages in der Zeitzone Ihres Kalenders.",
    ack: "Bestätigt — Erinnerungen stoppen",
    ackNote: "Die Bestätigung bedeutet nur, dass Sie die Erinnerung gesehen haben. Sie bedeutet nicht, dass ein Gruß gesendet wurde. Auf der geöffneten Seite bestätigen Sie mit einem Klick.",
    open: "Meinen Grußkalender öffnen", footer: "Sie erhalten diese E-Mail, weil Sie dieses Ereignis in Ihren Grußkalender bei Project Joy eingetragen haben.",
  },
  fr: {
    subject: "Rappel : {occasion} — {name}", title: "Rappel du Calendrier des vœux",
    intro: "Ceci est un rappel de votre Calendrier des vœux Project Joy.",
    recipient: "Destinataire", occasion: "Occasion", date: "Date", time: "Ce rappel",
    manual: "Les vœux ne sont jamais envoyés automatiquement. Veuillez envoyer vos vœux vous-même.",
    repeat: "Ce rappel se répète toutes les heures jusqu'à ce que vous le confirmiez ou jusqu'à la fin de cette journée dans le fuseau horaire de votre calendrier.",
    ack: "Confirmé — arrêter les rappels",
    ackNote: "La confirmation signifie seulement que vous avez vu le rappel. Elle ne signifie pas qu'un vœu a été envoyé. Vous devrez confirmer sur la page qui s'ouvre.",
    open: "Ouvrir mon Calendrier des vœux", footer: "Vous recevez cet e-mail parce que vous avez ajouté cet événement à votre Calendrier des vœux sur Project Joy.",
  },
};

const isLang = (value: string): value is ReminderLang => Object.hasOwn(COPY, value);
const esc = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const oneLine = (text: string) => text.replace(/[\r\n]+/g, " ").trim();

function dateLabel(lang: string, date: string): string {
  try {
    return new Intl.DateTimeFormat(lang, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
  } catch {
    return date;
  }
}

function timeLabel(lang: string, iso: string, timezone: string): string {
  try {
    const time = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: timezone }).format(new Date(iso));
    return `${time} (${timezone})`;
  } catch {
    return iso;
  }
}

export function buildReminderEmail(input: ReminderEmailInput): { subject: string; html: string; text: string; language: ReminderLang } {
  const language: ReminderLang = isLang(input.language) ? input.language : "en";
  const c = COPY[language];
  const name = oneLine(input.recipientName);
  const occasion = oneLine(input.occasion);
  const date = dateLabel(language, input.occurrenceDate);
  const time = timeLabel(language, input.scheduledFor, input.timezone);
  const subject = `Project Joy — ${c.subject.replace("{occasion}", occasion).replace("{name}", name)}`.slice(0, 200);

  const text = [
    `Project Joy — ${c.title}`, "", c.intro, "",
    `${c.recipient}: ${name}`, `${c.occasion}: ${occasion}`, `${c.date}: ${date}`, `${c.time}: ${time}`, "",
    c.manual, c.repeat, "",
    `${c.ack}: ${input.acknowledgeUrl}`, c.ackNote, "",
    `${c.open}: ${input.calendarUrl}`, "", c.footer,
  ].join("\n");

  const row = (label: string, value: string) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#6b7280;font-size:14px;vertical-align:top">${esc(label)}</td><td style="padding:4px 0;color:#111827;font-size:14px;font-weight:600">${esc(value)}</td></tr>`;
  const html = `<!doctype html><html lang="${language}"><body style="margin:0;background:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#111827">
<div style="max-width:560px;margin:0 auto;padding:24px">
<p style="margin:0 0 4px;font-size:18px;font-weight:700;color:#b45309">Project Joy</p>
<h1 style="margin:0 0 16px;font-size:20px">${esc(c.title)}</h1>
<p style="margin:0 0 16px;font-size:14px">${esc(c.intro)}</p>
<table role="presentation" style="border-collapse:collapse;margin:0 0 16px">${row(c.recipient, name)}${row(c.occasion, occasion)}${row(c.date, date)}${row(c.time, time)}</table>
<p style="margin:0 0 8px;font-size:14px">${esc(c.manual)}</p>
<p style="margin:0 0 20px;font-size:14px">${esc(c.repeat)}</p>
<p style="margin:0 0 12px"><a href="${esc(input.acknowledgeUrl)}" style="display:inline-block;background:#b45309;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:12px 20px;border-radius:8px">${esc(c.ack)}</a></p>
<p style="margin:0 0 20px;font-size:12px;color:#6b7280">${esc(c.ackNote)}</p>
<p style="margin:0 0 24px;font-size:14px"><a href="${esc(input.calendarUrl)}" style="color:#b45309">${esc(c.open)}</a></p>
<p style="margin:0;font-size:12px;color:#6b7280">${esc(c.footer)}</p>
</div></body></html>`;
  return { subject, html, text, language };
}
