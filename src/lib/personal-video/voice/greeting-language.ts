// The language a greeting is actually written in, among the six supported
// languages. Used for the voice label only; never changes the voice itself.
export type GreetingLang = "en" | "ru" | "uk" | "pl" | "de" | "fr";
const SUPPORTED: readonly string[] = ["en", "ru", "uk", "pl", "de", "fr"];

export function detectGreetingLanguage(text: string, fallback: string): string {
  const letters = text.replace(/[^\p{L}]/gu, "");
  const fb = SUPPORTED.includes(fallback.slice(0, 2).toLowerCase()) ? fallback.slice(0, 2).toLowerCase() : "en";
  if (!letters) return fb;
  const cyr = (letters.match(/\p{Script=Cyrillic}/gu) ?? []).length;
  if (cyr / letters.length >= 0.5) return /[іїєґІЇЄҐ]/u.test(letters) ? "uk" : /[ыэъЫЭЪё]/u.test(letters) ? "ru" : fb === "uk" ? "uk" : "ru";
  if (/[ąćęłńśźżĄĆĘŁŃŚŹŻ]/u.test(letters)) return "pl";
  if (/[äöüßÄÖÜ]/u.test(letters)) return "de";
  if (/[àâçéèêëîïôûùüÿœæÀÂÇÉÈÊËÎÏÔÛÙŒÆ]/u.test(letters)) return "fr";
  // Plain Latin text: trust the chosen language when it is Latin-script, else English.
  return ["en", "pl", "de", "fr"].includes(fb) ? fb : "en";
}
