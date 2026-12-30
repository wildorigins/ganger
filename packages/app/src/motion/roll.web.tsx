import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";
import { ROLL_CLASS, SHINE_CLASS } from "./sheet.web";
import { move } from "./move";
import { ARRIVE, LEAVE, SMALL_TRAVEL } from "./springs";

/** Words or a number that roll over when they change. */
export function Roll({
  text,
  className,
  style,
}: {
  text: string;
  className?: string;
  style?: CSSProperties;
}) {
  const [shown, setShown] = useState<{ text: string; old: string | null }>({ text, old: null });
  if (shown.text !== text) setShown({ text, old: shown.text });
  const leaving = useRef<HTMLSpanElement>(null);
  const arriving = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (shown.old === null) return;
    let current = true;
    const drop = () => {
      if (current) setShown((now) => ({ text: now.text, old: null }));
    };
    move(
      arriving.current,
      [
        { opacity: 0, transform: `translateY(${SMALL_TRAVEL}px)` },
        { opacity: 1, transform: "none" },
      ],
      ARRIVE,
    );
    const away = move(
      leaving.current,
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: `translateY(-${SMALL_TRAVEL}px)` },
      ],
      LEAVE,
    );
    if (away) away.finished.then(drop, () => undefined);
    else drop();
    return () => {
      current = false;
    };
  }, [shown]);
  return (
    <span className={ROLL_CLASS} style={style}>
      {shown.old === null ? null : (
        <span ref={leaving} aria-hidden className={className}>
          {shown.old}
        </span>
      )}
      <span ref={arriving} key={shown.text} className={className}>
        {shown.text}
      </span>
    </span>
  );
}

/** Words that say what is happening now, with a light passing along them. */
export function ShiningWords({ text, dim, lit }: { text: string; dim: string; lit: string }) {
  const style = useMemo(() => ({ "--gm-dim": dim, "--gm-lit": lit }) as CSSProperties, [dim, lit]);
  return <Roll text={text} className={SHINE_CLASS} style={style} />;
}

export const Shine = withUnistyles(ShiningWords, (theme: Theme) => ({
  dim: theme.colors.foregroundSecondary,
  lit: theme.colors.foreground,
}));
