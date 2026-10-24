// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ComponentFrame, type RootState } from '../../src/component/index.ts';
import { subGoal } from './fixtures.ts';

const state: RootState = { mode: 'normal', state: 'shown', changed: [] };

describe('ComponentFrame', () => {
  it('rebuilds on a new markup and keeps nodes on new values', () => {
    const onRoot = vi.fn();
    const props = { css: '', slots: subGoal.slots, state, onRoot };
    const view = render(
      <ComponentFrame {...props} markup={subGoal.markup} values={{ current: 1, goal: 2 }} />,
    );
    const shadow = () => {
      const root = view.container.firstElementChild?.shadowRoot;
      if (root == null) throw new Error('no shadow root');
      return root;
    };
    const count = shadow().querySelector('.count');
    expect(count?.textContent).toBe('1 : 2');
    view.rerender(
      <ComponentFrame {...props} markup={subGoal.markup} values={{ current: 2, goal: 2 }} />,
    );
    expect(shadow().querySelector('.count')).toBe(count);
    expect(count?.textContent).toBe('2 : 2');
    expect(onRoot).toHaveBeenCalledTimes(1);
    view.rerender(<ComponentFrame {...props} markup="<i>{goal}</i>" values={{ goal: 2 }} />);
    expect(shadow().querySelector('i')?.textContent).toBe('2');
    expect(shadow().querySelector('.count')).toBeNull();
    expect(onRoot).toHaveBeenCalledTimes(2);
    expect(shadow().querySelector('.pb-root')?.getAttribute('data-mode')).toBe('normal');
  });
});
