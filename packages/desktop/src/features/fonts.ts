import { execFile } from "node:child_process";
import { ipcMain } from "electron";

/** Family names from `fc-list : family`, one spelling each. Fontconfig lists styles as extra names. */
export function parseFontFamilies(output: string): string[] {
  const families = new Set<string>();
  for (const line of output.split("\n")) {
    const family = line.split(",")[0]?.trim().replaceAll("\\", "");
    if (family) families.add(family);
  }
  return [...families].sort((a, b) => a.localeCompare(b));
}

/** The monospaced fonts on this PC. Without fontconfig the list is empty. */
export function listMonospacedFonts(): Promise<string[]> {
  return new Promise((resolve) => {
    // 100 is fontconfig's name for monospaced, and a Latin letter leaves out emoji and symbol fonts.
    execFile("fc-list", [":spacing=100:charset=61", "family"], { timeout: 5000 }, (error, stdout) =>
      resolve(error ? [] : parseFontFamilies(stdout)),
    );
  });
}

export function registerFontHandlers(): void {
  ipcMain.handle("ganger:fonts:monospaced", () => listMonospacedFonts());
}
