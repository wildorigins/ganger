import { useCallback, useId } from "react";
import { useComposerKeyboardScope } from "@/composer/keyboard-scope";
import { useKeyboardActionHandler } from "@/hooks/use-keyboard-action-handler";

const ACTIONS = ["message-input.model.open"] as const;

/** Opens the active composer's model picker when the user runs /model. */
export function useOpenModelAction(
  open: () => void,
  { disabled, toolbar }: { disabled: boolean; toolbar: unknown },
): void {
  const { isActiveComposer } = useComposerKeyboardScope();
  const handle = useCallback(() => {
    open();
    return true;
  }, [open]);
  useKeyboardActionHandler({
    handlerId: `model-open:${useId()}`,
    actions: ACTIONS,
    enabled: Boolean(toolbar) && !disabled && isActiveComposer,
    priority: 200,
    handle,
  });
}
