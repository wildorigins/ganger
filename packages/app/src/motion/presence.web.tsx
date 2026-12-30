import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { move } from "./move";
import { ARRIVE, QUICK, SMALL_TRAVEL } from "./springs";

const COLUMN = { display: "flex", flexDirection: "column", minWidth: 0 } as const;

/** Something that rises in when it comes and fades when it goes. */
export function Presence({ show, children }: { show: boolean; children: ReactNode }) {
  const [kept, setKept] = useState<ReactNode>(show ? children : null);
  if (show && kept !== children) setKept(children);
  const element = useRef<HTMLDivElement>(null);
  const was = useRef(show);
  useLayoutEffect(() => {
    if (was.current === show) return;
    was.current = show;
    if (show) {
      move(
        element.current,
        [
          { opacity: 0, transform: `translateY(${SMALL_TRAVEL}px)` },
          { opacity: 1, transform: "none" },
        ],
        ARRIVE,
      );
      return;
    }
    let current = true;
    const drop = () => {
      if (current) setKept(null);
    };
    const animation = move(element.current, { opacity: [1, 0] }, QUICK);
    if (animation) animation.finished.then(drop, () => undefined);
    else drop();
    return () => {
      current = false;
    };
  }, [show]);
  const shown = show ? children : kept;
  if (!shown) return null;
  return (
    <div ref={element} style={COLUMN}>
      {shown}
    </div>
  );
}
