/**
 * A component in the page: a host element whose shadow root holds the rendered component. Used by
 * the display overlay and the editor's preview, so both draw exactly the same way.
 */
import { useLayoutEffect, useRef } from 'react';
import { ComponentView, type RootState } from './renderer.ts';
import type { Slot, SlotValues } from './schema.ts';

export interface ComponentFrameProps {
  readonly markup: string;
  readonly css: string;
  readonly slots: readonly Slot[];
  readonly values: SlotValues;
  readonly state: RootState;
  /** Gets the `.pb-root` element after each build of the component. */
  readonly onRoot?: (root: HTMLElement) => void;
  readonly className?: string;
}

export function ComponentFrame({
  markup,
  css,
  slots,
  values,
  state,
  onRoot,
  className,
}: ComponentFrameProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<ComponentView | null>(null);
  const viewOf = () => {
    if (view.current === null && host.current !== null) {
      view.current = new ComponentView(host.current);
    }
    return view.current;
  };

  // Declared in this order so a new component gets its values and state in the same commit.
  useLayoutEffect(() => {
    const current = viewOf();
    if (current === null) return;
    current.setComponent(markup, css, slots);
    onRoot?.(current.root);
    // onRoot is a callback, not an input: a new function must not rebuild the component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markup, css, slots]);
  useLayoutEffect(() => {
    viewOf()?.setValues(values);
  }, [markup, css, slots, values]);
  useLayoutEffect(() => {
    viewOf()?.setState(state);
  }, [markup, css, slots, state]);

  return <div ref={host} className={className} data-testid="component-frame" />;
}
