import type { Lang } from "@/lib/i18n/types";

type Row = Record<Lang, string>;
const L = (en: string, ru: string, de: string, uk: string, fr: string, pl: string): Row => ({ en, ru, de, uk, fr, pl });

const D = {
  tab: L("Editor access", "Доступ редакторов", "Redakteurszugriff", "Доступ редакторів", "Accès des rédacteurs", "Dostęp redaktorów"),
  title: L("Sections each Editor may open", "Разделы, доступные каждому редактору", "Bereiche, die jeder Redakteur öffnen darf", "Розділи, доступні кожному редактору", "Sections que chaque rédacteur peut ouvrir", "Sekcje dostępne dla każdego redaktora"),
  hint: L(
    "An Editor sees and uses only the sections ticked here. Each change is saved at once, recorded in the action history and applies to the Editor's next request. Prices, customers, credits, finance and platform settings are never available to Editors.",
    "Редактор видит и использует только отмеченные здесь разделы. Каждое изменение сохраняется сразу, записывается в историю действий и действует со следующего запроса редактора. Цены, клиенты, кредиты, финансы и настройки платформы редакторам недоступны.",
    "Ein Redakteur sieht und nutzt nur die hier markierten Bereiche. Jede Änderung wird sofort gespeichert, im Aktionsverlauf festgehalten und gilt ab der nächsten Anfrage des Redakteurs. Preise, Kunden, Credits, Finanzen und Plattformeinstellungen stehen Redakteuren nie zur Verfügung.",
    "Редактор бачить і використовує лише позначені тут розділи. Кожна зміна зберігається одразу, записується в історію дій і діє з наступного запиту редактора. Ціни, клієнти, кредити, фінанси та налаштування платформи редакторам недоступні.",
    "Un rédacteur ne voit et n'utilise que les sections cochées ici. Chaque modification est enregistrée immédiatement, consignée dans l'historique des actions et s'applique à la prochaine requête du rédacteur. Les prix, les clients, les crédits, les finances et les paramètres de la plateforme ne sont jamais accessibles aux rédacteurs.",
    "Redaktor widzi i używa tylko zaznaczonych tutaj sekcji. Każda zmiana jest zapisywana od razu, odnotowywana w historii działań i obowiązuje od następnego żądania redaktora. Ceny, klienci, kredyty, finanse i ustawienia platformy nigdy nie są dostępne dla redaktorów.",
  ),
  none: L("There are no Editors yet.", "Редакторов пока нет.", "Es gibt noch keine Redakteure.", "Редакторів поки немає.", "Il n'y a pas encore de rédacteurs.", "Nie ma jeszcze redaktorów."),
  unavailable: L("The list could not be loaded or the change was not saved.", "Список не удалось загрузить или изменение не сохранено.", "Die Liste konnte nicht geladen oder die Änderung nicht gespeichert werden.", "Список не вдалося завантажити або зміну не збережено.", "La liste n'a pas pu être chargée ou la modification n'a pas été enregistrée.", "Nie udało się wczytać listy lub zapisać zmiany."),
  loading: L("Loading…", "Загрузка…", "Wird geladen…", "Завантаження…", "Chargement…", "Wczytywanie…"),
  denied_title: L("Access denied", "Доступ запрещён", "Zugriff verweigert", "Доступ заборонено", "Accès refusé", "Odmowa dostępu"),
  denied_body: L(
    "Your account has no permission for this section. Only the Super Admin can grant it.",
    "У вашего аккаунта нет разрешения на этот раздел. Выдать его может только суперадминистратор.",
    "Ihr Konto hat keine Berechtigung für diesen Bereich. Nur der Super-Admin kann sie erteilen.",
    "Ваш акаунт не має дозволу на цей розділ. Надати його може лише суперадміністратор.",
    "Votre compte n'a pas l'autorisation d'accéder à cette section. Seul le super administrateur peut l'accorder.",
    "Twoje konto nie ma uprawnień do tej sekcji. Może je nadać tylko superadministrator.",
  ),
  denied_none: L(
    "No section has been granted to your account yet.",
    "Вашему аккаунту пока не выдан ни один раздел.",
    "Ihrem Konto wurde noch kein Bereich freigegeben.",
    "Вашому акаунту ще не надано жодного розділу.",
    "Aucune section n'a encore été accordée à votre compte.",
    "Twojemu kontu nie przyznano jeszcze żadnej sekcji.",
  ),
} as const;

export type StaffAccessKey = keyof typeof D;
export const sa = (lang: Lang | string, key: StaffAccessKey): string => (D[key] as Row)[lang as Lang] ?? D[key].en;
