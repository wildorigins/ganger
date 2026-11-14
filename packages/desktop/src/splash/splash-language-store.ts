import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseSplashLanguage, type SplashLanguage } from "./splash-strings.js";

const FILE_NAME = "splash.json";

// The app keeps its language setting in the renderer's storage, which the main process
// cannot read before the window loads. Each start the renderer tells the main process the
// setting, and the next splash uses it.
export function createSplashLanguageStore(input: { userDataPath: string }) {
  const filePath = path.join(input.userDataPath, FILE_NAME);
  let cached: SplashLanguage | null | undefined;

  const load = (): SplashLanguage | null => {
    if (cached !== undefined) return cached;
    try {
      const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
      cached =
        parsed && typeof parsed === "object" && "language" in parsed
          ? parseSplashLanguage((parsed as { language: unknown }).language)
          : null;
    } catch {
      cached = null;
    }
    return cached;
  };

  return {
    load,
    /** Returns true when the setting changed. */
    async save(language: SplashLanguage): Promise<boolean> {
      if (load() === language) return false;
      cached = language;
      await mkdir(input.userDataPath, { recursive: true });
      await writeFile(filePath, JSON.stringify({ language }), "utf8");
      return true;
    },
  };
}
