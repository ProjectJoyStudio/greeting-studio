import { describe, expect, it } from "vitest";
import { detectGreetingLanguage } from "./greeting-language";

describe("greeting language label", () => {
  it("labels the verified Russian greeting as Russian even with an English interface", () => {
    expect(detectGreetingLanguage("Анна, с днём рождения! Счастья и любви!", "en")).toBe("ru");
  });
  it("recognises Ukrainian letters", () => {
    expect(detectGreetingLanguage("З днем народження, Іро! Щастя їй!", "en")).toBe("uk");
  });
  it("recognises Polish, German and French marks", () => {
    expect(detectGreetingLanguage("Wszystkiego najlepszego, Łukasz!", "en")).toBe("pl");
    expect(detectGreetingLanguage("Alles Gute zum Geburtstag, Jürgen!", "en")).toBe("de");
    expect(detectGreetingLanguage("Joyeux anniversaire, chère Élodie !", "en")).toBe("fr");
  });
  it("keeps the chosen Latin language for plain text and English otherwise", () => {
    expect(detectGreetingLanguage("Happy birthday, Anna!", "en")).toBe("en");
    expect(detectGreetingLanguage("Happy birthday, Anna!", "ru")).toBe("en");
  });
});
