import { LeaveDialog } from "./leave-dialog";
import { MovePanel } from "./move-panel";
import { useSharing, useSharingFeed } from "./use-sharing";
import { VersionsDialog } from "./versions";

/** Follows the user's linked PCs and shows what is asked about them. Mount once at the app root. */
export function SharingHost() {
  useSharingFeed();
  if (!useSharing()) return null;
  return (
    <>
      <MovePanel />
      <VersionsDialog />
      <LeaveDialog />
    </>
  );
}
