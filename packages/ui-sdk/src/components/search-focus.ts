import type { MouseEvent } from 'react';

/**
 * Keeps the focus in a picker's search box when a row (not a button in it) is pressed, so the
 * keyboard goes on working after a click.
 */
export function keepSearchFocus(event: MouseEvent): void {
  if (!(event.target instanceof Element) || event.target.closest('button') === null) {
    event.preventDefault();
  }
}
