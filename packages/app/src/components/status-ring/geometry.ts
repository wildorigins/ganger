import { STATUS_INDICATOR_FILLED_DOT_SIZE } from "@/utils/status-indicator-geometry";

// The wheel is a ring's width wider all round than the dots it stands in for, so its arcs stay
// readable where a dot would be.
const STATUS_RING_GROWTH = 3;
export const STATUS_RING_SIZE = STATUS_INDICATOR_FILLED_DOT_SIZE + STATUS_RING_GROWTH * 2;

// The knockout margin, and the reason the frame is wider than the ring. These indicators sit on
// the bottom-right corner of an agent or project icon, and a dot only stays readable there
// because it carries a ring of surface colour separating it from the art underneath. A ring drawn
// out to the frame's edge has no such separation and collides with the icon, so the frame is the
// knockout and the ring lives inside it.
export const STATUS_RING_HALO_INSET = 1;
export const STATUS_RING_FRAME_SIZE = STATUS_RING_SIZE + STATUS_RING_HALO_INSET * 2;

/**
 * Re-anchors a corner status dot's offset for the ring that replaces it.
 *
 * The dots this replaces are pinned to an icon's bottom-right corner rather than centred in a
 * slot, so growing them in place would walk the indicator off the corner. Callers keep their
 * existing dot offset and pass it through here to grow around the same centre point.
 */
export function getStatusRingOffset(dotOffset: number, dotSize: number): number {
  return dotOffset - (STATUS_RING_FRAME_SIZE - dotSize) / 2;
}
