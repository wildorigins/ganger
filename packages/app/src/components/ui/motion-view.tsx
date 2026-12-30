import { forwardRef, useCallback, useRef } from "react";
import { View, type ViewProps } from "react-native";
import { useSurfaceMotion, type SurfaceKind } from "@/motion/surface";

/**
 * A surface that comes and goes on the web with the Wild OS timings. Mount it when the surface opens
 * and unmount it when it closes: it leaves a picture of itself behind while it goes. A dialog's
 * dimmed layer is its parent, or a sibling.
 */
export const MotionView = forwardRef<View, ViewProps & { motion: SurfaceKind }>(function MotionView(
  { motion, ...props },
  ref,
) {
  const element = useRef<View | null>(null);
  const setElement = useCallback(
    (node: View | null) => {
      element.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  useSurfaceMotion(element, motion, true);
  return <View {...props} ref={setElement} />;
});
