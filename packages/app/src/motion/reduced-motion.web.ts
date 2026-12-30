import { useSyncExternalStore } from "react";
import { getDesktopHost } from "@/desktop/host";

// Chromium answers for Windows, macOS and GNOME. On Wild OS and KDE the desktop app reads the
// animation speed itself and passes it on (packages/desktop/src/motion.ts).
const query =
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;
const host = typeof window === "undefined" ? null : getDesktopHost();

let desktop = host?.reducedMotion === true;
let reduced = desktop || query?.matches === true;
const listeners = new Set<() => void>();

function mark(): void {
  if (typeof document === "undefined") return;
  document.documentElement.toggleAttribute("data-less-motion", reduced);
}

function refresh(): void {
  const next = desktop || query?.matches === true;
  if (next === reduced) return;
  reduced = next;
  mark();
  for (const listener of listeners) listener();
}

mark();
query?.addEventListener?.("change", refresh);
void host?.events?.on?.("reduced-motion", (value) => {
  desktop = value === true;
  refresh();
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether the person has asked for less motion. */
export function isMotionReduced(): boolean {
  return reduced;
}

export function useMotionReduced(): boolean {
  return useSyncExternalStore(subscribe, isMotionReduced, isMotionReduced);
}
