/** "Русский", "Russian", "Russisch"… — the greeting language named in the interface language. */
export function languageName(code: string, uiLang: string): string {
  const c = code.slice(0, 2).toLowerCase();
  try {
    const name = new Intl.DisplayNames([uiLang], { type: "language" }).of(c);
    if (name && name.toLowerCase() !== c) return name.charAt(0).toLocaleUpperCase(uiLang) + name.slice(1);
  } catch {
    /* older browsers: fall back to the code */
  }
  return c.toUpperCase();
}
