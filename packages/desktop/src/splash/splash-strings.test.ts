import { describe, expect, it } from "vitest";
import {
  formatPickingUpJobs,
  parseSplashLanguage,
  resolveSplashLocale,
  SPLASH_LOCALES,
  SPLASH_STRINGS,
} from "./splash-strings.js";

describe("splash strings", () => {
  it("has every string in all nine locales", () => {
    const englishKeys = Object.keys(SPLASH_STRINGS.en).sort();
    expect(Object.keys(SPLASH_STRINGS).sort()).toEqual([...SPLASH_LOCALES].sort());
    for (const locale of SPLASH_LOCALES) {
      expect(Object.keys(SPLASH_STRINGS[locale]).sort()).toEqual(englishKeys);
      expect(SPLASH_STRINGS[locale].pickingUpJobs.other).toContain("{count}");
      expect(SPLASH_STRINGS[locale].openingProject).toContain("{name}");
    }
  });

  it("is really translated outside English", () => {
    for (const locale of SPLASH_LOCALES) {
      if (locale === "en") continue;
      const strings = SPLASH_STRINGS[locale];
      expect(strings.openingBoard).not.toBe(SPLASH_STRINGS.en.openingBoard);
      expect(strings.noteStart).not.toBe(SPLASH_STRINGS.en.noteStart);
      expect(strings.failedTimeout).not.toBe(SPLASH_STRINGS.en.failedTimeout);
    }
  });

  it("uses no dashes as punctuation", () => {
    expect(JSON.stringify(SPLASH_STRINGS)).not.toMatch(/[–—]/);
  });

  it("copies the board's English wording exactly", () => {
    expect(SPLASH_STRINGS.en.openingBoard).toBe("Opening your board");
    expect(SPLASH_STRINGS.en.checkingAgents).toBe("Checking your agents");
    expect(formatPickingUpJobs(SPLASH_STRINGS.en, "en", 3)).toBe("Picking up 3 running jobs");
    expect(SPLASH_STRINGS.en.noteStart).toBe("Coding agents working side by side");
    expect(SPLASH_STRINGS.en.noteEnd).toBe("Keys stay on this PC");
  });

  it("picks the plural form each language needs", () => {
    expect(formatPickingUpJobs(SPLASH_STRINGS.ru, "ru", 3)).toBe("Продолжаем 3 задачи в работе");
    expect(formatPickingUpJobs(SPLASH_STRINGS.ru, "ru", 5)).toBe("Продолжаем 5 задач в работе");
    expect(formatPickingUpJobs(SPLASH_STRINGS.fr, "fr", 1)).toBe("Reprise de 1 tâche en cours");
  });
});

describe("splash locale", () => {
  it("follows the app's language setting", () => {
    expect(resolveSplashLocale("fr", ["en-GB"])).toBe("fr");
  });

  it("follows the system when the app is set to the system language", () => {
    expect(resolveSplashLocale("system", ["de-DE", "es-ES"])).toBe("es");
    expect(resolveSplashLocale(null, ["pt-BR"])).toBe("pt-BR");
    expect(resolveSplashLocale(null, ["zh-Hans-CN"])).toBe("zh-CN");
    expect(resolveSplashLocale(null, ["de-DE"])).toBe("en");
  });

  it("accepts only languages the app offers", () => {
    expect(parseSplashLanguage("ja")).toBe("ja");
    expect(parseSplashLanguage("system")).toBe("system");
    expect(parseSplashLanguage("de")).toBeNull();
    expect(parseSplashLanguage(4)).toBeNull();
  });
});
