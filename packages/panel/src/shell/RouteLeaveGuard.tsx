import { useBlocker } from '@tanstack/react-router';
import { useLeaveConfirmation } from '@petalbot/ui-sdk/host';

/** Asks before a navigation discards unsaved changes registered with `useUnsavedChanges`. */
export function RouteLeaveGuard() {
  const confirmation = useLeaveConfirmation();
  useBlocker({
    shouldBlockFn: async () => (confirmation.anyDirty() ? !(await confirmation.confirm()) : false),
    // The provider prompts on reload itself, only while something is dirty.
    enableBeforeUnload: false,
  });
  return null;
}
