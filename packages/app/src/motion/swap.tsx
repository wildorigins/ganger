import type { ReactNode } from "react";

/** Around a button that becomes another button. `id` says which one it is now. */
export function SwapScope({ children }: { id: string; children: ReactNode }) {
  return children;
}

/** The icon inside, which pops in when the button has changed. */
export function SwapIn({ children }: { children: ReactNode }) {
  return children;
}
