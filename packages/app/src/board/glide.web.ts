import type { ScrollView } from "react-native";
import { move } from "@/motion/move";
import { SPRINGS } from "@/motion/springs";

const gliding = new WeakMap<Element, Animation>();

/**
 * Keeps a chat at its end as it grows. The scroll jumps, and the content is held where it was and
 * let up to its place, so nothing the reader is looking at jumps.
 */
export function glideToEnd(scroll: ScrollView | null): void {
  const node = scroll?.getScrollableNode() as HTMLElement | undefined;
  const content = node?.firstElementChild;
  if (!node || !content) return;
  // A glide still under way counts towards the scroll height, and the next one starts from it.
  const running = gliding.get(content);
  const left =
    running?.playState === "running" ? new DOMMatrix(getComputedStyle(content).transform).f : 0;
  running?.cancel();
  const before = node.scrollTop;
  node.scrollTop = node.scrollHeight;
  const distance = node.scrollTop - before + left;
  if (distance <= 1 || distance > node.clientHeight) return;
  const glide = move(
    content,
    [{ transform: `translateY(${distance}px)` }, { transform: "none" }],
    SPRINGS.step,
  );
  if (glide) gliding.set(content, glide);
}
