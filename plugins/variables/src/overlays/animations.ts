/**
 * Resolves when the element's running CSS animations and transitions (also of its children) have
 * finished, or after `capMs`, whichever comes first: a broken animation can't keep an overlay on
 * stream. Resolves at once when nothing runs or the browser lacks `getAnimations`.
 */
export function waitForAnimations(element: Element, capMs: number): Promise<void> {
  const running =
    typeof element.getAnimations === 'function' ? element.getAnimations({ subtree: true }) : [];
  if (running.length === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, capMs);
    void Promise.allSettled(running.map((animation) => animation.finished)).then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
