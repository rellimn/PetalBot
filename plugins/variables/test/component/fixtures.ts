import type { ComponentBody, Slot } from '../../src/component/index.ts';

export const current: Slot = { id: 'c', name: 'current', type: 'number', sample: '7' };
export const goal: Slot = { id: 'g', name: 'goal', type: 'number', sample: '10' };
export const hint: Slot = { id: 'h', name: 'hint', type: 'text', sample: 'Daily subs' };

/** The daily sub goal: "current : goal" with a hint, and a mode once the goal is reached. */
export const subGoal: ComponentBody = {
  markup: '<span class="count">{current} : {goal}</span><p>{hint}</p>',
  css: '.count { font-weight: bold; }',
  slots: [current, goal, hint],
  modes: [
    { name: 'normal', when: [] },
    { name: 'reached', when: [{ slot: 'c', op: 'atLeast', right: { slot: 'g' } }] },
    { name: 'hype', when: [] },
  ],
  defaultMode: 'normal',
};
