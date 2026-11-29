import { createContext, use, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** The element of the page header that takes the page's actions; null while it mounts. */
const SlotContext = createContext<HTMLElement | null>(null);

/** Host only: gives the pages below `element` as the place for their header actions. */
export function PageActionsSlot({
  element,
  children,
}: {
  readonly element: HTMLElement | null;
  readonly children: ReactNode;
}) {
  return <SlotContext value={element}>{children}</SlotContext>;
}

/**
 * The page's own actions ("New quote", a "..." menu), shown in the panel's page header next to
 * the title. Renders nothing outside a panel page.
 */
export function PageActions({ children }: { readonly children: ReactNode }) {
  const slot = use(SlotContext);
  return slot === null ? null : createPortal(children, slot);
}
