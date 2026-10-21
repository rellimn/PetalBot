import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('counter overlay CSS', () => {
  it('uses stream theme tokens only', () => {
    const css = readFileSync(
      new URL('../src/overlays/display.module.css', import.meta.url),
      'utf8',
    );
    expect(css).not.toMatch(/--pb-/);
    expect(css).toContain('var(--theme-surface)');
  });
});
