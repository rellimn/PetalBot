/**
 * A ref for a popover's content that keeps the height it opened with. A search that shortens the
 * list would otherwise let the popover flip to the other side of its trigger while typing.
 */
export function keepOpeningHeight(element: HTMLElement | null): void {
  if (element === null) return;
  // Measured once placed, so the height is the one the popover settled on.
  requestAnimationFrame(() => {
    if (element.isConnected && element.offsetHeight > 0) {
      element.style.minHeight = `${String(element.offsetHeight)}px`;
    }
  });
}
