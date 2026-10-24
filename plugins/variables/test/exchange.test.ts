import { describe, expect, it } from 'vitest';
import { exportFile, parseExportFile } from '../src/panel/exchange.ts';
import { subGoal } from './component/fixtures.ts';

const component = { ...subGoal, name: 'Sub goal' };

describe('component files', () => {
  it('round-trips a component', () => {
    const file = exportFile(component);
    expect(file.name).toBe('Sub goal.petalbot-component.json');
    expect(parseExportFile(file.text)).toEqual({ ok: true, component });
  });

  it('refuses a file that is not a component', () => {
    expect(parseExportFile('{"x":1}')).toEqual({
      ok: false,
      error: 'This file is not a PetalBot component.',
    });
    expect(parseExportFile('nope')).toEqual({ ok: false, error: 'This file is not valid JSON.' });
  });
});
