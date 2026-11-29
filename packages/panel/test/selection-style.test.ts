import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// happy-dom replaces the global URL, which fs does not accept.
const flows = readFileSync(join(import.meta.dirname, '../src/flows/flows.module.css'), 'utf8');

function rule(selector: string): string {
  const start = flows.lastIndexOf(`${selector} {`);
  expect(start, `missing rule ${selector}`).toBeGreaterThanOrEqual(0);
  return flows.slice(start, flows.indexOf('}', start));
}

describe('run list selection', () => {
  it('follows the shared selection style: no fill until hovered or current', () => {
    expect(rule('.runItem')).toContain('background: transparent;');
    expect(rule(".runItem:hover,\n.runItem[aria-current='page']")).toContain(
      'background: var(--pb-surface-2);',
    );
    expect(rule(".runItem[aria-current='page']")).toContain(
      'box-shadow: inset 3px 0 0 var(--pb-accent);',
    );
  });
});
