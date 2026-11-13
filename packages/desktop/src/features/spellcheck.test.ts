import type { Session } from "electron";
import { describe, expect, it, vi } from "vitest";
import { disableBuiltinSpellcheckerDownloads, isBuiltinSpellcheckerAllowed } from "./spellcheck.js";

function createSession() {
  const handlers = new Map<string, () => void>();
  const session = {
    setSpellCheckerEnabled: vi.fn(),
    on: vi.fn((event: string, listener: () => void) => {
      handlers.set(event, listener);
    }),
  };
  return { handlers, session, electronSession: session as unknown as Session };
}

describe("built-in spellchecker", () => {
  it("is kept only on macOS, where Electron uses the OS spellchecker and downloads nothing", () => {
    expect(isBuiltinSpellcheckerAllowed("darwin")).toBe(true);
    expect(isBuiltinSpellcheckerAllowed("linux")).toBe(false);
    expect(isBuiltinSpellcheckerAllowed("win32")).toBe(false);
  });

  it("switches off every session Electron creates on Linux and logs any download", () => {
    const listeners: ((session: Session) => void)[] = [];
    const warn = vi.fn();
    disableBuiltinSpellcheckerDownloads({
      onSessionCreated: (listener) => listeners.push(listener),
      platform: "linux",
      warn,
    });
    const defaultSession = createSession();
    const browserProfile = createSession();
    for (const created of [defaultSession, browserProfile]) {
      listeners.forEach((listener) => listener(created.electronSession));
    }

    expect(defaultSession.session.setSpellCheckerEnabled).toHaveBeenCalledWith(false);
    expect(browserProfile.session.setSpellCheckerEnabled).toHaveBeenCalledWith(false);
    defaultSession.handlers.get("spellcheck-dictionary-download-begin")?.();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("leaves macOS sessions alone", () => {
    const onSessionCreated = vi.fn();
    disableBuiltinSpellcheckerDownloads({ onSessionCreated, platform: "darwin", warn: vi.fn() });
    expect(onSessionCreated).not.toHaveBeenCalled();
  });
});
