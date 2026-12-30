import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { move } from "./move";
import { SPRINGS } from "./springs";

const OPEN = { display: "grid", gridTemplateRows: "1fr" } as const;
const CLOSED = { display: "grid", gridTemplateRows: "0fr" } as const;
const INNER = { overflow: "hidden", minHeight: 0, minWidth: 0 } as const;

/** Room that opens and closes under a row. What was in it stays until it has closed. */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const [kept, setKept] = useState(open);
  if (open && !kept) setKept(true);
  const element = useRef<HTMLDivElement>(null);
  const was = useRef(open);
  useLayoutEffect(() => {
    if (was.current === open) return;
    was.current = open;
    const rows = open ? ["0fr", "1fr"] : ["1fr", "0fr"];
    const animation = move(
      element.current,
      { gridTemplateRows: rows },
      open ? SPRINGS.open : SPRINGS.close,
    );
    if (open) return () => animation?.cancel();
    let current = true;
    const drop = () => {
      if (current) setKept(false);
    };
    if (animation) animation.finished.then(drop, () => undefined);
    else drop();
    return () => {
      current = false;
      animation?.cancel();
    };
  }, [open]);
  if (!kept) return null;
  return (
    <div ref={element} style={open ? OPEN : CLOSED}>
      <div style={INNER}>{children}</div>
    </div>
  );
}

const DOWN = { display: "flex", flex: "none", transform: "rotate(90deg)" } as const;
const ACROSS = { display: "flex", flex: "none" } as const;

/** A chevron that points down while what it opens is open. */
export function Turn({ open, children }: { open: boolean; children: ReactNode }) {
  const element = useRef<HTMLSpanElement>(null);
  const was = useRef(open);
  useLayoutEffect(() => {
    if (was.current === open) return;
    was.current = open;
    const turns = open ? ["rotate(0deg)", "rotate(90deg)"] : ["rotate(90deg)", "rotate(0deg)"];
    move(element.current, { transform: turns }, SPRINGS.arrow);
  }, [open]);
  return (
    <span ref={element} style={open ? DOWN : ACROSS}>
      {children}
    </span>
  );
}
