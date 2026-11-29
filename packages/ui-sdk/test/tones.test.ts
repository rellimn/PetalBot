import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// happy-dom replaces the global URL, which fs does not accept.
const read = (file: string): string =>
  readFileSync(join(import.meta.dirname, '../src/components', file), 'utf8');

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `missing rule ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('}', start));
}

describe('controls on the page tone', () => {
  it('fills secondary buttons, ghost hovers and off switches with the raised tone', () => {
    const button = read('Button.module.css');
    expect(rule(button, '.button')).toContain('background: var(--pb-raised);');
    expect(rule(button, ".button[data-variant='ghost']:hover:not(:disabled)")).toContain(
      'background: var(--pb-raised);',
    );
    expect(rule(read('Switch.module.css'), '.root')).toContain('background: var(--pb-raised);');
  });
});
