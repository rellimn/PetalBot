import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { DEFAULT_APPEARANCE, useApi, useToast } from '@petalbot/ui-sdk';
import { loadPreferences, patchPreferences, type Preferences } from './endpoints.ts';

export const PREFERENCES_KEY = ['me', 'preferences'] as const;
export const DEFAULT_PREFERENCES: Preferences = {
  ...DEFAULT_APPEARANCE,
  activePreset: null,
  pinned: [],
  openGroups: ['pinned'],
};

export function usePreferences(): Preferences {
  const api = useApi();
  const query = useQuery({
    queryKey: PREFERENCES_KEY,
    // A core from before a field existed leaves it out: its default stands in.
    queryFn: async () => ({ ...DEFAULT_PREFERENCES, ...(await loadPreferences(api)) }),
    // Another open panel may have pinned or toggled something meanwhile.
    refetchOnWindowFocus: true,
  });
  return query.data ?? DEFAULT_PREFERENCES;
}

/** The fields of `next` that differ from `current`. */
function changedFields(current: Preferences, next: Preferences): Partial<Preferences> {
  const before: Record<string, unknown> = { ...current };
  return Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]),
    ),
  );
}

/**
 * Saves preferences optimistically, sending only the changed fields (so two open panels don't
 * undo each other's changes); reverts and shows a toast when saving fails.
 */
export function useSavePreferences(): (next: Preferences) => void {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  // Only the newest save's answer replaces the cache: an older one would undo a newer change.
  const latest = useRef(0);
  const mutation = useMutation({
    mutationFn: ({ patch }: { readonly patch: Partial<Preferences>; readonly seq: number }) =>
      patchPreferences(api, patch),
    onMutate: ({ patch }) => {
      const previous = queryClient.getQueryData<Preferences>(PREFERENCES_KEY);
      queryClient.setQueryData(PREFERENCES_KEY, { ...(previous ?? DEFAULT_PREFERENCES), ...patch });
      return { previous };
    },
    onError: (error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(PREFERENCES_KEY, context.previous);
      toast({
        title: 'Saving your preferences failed',
        description: error.message,
        tone: 'danger',
      });
    },
    onSuccess: (saved, { seq }) => {
      if (seq === latest.current) queryClient.setQueryData(PREFERENCES_KEY, saved);
    },
  });
  return (next) => {
    const current = queryClient.getQueryData<Preferences>(PREFERENCES_KEY) ?? DEFAULT_PREFERENCES;
    const patch = changedFields(current, next);
    if (Object.keys(patch).length === 0) return;
    latest.current += 1;
    mutation.mutate({ patch, seq: latest.current });
  };
}
