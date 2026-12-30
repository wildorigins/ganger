import type { ReactNode } from "react";

/** Text that is replaced often. The phone apps replace it in place. */
export function Flash({ children }: { on: string; children: ReactNode }) {
  return children;
}
