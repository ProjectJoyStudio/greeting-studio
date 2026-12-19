// Local reference lists for the charity report form (Order 34.2): ISO 3166 country codes and ISO 4217
// currency codes. Names come from the language data built into the browser and the server, so nothing is
// asked from an outside service. Only the code is ever stored.

import type { Lang } from "@/lib/i18n/types";

export const COUNTRY_CODES: readonly string[] = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT " +
  "MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ " +
  "UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW"
).split(" ");

export const CURRENCY_CODES: readonly string[] = (
  "AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP " +
  "CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR " +
  "ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT " +
  "MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD " +
  "SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND " +
  "VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWG"
).split(" ");

export type CodeKind = "country" | "currency";
export interface CodeOption { code: string; name: string }

const SHAPE: Record<CodeKind, RegExp> = { country: /^[A-Z]{2}$/, currency: /^[A-Z]{3}$/ };

function namer(kind: CodeKind, lang: Lang): (code: string) => string {
  try {
    const names = new Intl.DisplayNames([lang], { type: kind === "country" ? "region" : "currency" });
    return (code) => {
      try { return names.of(code) ?? code; } catch { return code; }
    };
  } catch {
    return (code) => code;
  }
}

/** The name of one code in the reader's language; the code itself when no name is known. */
export function codeName(kind: CodeKind, code: string, lang: Lang): string {
  return SHAPE[kind].test(code) ? namer(kind, lang)(code) : code;
}

/**
 * The selection list in the reader's language, sorted by name. A value saved earlier that is not in the
 * reference list (an older or unusual code) stays in the list, so opening and saving a report never loses it.
 */
export function codeOptions(kind: CodeKind, lang: Lang, saved = ""): CodeOption[] {
  const name = namer(kind, lang);
  const codes = kind === "country" ? COUNTRY_CODES : CURRENCY_CODES;
  const all = SHAPE[kind].test(saved) && !codes.includes(saved) ? [...codes, saved] : codes;
  const options = all.map((code) => ({ code, name: name(code) }));
  let compare: (a: string, b: string) => number = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  try { compare = new Intl.Collator(lang).compare; } catch { /* plain order */ }
  return options.sort((a, b) => compare(a.name, b.name) || compare(a.code, b.code));
}
