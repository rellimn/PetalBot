// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ComponentView } from '../../src/component/index.ts';
import { subGoal } from './fixtures.ts';

const MARKUP =
  '<div class="heart"><span class="count">{current} : {goal}</span><p title="{hint}">{hint}</p></div>';

function mount(markup = MARKUP) {
  const host = document.createElement('div');
  document.body.append(host);
  const view = new ComponentView(host);
  view.setComponent(markup, subGoal.css, subGoal.slots);
  const shadow = host.shadowRoot;
  if (shadow === null) throw new Error('no shadow root');
  return { view, shadow };
}

describe('ComponentView', () => {
  it('renders slots as text and custom properties', () => {
    const { view, shadow } = mount();
    view.setValues({ current: 7, goal: 10, hint: '<b>x</b>' });
    expect(shadow.querySelector('.count')?.textContent).toBe('7 : 10');
    const hint = shadow.querySelector('p');
    expect(hint?.textContent).toBe('<b>x</b>');
    expect(hint?.getAttribute('title')).toBe('<b>x</b>');
    expect(shadow.querySelector('b')).toBeNull();
    expect(view.root.style.getPropertyValue('--current')).toBe('7');
    expect(view.root.style.getPropertyValue('--goal')).toBe('10');
    expect(shadow.querySelector('style')?.textContent).toBe(subGoal.css);
  });

  it('updates values in place', () => {
    const { view, shadow } = mount();
    view.setValues({ current: 7, goal: 10, hint: 'h' });
    const count = shadow.querySelector('.count');
    view.setValues({ current: 8, goal: 10, hint: 'h' });
    expect(shadow.querySelector('.count')).toBe(count);
    expect(count?.textContent).toBe('8 : 10');
    expect(view.root.style.getPropertyValue('--current')).toBe('8');
  });

  it('sets the root state', () => {
    const { view } = mount();
    view.setState({ mode: 'reached', state: 'shown', changed: ['current'] });
    expect(view.root.classList.contains('pb-root')).toBe(true);
    expect(view.root.dataset.mode).toBe('reached');
    expect(view.root.dataset.state).toBe('shown');
    expect(view.root.dataset.changed).toBe('current');
    view.setState({ mode: 'reached', state: 'shown', changed: [] });
    expect(view.root.hasAttribute('data-changed')).toBe(false);
  });

  it('never fills srcset, poster or background from a slot', () => {
    const { view, shadow } = mount(
      '<img srcset="https://{hint} 1x"><video poster="https://{hint}"></video>',
    );
    view.setValues({ hint: 'evil.example/a.png' });
    expect(shadow.querySelector('img')?.getAttribute('srcset') ?? '').not.toContain('evil');
    expect(shadow.querySelector('video')?.getAttribute('poster') ?? '').not.toContain('evil');
  });

  it('never fills href or src from a slot', () => {
    const { view, shadow } = mount('<img class="a" src="{hint}"><svg><image href="{hint}"/></svg>');
    view.setValues({ hint: 'https://example.com/a.png' });
    expect(shadow.querySelector('img')?.getAttribute('src') ?? null).not.toBe(
      'https://example.com/a.png',
    );
    expect(shadow.querySelector('image')?.getAttribute('href') ?? null).not.toBe(
      'https://example.com/a.png',
    );
  });
});
