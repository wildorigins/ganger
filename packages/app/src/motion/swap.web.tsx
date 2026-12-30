import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { move } from "./move";
import { SPRINGS } from "./springs";

const HasSwapped = createContext(false);
const ICON = { display: "flex" } as const;

/** Around a button that becomes another button. `id` says which one it is now. */
export function SwapScope({ id, children }: { id: string; children: ReactNode }) {
  const [first] = useState(id);
  const [swapped, setSwapped] = useState(false);
  if (!swapped && id !== first) setSwapped(true);
  return <HasSwapped.Provider value={swapped || id !== first}>{children}</HasSwapped.Provider>;
}

/** The icon inside, which pops in when the button has changed. */
export function SwapIn({ children }: { children: ReactNode }) {
  const swapped = useContext(HasSwapped);
  const arrives = useRef(swapped);
  const icon = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!arrives.current) return;
    const small = { opacity: 0, transform: "scale(.3)" };
    move(icon.current, [small, { opacity: 1, transform: "none" }], SPRINGS.item);
  }, []);
  return (
    <span ref={icon} style={ICON}>
      {children}
    </span>
  );
}
