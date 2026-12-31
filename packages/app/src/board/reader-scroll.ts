import type { RefObject } from "react";
import type { ScrollView } from "react-native";

/** Web only: a phone chat has no glide, so a move up there is taken as the reader's own. */
export function useReaderScroll(_scroll: RefObject<ScrollView | null>): () => boolean {
  return always;
}

function always(): boolean {
  return true;
}
