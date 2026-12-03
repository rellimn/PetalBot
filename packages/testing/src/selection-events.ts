/**
 * happy-dom fires `selectionchange` synchronously while a selection is set; browsers fire it a
 * moment later. CodeMirror (the pill field) reads such an event as a new edit in the middle of
 * its own update and throws, so its listeners run a microtask later, as in a browser.
 */
export function deferSelectionEvents(): void {
  if (typeof document === 'undefined') return;
  // The prototype that owns addEventListener on the document's chain (happy-dom's document is
  // not an instance of the global `Document`).
  let owner: object | null = document;
  while (owner !== null && !Object.hasOwn(owner, 'addEventListener')) {
    owner = Object.getPrototypeOf(owner) as object | null;
  }
  if (owner === null) return;
  const target = owner as EventTarget & { petalbotDeferred?: true };
  if (target.petalbotDeferred) return;
  target.petalbotDeferred = true;
  const wrappers = new WeakMap<EventListenerOrEventListenerObject, EventListener>();
  // Called with the target as `this` below.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const add = target.addEventListener;
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const remove = target.removeEventListener;
  target.addEventListener = function (
    this: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (type !== 'selectionchange' || listener === null) {
      add.call(this, type, listener, options);
      return;
    }
    let wrapper = wrappers.get(listener);
    if (wrapper === undefined) {
      wrapper = (event) => {
        queueMicrotask(() => {
          if (typeof listener === 'function') listener.call(this, event);
          else listener.handleEvent(event);
        });
      };
      wrappers.set(listener, wrapper);
    }
    add.call(this, type, wrapper, options);
  };
  target.removeEventListener = function (
    this: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ) {
    const wrapper = listener === null ? undefined : wrappers.get(listener);
    remove.call(this, type, wrapper ?? listener, options);
  };
}
