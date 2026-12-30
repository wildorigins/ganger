import { useLayoutEffect, useRef, type RefObject } from "react";
import type { View } from "react-native";
import { move } from "./move";
import type { PagePlace } from "./page";
import { PAGE_TRAVEL, SPRINGS } from "./springs";

/** Brings a page in from the side its tab or rail item is on. */
export function usePageArrival(
  element: RefObject<View | null>,
  { id, kind, order, railPlace }: PagePlace,
): void {
  const was = useRef<PagePlace>({ id, kind, order, railPlace });
  useLayoutEffect(() => {
    const from = was.current;
    was.current = { id, kind, order, railPlace };
    if (from.id === id) return;
    const isBetweenTabs = kind === "tab" && from.kind === "tab";
    const goesOn = isBetweenTabs ? order >= from.order : railPlace >= from.railPlace;
    const travel = goesOn ? PAGE_TRAVEL : -PAGE_TRAVEL;
    const animation = move(
      element.current,
      [
        { opacity: 0, transform: `translate${isBetweenTabs ? "X" : "Y"}(${travel}px)` },
        { opacity: 1, transform: "none" },
      ],
      SPRINGS.page,
    );
    return () => animation?.cancel();
  }, [element, id, kind, order, railPlace]);
}
