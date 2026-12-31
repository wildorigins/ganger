import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from "react-native";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { z } from "zod";
import { glideToEnd } from "@/board/glide";
import { useReaderScroll } from "@/board/reader-scroll";
import { readVisibleRows, topForRows } from "@/board/visible-rows";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";

const PlaceSchema = z.object({
  top: z.number(),
  /** How tall the chat was, to tell a chat that grew since from one loaded again. */
  height: z.number(),
  /** What was on screen. Another look or text size puts the same rows at other heights. */
  rows: z.array(z.object({ id: z.string(), offset: z.number() })).optional(),
});

const PersistedSchema = z.object({ places: z.record(z.string(), PlaceSchema) });
type Place = z.infer<typeof PlaceSchema>;

const NEAR_END = 48;
const SAVE_DELAY_MS = 250;
const PLACES_KEPT = 100;
const LOAD_WAIT_MS = 1500;

/** Where each chat was left, by host and agent. A chat left at its end has no entry. */
export const useKeptScrollStore = create<z.infer<typeof PersistedSchema>>()(
  persist(() => ({ places: {} }), {
    name: "ganger:chat-scroll",
    storage: createValidatedPersistStorage(AsyncStorage, PersistedSchema),
  }),
);

export function rememberPlace(
  places: Record<string, Place>,
  key: string,
  place: Place | null,
): Record<string, Place> {
  const { [key]: _previous, ...others } = places;
  if (!place) return others;
  return Object.fromEntries([...Object.entries(others), [key, place]].slice(-PLACES_KEPT));
}

/**
 * Whether the chat still keeps to its end after a scroll event. A reply can grow before the event
 * of the last scroll arrives, so being away from the end only counts once the reader moved up.
 */
export function stillFollowing(scroll: {
  following: boolean;
  /** How much of the chat is below what is on screen. */
  left: number;
  movedUp: boolean;
}): boolean {
  if (scroll.left < NEAR_END) return true;
  return scroll.following && !scroll.movedUp;
}

/**
 * Keeps a chat where it was left: at its end while new messages arrive, or at the place it was
 * scrolled to, through a hidden tab and a restart.
 */
export function useKeptScroll(key: string, scroll: RefObject<ScrollView | null>) {
  // Until the stored place is back on screen, the scroll events of a loading chat say nothing
  // about where the reader left it.
  const restoring = useRef<Place | null>(useKeptScrollStore.getState().places[key] ?? null);
  const following = useRef(restoring.current === null);
  const readerScrolls = useReaderScroll(scroll);
  const lastTop = useRef(0);
  const contentHeight = useRef(0);
  const viewHeight = useRef(0);
  const pending = useRef<Place | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loading = useRef<ReturnType<typeof setTimeout> | null>(null);

  const save = useCallback(() => {
    timer.current = null;
    useKeptScrollStore.setState((state) => ({
      places: rememberPlace(state.places, key, pending.current),
    }));
  }, [key]);
  useEffect(
    () => () => {
      if (loading.current) clearTimeout(loading.current);
      if (!timer.current) return;
      clearTimeout(timer.current);
      save();
    },
    [save],
  );
  const remember = useCallback(
    (place: Place | null) => {
      pending.current = place;
      timer.current ??= setTimeout(save, SAVE_DELAY_MS);
    },
    [save],
  );

  const toEnd = useCallback(() => {
    if (following.current) scroll.current?.scrollToEnd({ animated: false });
  }, [scroll]);
  const jumpToEnd = useCallback(() => {
    restoring.current = null;
    following.current = true;
    remember(null);
    scroll.current?.scrollToEnd({ animated: false });
  }, [remember, scroll]);

  const settle = useCallback(
    (grew: boolean) => {
      const place = restoring.current;
      if (!place) {
        if (grew && following.current) glideToEnd(scroll.current);
        else toEnd();
        return;
      }
      if (viewHeight.current === 0) return;
      if (loading.current) clearTimeout(loading.current);
      const restore = (top: number) => {
        restoring.current = null;
        scroll.current?.scrollTo({ y: top, animated: false });
      };
      const top = topForRows(scroll.current, place.rows ?? []);
      if (top !== null) {
        restore(top);
        return;
      }
      if (contentHeight.current >= place.height) {
        restore(place.top);
        return;
      }
      // Still loading, or loaded without its oldest messages. In that case the distance from the
      // end is what still holds.
      loading.current = setTimeout(
        () => restore(Math.max(0, contentHeight.current - (place.height - place.top))),
        LOAD_WAIT_MS,
      );
    },
    [scroll, toEnd],
  );

  const scrollProps = useMemo(
    () => ({
      scrollEventThrottle: 50,
      onLayout: (event: { nativeEvent: { layout: { height: number } } }) => {
        viewHeight.current = event.nativeEvent.layout.height;
        if (viewHeight.current > 0) settle(false);
      },
      onContentSizeChange: (_width: number, height: number) => {
        // A hidden tab measures as nothing, which is not the chat getting shorter.
        if (height === 0) return;
        const grew = contentHeight.current > 0 && height > contentHeight.current;
        contentHeight.current = height;
        settle(grew);
      },
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
        if (restoring.current || layoutMeasurement.height === 0) return;
        const left = contentSize.height - layoutMeasurement.height - contentOffset.y;
        following.current = stillFollowing({
          following: following.current,
          left,
          movedUp: contentOffset.y < lastTop.current && readerScrolls(),
        });
        lastTop.current = contentOffset.y;
        remember(
          following.current
            ? null
            : {
                top: contentOffset.y,
                height: contentSize.height,
                rows: readVisibleRows(scroll.current),
              },
        );
      },
    }),
    [readerScrolls, remember, scroll, settle],
  );
  return { toEnd, jumpToEnd, scrollProps };
}
