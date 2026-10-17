/**
 * How a button answers a press. Every button dips slightly while held (CSS). `bounce` adds a
 * springy release for repeated, additive quick actions whose result shows a moment later.
 */
export type ButtonFeedback = 'subtle' | 'bounce';

const BOUNCE: Keyframe[] = [
  { transform: 'scale(1)' },
  { transform: 'scale(0.9)', offset: 0.3 },
  { transform: 'scale(1.06)', offset: 0.65 },
  { transform: 'scale(1)' },
];
const BOUNCE_TIMING: KeyframeAnimationOptions = { duration: 280, easing: 'ease-out' };

function reducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Plays the bounce from the start, also when the last one is still running. */
export function playBounce(element: HTMLElement): void {
  if (typeof element.animate !== 'function' || reducedMotion()) return;
  for (const animation of element.getAnimations()) animation.cancel();
  element.animate(BOUNCE, BOUNCE_TIMING);
}
