import type { Session } from "electron";

// Outside macOS, Electron's built-in spellchecker downloads Hunspell dictionaries from
// Google's CDN (redirector.gvt1.com). Ganger makes no network calls of its own, so the
// spellchecker only stays on where it is the OS one and nothing is downloaded.
export function isBuiltinSpellcheckerAllowed(platform: NodeJS.Platform): boolean {
  return platform === "darwin";
}

/**
 * Must run before the first session exists: every session, including the default one and
 * browser profile partitions, is switched off as Electron creates it.
 */
export function disableBuiltinSpellcheckerDownloads(input: {
  onSessionCreated: (listener: (session: Session) => void) => void;
  platform: NodeJS.Platform;
  warn: (message: string) => void;
}): void {
  if (isBuiltinSpellcheckerAllowed(input.platform)) return;
  input.onSessionCreated((session) => {
    session.setSpellCheckerEnabled(false);
    // Should never fire; logged so a regression shows up in the desktop log.
    session.on("spellcheck-dictionary-download-begin", () => {
      input.warn("[spellcheck] dictionary download started despite the spellchecker being off");
    });
  });
}
