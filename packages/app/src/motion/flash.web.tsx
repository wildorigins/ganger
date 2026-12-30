import { useLayoutEffect, useRef, type ReactNode } from "react";
import { move } from "./move";
import { QUICK } from "./springs";

/** Text that is replaced often: a quick fade each time `on` changes, so the change is seen. */
export function Flash({ on, children }: { on: string; children: ReactNode }) {
  const element = useRef<HTMLDivElement>(null);
  const was = useRef(on);
  useLayoutEffect(() => {
    if (was.current === on) return;
    was.current = on;
    move(element.current, { opacity: [0.2, 1] }, QUICK);
  }, [on]);
  return <div ref={element}>{children}</div>;
}
