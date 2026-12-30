import type { ReactNode } from "react";

/** Something that comes and goes. The phone apps show and hide it at once. */
export function Presence({ show, children }: { show: boolean; children: ReactNode }) {
  return show ? children : null;
}
