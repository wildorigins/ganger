import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

let reduced = false;
const listeners = new Set<() => void>();

function set(next: boolean): void {
  if (reduced === next) return;
  reduced = next;
  for (const listener of listeners) listener();
}

void AccessibilityInfo.isReduceMotionEnabled()
  .then(set)
  .catch(() => undefined);
AccessibilityInfo.addEventListener("reduceMotionChanged", set);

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
