import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { ScrollView } from "react-native";

// Smooth scrolling is still moving this long after the wheel or key that started it.
const INPUT_LASTS_MS = 1000;
const SCROLL_UP_KEYS = new Set(["ArrowUp", "PageUp", "Home", " ", "Tab"]);

/**
 * Whether the reader is scrolling. The browser also moves a chat up by itself, when a row folds or
 * a glide ends, and its scroll events look the same.
 */
export function useReaderScroll(scroll: RefObject<ScrollView | null>): () => boolean {
  const until = useRef(0);
  const held = useRef(false);
  useEffect(() => {
    const node = scroll.current?.getScrollableNode() as HTMLElement | undefined;
    if (!node) return;
    const listeners = new AbortController();
    const options = { passive: true, signal: listeners.signal };
    const mark = () => {
      until.current = performance.now() + INPUT_LASTS_MS;
    };
    const release = () => {
      if (!held.current) return;
      held.current = false;
      mark();
    };
    node.addEventListener(
      "wheel",
      (event) => {
        if (event.deltaY < 0 && !event.ctrlKey) mark();
      },
      options,
    );
    node.addEventListener("touchmove", mark, options);
    node.addEventListener(
      "keydown",
      (event) => {
        if (SCROLL_UP_KEYS.has(event.key)) mark();
      },
      options,
    );
    // Only the scrollbar is the chat itself: a press anywhere else lands on what is in it, and may
    // fold a row. A middle click goes on scrolling after the button is let go, until the next one.
    node.addEventListener(
      "pointerdown",
      (event) => {
        held.current = event.target === node || event.button === 1;
      },
      options,
    );
    // Selecting text past the edge scrolls too.
    node.addEventListener(
      "pointermove",
      (event) => {
        if (event.buttons & 1) mark();
      },
      options,
    );
    window.addEventListener(
      "pointerup",
      (event) => {
        if (event.button !== 1) release();
      },
      options,
    );
    window.addEventListener("pointercancel", release, options);
    window.addEventListener("blur", release, options);
    return () => listeners.abort();
  }, [scroll]);
  return useCallback(() => held.current || performance.now() < until.current, []);
}
