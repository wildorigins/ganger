import type { RefObject } from "react";
import type { View } from "react-native";

export type SurfaceKind = "menu" | "tip" | "toast" | "dialog" | "drawer";

/**
 * Brings a menu, tooltip, toast or dialog in and out on the web, with the Wild OS timings. `placed`
 * is false while the surface is only being measured. The phone apps have their own way.
 */
export function useSurfaceMotion(
  _element: RefObject<View | null>,
  _kind: SurfaceKind | null,
  _placed: boolean,
): void {}
