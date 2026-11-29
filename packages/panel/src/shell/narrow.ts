import { useSyncExternalStore } from 'react';

/** The phone layout's breakpoint: the sidebar becomes a drawer (same as the CSS). */
const NARROW = '(max-width: 720px)';

const query = (): MediaQueryList | undefined =>
  typeof window.matchMedia === 'function' ? window.matchMedia(NARROW) : undefined;

function subscribe(onChange: () => void): () => void {
  const list = query();
  list?.addEventListener('change', onChange);
  return () => {
    list?.removeEventListener('change', onChange);
  };
}

/** Whether the panel shows its phone layout (the sidebar is a drawer). */
export function useNarrow(): boolean {
  return useSyncExternalStore(subscribe, () => query()?.matches ?? false);
}
