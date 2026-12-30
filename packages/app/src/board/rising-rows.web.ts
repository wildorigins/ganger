import { useLayoutEffect, useRef, type RefObject } from "react";
import type { ScrollView } from "react-native";
import { useLook } from "@/appearance/look-context";
import { arrivedRows, type ArrivingRow } from "@/board/arrived-rows";
import { rowElement } from "@/board/visible-rows.web";
import { move } from "@/motion/move";
import { ARRIVE, QUICK, SMALL_TRAVEL, SPRINGS } from "@/motion/springs";

const SENT_FROM = 70;

/** New rows rise in at the end of the chat. The Terminal look fades them, as a terminal prints. */
export function useRisingRows(
  scroll: RefObject<ScrollView | null>,
  rows: readonly ArrivingRow[],
): void {
  const look = useLook();
  const seen = useRef<{ look: string; rows: readonly ArrivingRow[] } | null>(null);
  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = { look, rows };
    // Another look folds the same calls into other rows, and none of those are new.
    if (!before || before.look !== look) return;
    for (const { id, sent } of arrivedRows(before.rows, rows)) {
      const element = rowElement(scroll.current, id);
      if (look === "terminal") move(element, { opacity: [0, 1] }, QUICK);
      else if (sent) {
        move(
          element,
          [
            { opacity: 0, transform: `translateY(${SENT_FROM}px) scale(.97)` },
            { opacity: 1, transform: "none" },
          ],
          SPRINGS.item,
        );
      } else {
        move(
          element,
          [
            { opacity: 0, transform: `translateY(${SMALL_TRAVEL}px)` },
            { opacity: 1, transform: "none" },
          ],
          ARRIVE,
        );
      }
    }
  }, [look, rows, scroll]);
}
