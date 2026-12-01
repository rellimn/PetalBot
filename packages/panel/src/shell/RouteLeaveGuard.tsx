import { useBlocker } from '@tanstack/react-router';
import { useLeaveConfirmation } from '@petalbot/ui-sdk/host';

/**
 * Asks before a navigation discards unsaved changes registered with `useUnsavedChanges`.
 * `onStay` runs when the user keeps editing (the drawer that started it has closed meanwhile).
 */
export function RouteLeaveGuard({ onStay }: { readonly onStay?: () => void }) {
  const confirmation = useLeaveConfirmation();
  useBlocker({
    shouldBlockFn: async () => {
      if (!confirmation.anyDirty()) return false;
      const leave = await confirmation.confirm();
      if (!leave) onStay?.();
      return !leave;
    },
    // The provider prompts on reload itself, only while something is dirty.
    enableBeforeUnload: false,
  });
  return null;
}
