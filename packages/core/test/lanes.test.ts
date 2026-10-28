import { describe, expect, it } from 'vitest';
import { Lanes } from '../src/lanes.ts';

/** A promise with its resolve, to hold a task open. */
function gate() {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

const settle = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

describe('Lanes', () => {
  it('runs one lane in order', async () => {
    const lanes = new Lanes({ max: 8 });
    const order: string[] = [];
    const first = gate();
    lanes.run('a', async () => {
      await first.promise;
      order.push('a1');
    });
    lanes.run('a', () => {
      order.push('a2');
      return Promise.resolve();
    });
    await settle();
    expect(order).toEqual([]);
    first.open();
    await settle();
    expect(order).toEqual(['a1', 'a2']);
  });

  it('runs different lanes side by side', async () => {
    const lanes = new Lanes({ max: 8 });
    const order: string[] = [];
    const held = gate();
    lanes.run('a', async () => {
      await held.promise;
      order.push('a');
    });
    lanes.run('b', () => {
      order.push('b');
      return Promise.resolve();
    });
    await settle();
    expect(order).toEqual(['b']);
    held.open();
    await settle();
    expect(order).toEqual(['b', 'a']);
  });

  it('caps at max and queues the rest', async () => {
    const lanes = new Lanes({ max: 8 });
    const gates = Array.from({ length: 8 }, gate);
    const started: number[] = [];
    for (const [index, held] of gates.entries()) {
      lanes.run(`lane${String(index)}`, async () => {
        started.push(index);
        await held.promise;
      });
    }
    lanes.run('ninth', () => {
      started.push(8);
      return Promise.resolve();
    });
    await settle();
    expect(started).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    gates[3]?.open();
    await settle();
    expect(started).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('keeps a lane going after a throw', async () => {
    const errors: unknown[] = [];
    const lanes = new Lanes({ max: 8, onError: (error) => errors.push(error) });
    const order: string[] = [];
    lanes.run('a', () => Promise.reject(new Error('boom')));
    lanes.run('a', () => {
      order.push('after');
      return Promise.resolve();
    });
    await settle();
    expect(order).toEqual(['after']);
    expect(errors).toHaveLength(1);
  });
});
