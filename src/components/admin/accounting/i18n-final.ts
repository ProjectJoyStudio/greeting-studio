// Texts of Order 35.7 (statement requirement, payment deadlines, provider balance check), six languages:
// en, ru, de, uk, fr, pl. Spread last, so the two notes of Financial Control that changed take these words.
import { L, type Texts } from "@/components/admin/provider-finance/i18n-base";

export const FINAL_TEXTS: Texts = {
  // ---- Payment deadlines ----
  exp_due: L("Payment deadline", "Срок оплаты", "Zahlungsfrist", "Термін оплати", "Échéance de paiement", "Termin płatności"),
  exp_due_optional: L("Payment deadline (optional)", "Срок оплаты (необязательно)", "Zahlungsfrist (optional)", "Термін оплати (необов'язково)", "Échéance de paiement (facultatif)", "Termin płatności (opcjonalnie)"),
  exp_due_note: L(
    "Leave it empty when no deadline is agreed. Nothing is called overdue without a recorded deadline.",
    "Оставьте пустым, если срок не оговорён. Без записанного срока ничто не считается просроченным.",
    "Leer lassen, wenn keine Frist vereinbart ist. Ohne erfasste Frist gilt nichts als überfällig.",
    "Залиште порожнім, якщо термін не узгоджено. Без записаного терміну ніщо не вважається простроченим.",
    "Laissez vide si aucune échéance n'est convenue. Sans échéance enregistrée, rien n'est dit en retard.",
    "Zostaw puste, jeśli termin nie jest ustalony. Bez zapisanego terminu nic nie jest uznawane za zaległe."),
  exp_due_open: L("Set payment deadline", "Указать срок оплаты", "Zahlungsfrist setzen", "Вказати термін оплати", "Définir l'échéance", "Ustaw termin płatności"),
  exp_due_change: L("Change payment deadline", "Изменить срок оплаты", "Zahlungsfrist ändern", "Змінити термін оплати", "Modifier l'échéance", "Zmień termin płatności"),
  exp_due_reason: L("Reason for the change", "Причина изменения", "Grund der Änderung", "Причина зміни", "Motif de la modification", "Powód zmiany"),
  exp_due_remove_note: L(
    "An empty date removes the deadline. The earlier deadline stays in the history; the record itself is not changed.",
    "Пустая дата удаляет срок. Прежний срок остаётся в истории; сама запись не изменяется.",
    "Ein leeres Datum entfernt die Frist. Die frühere Frist bleibt im Verlauf; der Eintrag selbst wird nicht geändert.",
    "Порожня дата прибирає термін. Попередній термін лишається в історії; сам запис не змінюється.",
    "Une date vide supprime l'échéance. L'ancienne échéance reste dans l'historique ; l'écriture elle-même n'est pas modifiée.",
    "Pusta data usuwa termin. Poprzedni termin pozostaje w historii; sam zapis nie jest zmieniany."),
  exp_due_save: L("Save deadline", "Сохранить срок", "Frist speichern", "Зберегти термін", "Enregistrer l'échéance", "Zapisz termin"),
  exp_overdue: L("Overdue", "Просрочено", "Überfällig", "Прострочено", "En retard", "Zaległe"),
  exp_overdue_since: L("overdue since", "просрочено с", "überfällig seit", "прострочено з", "en retard depuis", "zaległe od"),
  exp_line_overdue: L("of which overdue", "из них просрочено", "davon überfällig", "з них прострочено", "dont en retard", "w tym zaległe"),
  exp_prov_overdue: L("Overdue statements", "Просроченные выписки", "Überfällige Abrechnungen", "Прострочені виписки", "Relevés en retard", "Zaległe wyciągi"),
  err_invalid_due_date: L(
    "The payment deadline is not a valid date.", "Срок оплаты — недопустимая дата.", "Die Zahlungsfrist ist kein gültiges Datum.",
    "Термін оплати — неприпустима дата.", "L'échéance de paiement n'est pas une date valide.", "Termin płatności nie jest prawidłową datą."),
  err_not_in_force: L(
    "This record was corrected or cancelled; open the record in force.", "Эта запись исправлена или отменена; откройте действующую запись.",
    "Dieser Eintrag wurde korrigiert oder storniert; öffnen Sie den gültigen Eintrag.", "Цей запис виправлено або скасовано; відкрийте чинний запис.",
    "Cette écriture a été corrigée ou annulée ; ouvrez l'écriture en vigueur.", "Ten zapis został poprawiony lub anulowany; otwórz zapis obowiązujący."),

  // ---- Statement requirement ----
  exp_req_label: L("Monthly statement", "Ежемесячная выписка", "Monatliche Abrechnung", "Щомісячна виписка", "Relevé mensuel", "Wyciąg miesięczny"),
  exp_req_required: L("Statement required", "Выписка требуется", "Abrechnung erforderlich", "Виписка потрібна", "Relevé requis", "Wyciąg wymagany"),
  exp_req_not_applicable: L("Statement not applicable", "Выписка не применяется", "Abrechnung nicht zutreffend", "Виписка не застосовується", "Relevé sans objet", "Wyciąg nie dotyczy"),
  exp_req_not_configured: L("Not configured", "Не настроено", "Nicht eingerichtet", "Не налаштовано", "Non configuré", "Nie skonfigurowano"),
  exp_req_note: L(
    "Missing statements are reported only for accounts that require one. An account that is not configured is not checked and is named as such. This setting changes no figure.",
    "Об отсутствующих выписках сообщается только по счетам, где выписка требуется. Ненастроенный счёт не проверяется и так и называется. Эта настройка не меняет никаких сумм.",
    "Fehlende Abrechnungen werden nur für Konten gemeldet, die eine erfordern. Ein nicht eingerichtetes Konto wird nicht geprüft und so benannt. Diese Einstellung ändert keine Zahl.",
    "Про відсутні виписки повідомляється лише для рахунків, де виписка потрібна. Неналаштований рахунок не перевіряється і так і називається. Це налаштування не змінює жодних сум.",
    "Les relevés manquants ne sont signalés que pour les comptes qui en exigent un. Un compte non configuré n'est pas vérifié et est désigné comme tel. Ce réglage ne modifie aucun chiffre.",
    "Brakujące wyciągi są zgłaszane tylko dla kont, które ich wymagają. Konto nieskonfigurowane nie jest sprawdzane i tak jest nazywane. To ustawienie nie zmienia żadnej kwoty."),
  ind_statements_unconfigured: L(
    "Provider accounts without a statement requirement set", "Счета провайдеров без настройки требования выписки", "Anbieterkonten ohne festgelegte Abrechnungspflicht",
    "Рахунки провайдерів без налаштування вимоги виписки", "Comptes fournisseurs sans exigence de relevé définie", "Konta dostawców bez ustawionego wymogu wyciągu"),
  ind_overdue: L(
    "Unpaid expenses past their recorded deadline", "Неоплаченные расходы с истёкшим записанным сроком", "Unbezahlte Ausgaben nach erfasster Frist",
    "Неоплачені витрати з простроченим записаним терміном", "Dépenses impayées après leur échéance enregistrée", "Nieopłacone wydatki po zapisanym terminie"),
  ind_provider_unconfirmed: L(
    "Months with figures but no confirmed statement (accounts that require one)", "Месяцы с данными, но без подтверждённой выписки (счета, где она требуется)",
    "Monate mit Zahlen, aber ohne bestätigte Abrechnung (Konten mit Abrechnungspflicht)", "Місяці з даними, але без підтвердженої виписки (рахунки, де вона потрібна)",
    "Mois avec chiffres mais sans relevé confirmé (comptes qui en exigent un)", "Miesiące z danymi, ale bez potwierdzonego wyciągu (konta, które go wymagają)"),
  ind_reconciliations_missing: L(
    "Ended months not reconciled (accounts that require a statement)", "Завершённые месяцы без сверки (счета, где требуется выписка)",
    "Abgelaufene Monate ohne Abstimmung (Konten mit Abrechnungspflicht)", "Завершені місяці без звірки (рахунки, де потрібна виписка)",
    "Mois terminés non rapprochés (comptes qui exigent un relevé)", "Zakończone miesiące bez uzgodnienia (konta wymagające wyciągu)"),

  // ---- Financial Control ----
  fc_w_unpaid_overdue_expenses: L(
    "Overdue expenses: {count}, {amount} {currency} unpaid; the earliest recorded deadline was {since}.",
    "Просроченные расходы: {count}, не оплачено {amount} {currency}; самый ранний записанный срок — {since}.",
    "Überfällige Ausgaben: {count}, offen {amount} {currency}; die früheste erfasste Frist war {since}.",
    "Прострочені витрати: {count}, не сплачено {amount} {currency}; найраніший записаний термін — {since}.",
    "Dépenses en retard : {count}, reste dû {amount} {currency} ; la première échéance enregistrée était le {since}.",
    "Zaległe wydatki: {count}, do zapłaty {amount} {currency}; najwcześniejszy zapisany termin to {since}."),
  fc_w_unpaid_overdue_statement: L(
    "{account}, {month}: {amount} {currency} of the confirmed statement is unpaid; the recorded deadline was {since}.",
    "{account}, {month}: по подтверждённой выписке не оплачено {amount} {currency}; записанный срок — {since}.",
    "{account}, {month}: {amount} {currency} der bestätigten Abrechnung sind unbezahlt; die erfasste Frist war {since}.",
    "{account}, {month}: за підтвердженою випискою не сплачено {amount} {currency}; записаний термін — {since}.",
    "{account}, {month} : {amount} {currency} du relevé confirmé restent impayés ; l'échéance enregistrée était le {since}.",
    "{account}, {month}: {amount} {currency} z potwierdzonego wyciągu pozostaje nieopłacone; zapisany termin to {since}."),
  fc_w_reconciliation_balance: L(
    "{account}, {month}: the recorded balance {confirmed} {currency} differs from the calculated balance {calculated} {currency} by {difference} {currency} ({percent}%).",
    "{account}, {month}: записанный баланс {confirmed} {currency} расходится с расчётным {calculated} {currency} на {difference} {currency} ({percent}%).",
    "{account}, {month}: Der erfasste Saldo {confirmed} {currency} weicht vom berechneten Saldo {calculated} {currency} um {difference} {currency} ({percent} %) ab.",
    "{account}, {month}: записаний баланс {confirmed} {currency} розходиться з розрахунковим {calculated} {currency} на {difference} {currency} ({percent}%).",
    "{account}, {month} : le solde enregistré {confirmed} {currency} diffère du solde calculé {calculated} {currency} de {difference} {currency} ({percent} %).",
    "{account}, {month}: zapisane saldo {confirmed} {currency} różni się od obliczonego {calculated} {currency} o {difference} {currency} ({percent}%)."),
  fc_w_reconciliation_balance_estimated: L(
    "{account}, {month}: estimated difference of {difference} {currency} ({percent}%) between the recorded balance {confirmed} {currency} and the calculated one {calculated} {currency}. Estimates were used, so this is not a confirmed discrepancy.",
    "{account}, {month}: оценочное расхождение {difference} {currency} ({percent}%) между записанным балансом {confirmed} {currency} и расчётным {calculated} {currency}. Использованы оценки, поэтому это не подтверждённое расхождение.",
    "{account}, {month}: geschätzte Differenz von {difference} {currency} ({percent} %) zwischen erfasstem Saldo {confirmed} {currency} und berechnetem Saldo {calculated} {currency}. Es wurden Schätzungen verwendet; dies ist keine bestätigte Abweichung.",
    "{account}, {month}: оціночна розбіжність {difference} {currency} ({percent}%) між записаним балансом {confirmed} {currency} і розрахунковим {calculated} {currency}. Використано оцінки, тому це не підтверджена розбіжність.",
    "{account}, {month} : écart estimé de {difference} {currency} ({percent} %) entre le solde enregistré {confirmed} {currency} et le solde calculé {calculated} {currency}. Des estimations ont été utilisées : ce n'est pas un écart confirmé.",
    "{account}, {month}: szacunkowa różnica {difference} {currency} ({percent}%) między zapisanym saldem {confirmed} {currency} a obliczonym {calculated} {currency}. Użyto szacunków, więc nie jest to potwierdzona rozbieżność."),
  fc_note_deadlines: L(
    "An expense is called overdue only when a recorded payment deadline has passed and something is still unpaid.",
    "Расход называется просроченным только когда записанный срок оплаты прошёл и что-то ещё не оплачено.",
    "Eine Ausgabe gilt nur als überfällig, wenn eine erfasste Zahlungsfrist abgelaufen und noch etwas offen ist.",
    "Витрата називається простроченою лише коли записаний термін оплати минув і щось іще не сплачено.",
    "Une dépense n'est dite en retard que si une échéance enregistrée est passée et qu'un montant reste dû.",
    "Wydatek jest nazywany zaległym tylko wtedy, gdy zapisany termin płatności minął i coś pozostaje do zapłaty."),
  fc_note_unconfigured: L(
    "{count} provider accounts have no statement requirement set: they are not checked.",
    "У {count} счетов провайдеров требование выписки не настроено: они не проверяются.",
    "{count} Anbieterkonten haben keine festgelegte Abrechnungspflicht: Sie werden nicht geprüft.",
    "У {count} рахунків провайдерів вимогу виписки не налаштовано: вони не перевіряються.",
    "{count} comptes fournisseurs n'ont pas d'exigence de relevé définie : ils ne sont pas vérifiés.",
    "{count} kont dostawców nie ma ustawionego wymogu wyciągu: nie są sprawdzane."),
  fc_note_not_applicable: L(
    "{count} accounts need no statement.", "Для {count} счетов выписка не применяется.", "{count} Konten brauchen keine Abrechnung.",
    "Для {count} рахунків виписка не застосовується.", "{count} comptes n'ont pas besoin de relevé.", "{count} kont nie wymaga wyciągu."),
  fc_note_statements_off: L(
    "Statements are not compared with the provider's figures: that threshold is not set.",
    "Выписки не сравниваются с данными провайдера: этот порог не задан.",
    "Abrechnungen werden nicht mit den Zahlen des Anbieters verglichen: Dieser Schwellenwert fehlt.",
    "Виписки не порівнюються з даними провайдера: цей поріг не задано.",
    "Les relevés ne sont pas comparés aux chiffres du fournisseur : ce seuil n'est pas défini.",
    "Wyciągi nie są porównywane z danymi dostawcy: ten próg nie jest ustawiony."),
  fc_note_balances: L(
    "Balances are not compared: that threshold is not set.", "Балансы не сравниваются: этот порог не задан.", "Salden werden nicht verglichen: Dieser Schwellenwert fehlt.",
    "Баланси не порівнюються: цей поріг не задано.", "Les soldes ne sont pas comparés : ce seuil n'est pas défini.", "Salda nie są porównywane: ten próg nie jest ustawiony."),
  fc_note_balances_done: L(
    "Balances of completed months compared: {compared}. No recorded balance near the month's edges: {noReading}. Provider figures missing or worked out before the month ended: {outdated}. Not comparable (unknown costs, other currency, figures covering another period, or only a nearby balance): {insufficient}.",
    "Сравнено балансов завершённых месяцев: {compared}. Нет записанного баланса у границ месяца: {noReading}. Данные провайдера отсутствуют или рассчитаны до конца месяца: {outdated}. Несопоставимо (неизвестные затраты, другая валюта, данные за другой период или только близкий баланс): {insufficient}.",
    "Verglichene Salden abgeschlossener Monate: {compared}. Kein erfasster Saldo nahe den Monatsgrenzen: {noReading}. Anbieterzahlen fehlen oder wurden vor Monatsende berechnet: {outdated}. Nicht vergleichbar (unbekannte Kosten, andere Währung, Zahlen für einen anderen Zeitraum oder nur ein naher Saldo): {insufficient}.",
    "Порівняно балансів завершених місяців: {compared}. Немає записаного балансу біля меж місяця: {noReading}. Дані провайдера відсутні або розраховані до кінця місяця: {outdated}. Непорівнянно (невідомі витрати, інша валюта, дані за інший період або лише близький баланс): {insufficient}.",
    "Soldes de mois terminés comparés : {compared}. Aucun solde enregistré près des limites du mois : {noReading}. Chiffres fournisseur manquants ou calculés avant la fin du mois : {outdated}. Non comparables (coûts inconnus, autre devise, chiffres couvrant une autre période ou solde seulement proche) : {insufficient}.",
    "Porównane salda zakończonych miesięcy: {compared}. Brak zapisanego salda przy granicach miesiąca: {noReading}. Brak danych dostawcy lub obliczone przed końcem miesiąca: {outdated}. Nieporównywalne (nieznane koszty, inna waluta, dane za inny okres lub tylko pobliskie saldo): {insufficient}."),
  fc_note_balance_totals: L(
    "There are more provider totals than one check reads, so the balance comparison may be incomplete.",
    "Итогов провайдеров больше, чем читает одна проверка, поэтому сравнение балансов может быть неполным.",
    "Es gibt mehr Anbietersummen, als eine Prüfung liest; der Saldenvergleich kann unvollständig sein.",
    "Підсумків провайдерів більше, ніж читає одна перевірка, тому порівняння балансів може бути неповним.",
    "Il y a plus de totaux fournisseurs qu'une vérification n'en lit ; la comparaison des soldes peut être incomplète.",
    "Sum dostawców jest więcej, niż odczytuje jedna kontrola, więc porównanie sald może być niepełne."),
  fc_reason_accounts_unconfigured: L(
    "Some provider accounts have no statement requirement set, so they were not checked.",
    "У некоторых счетов провайдеров требование выписки не настроено, поэтому они не проверялись.",
    "Für einige Anbieterkonten ist keine Abrechnungspflicht festgelegt; sie wurden nicht geprüft.",
    "Для деяких рахунків провайдерів вимогу виписки не налаштовано, тож їх не перевіряли.",
    "Certains comptes fournisseurs n'ont pas d'exigence de relevé définie ; ils n'ont pas été vérifiés.",
    "Niektóre konta dostawców nie mają ustawionego wymogu wyciągu, więc nie zostały sprawdzone."),
  fc_set_bal_yellow: L(
    "Balance difference — attention from, % of the recorded balance", "Расхождение баланса — внимание от, % записанного баланса", "Saldendifferenz – Achtung ab, % des erfassten Saldos",
    "Розбіжність балансу — увага від, % записаного балансу", "Écart de solde — attention à partir de, % du solde enregistré", "Różnica salda — uwaga od, % zapisanego salda"),
  fc_set_bal_red: L(
    "Balance difference — urgent from, % of the recorded balance", "Расхождение баланса — срочно от, % записанного баланса", "Saldendifferenz – dringend ab, % des erfassten Saldos",
    "Розбіжність балансу — терміново від, % записаного балансу", "Écart de solde — urgent à partir de, % du solde enregistré", "Różnica salda — pilne od, % zapisanego salda"),
  fc_set_bal_min: L(
    "Balance difference — smallest amount worth a warning", "Расхождение баланса — наименьшая сумма для предупреждения", "Saldendifferenz – kleinster Betrag für eine Warnung",
    "Розбіжність балансу — найменша сума для попередження", "Écart de solde — plus petit montant justifiant une alerte", "Różnica salda — najmniejsza kwota warta ostrzeżenia"),
  fc_set_bal_min_note: L(
    "In the currency of each account. An estimated difference is shown as attention only, never as urgent.",
    "В валюте каждого счёта. Оценочное расхождение показывается только как «внимание», никогда как «срочно».",
    "In der Währung des jeweiligen Kontos. Eine geschätzte Differenz wird nur als Achtung gezeigt, nie als dringend.",
    "У валюті кожного рахунку. Оціночна розбіжність показується лише як «увага», ніколи як «терміново».",
    "Dans la devise de chaque compte. Un écart estimé n'est affiché qu'en attention, jamais en urgent.",
    "W walucie każdego konta. Szacunkowa różnica jest pokazywana tylko jako uwaga, nigdy jako pilna."),
};
