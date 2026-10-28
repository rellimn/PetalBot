/**
 * Runs tasks side by side, one lane at a time: tasks in the same lane run in order, different
 * lanes in parallel, at most `max` at once; the rest wait in arrival order.
 */
export class Lanes {
  readonly #max: number;
  readonly #onError: (error: unknown) => void;
  /** Lanes with a running task, each with the tasks waiting behind it. */
  readonly #busy = new Map<string, (() => Promise<void>)[]>();
  /** Lanes that may start, in arrival order, waiting for a free slot. */
  readonly #ready: { readonly lane: string; readonly task: () => Promise<void> }[] = [];
  #running = 0;

  constructor(options: { readonly max: number; readonly onError?: (error: unknown) => void }) {
    this.#max = options.max;
    this.#onError = options.onError ?? (() => undefined);
  }

  run(lane: string, task: () => Promise<void>): void {
    const waiting = this.#busy.get(lane);
    if (waiting !== undefined) {
      waiting.push(task);
      return;
    }
    this.#busy.set(lane, []);
    this.#ready.push({ lane, task });
    this.#pump();
  }

  #pump(): void {
    while (this.#running < this.#max) {
      const next = this.#ready.shift();
      if (next === undefined) return;
      this.#running += 1;
      void this.#start(next.lane, next.task);
    }
  }

  async #start(lane: string, task: () => Promise<void>): Promise<void> {
    try {
      await task();
    } catch (error) {
      this.#onError(error);
    }
    this.#running -= 1;
    const following = this.#busy.get(lane)?.shift();
    if (following === undefined) this.#busy.delete(lane);
    else this.#ready.push({ lane, task: following });
    this.#pump();
  }
}
