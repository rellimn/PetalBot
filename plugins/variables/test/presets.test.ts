import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Look, type Style } from '../src/contract.ts';
import {
  COUNTER_CSS,
  PRESETS,
  effectiveLook,
  presetOf,
  resolveStyle,
  savedIdOf,
} from '../src/presets.ts';

const look = (name: string) => Look.parse({ name });
const counter = PRESETS[0]?.style;

describe('presets', () => {
  it('ships the Counter preset with one Normal look that follows the theme', () => {
    expect(PRESETS.map((preset) => preset.name)).toEqual(['Counter']);
    const [normal] = counter?.looks ?? [];
    expect(normal).toMatchObject({
      name: 'Normal',
      font: '',
      size: null,
      color: '',
      backdrop: '',
      radius: null,
      image: '',
    });
    expect(normal?.css).toContain(".pb-display[data-state='entering']");
    expect(normal?.css).toContain(".pb-display[data-state='leaving']");
    expect(normal?.css).toContain('[data-changed]');
    expect(counter?.defaultLook).toBe('Normal');
  });

  it('reads style refs', () => {
    expect(presetOf('preset:counter')?.name).toBe('Counter');
    expect(presetOf('preset:gone')).toBeUndefined();
    expect(presetOf('custom')).toBeUndefined();
    expect(savedIdOf('style:s1')).toBe('s1');
    expect(savedIdOf('preset:counter')).toBeUndefined();
  });

  it('resolves custom, preset, saved and missing styles', () => {
    const own = { looks: [look('Mine')], defaultLook: 'Mine' };
    const saved: Record<string, Style> = { s1: { looks: [look('Shared')], defaultLook: 'Shared' } };
    expect(resolveStyle({ style: 'custom', ...own }, saved)).toEqual(own);
    expect(resolveStyle({ style: 'preset:counter', ...own }, saved)).toEqual(counter);
    expect(resolveStyle({ style: 'style:s1', ...own }, saved)).toEqual(saved.s1);
    expect(resolveStyle({ style: 'style:gone', ...own }, saved)).toEqual(counter);
    expect(resolveStyle({ style: 'preset:gone', ...own }, saved)).toEqual(counter);
  });

  it('picks the wanted, the default or the first look', () => {
    const style = { looks: [look('A'), look('B')], defaultLook: 'B' };
    expect(effectiveLook(style, 'A').name).toBe('A');
    expect(effectiveLook(style, 'X').name).toBe('B');
    expect(effectiveLook(style, undefined).name).toBe('B');
    expect(effectiveLook({ ...style, defaultLook: 'Z' }, undefined).name).toBe('A');
  });

  it('styles the Counter preset and the display with stream theme tokens only', () => {
    expect(COUNTER_CSS).not.toMatch(/--pb-/);
    expect(COUNTER_CSS).toContain('var(--theme-surface)');
    const base = readFileSync(
      new URL('../src/overlays/display.module.css', import.meta.url),
      'utf8',
    );
    expect(base).not.toMatch(/--pb-/);
    expect(base).toContain('var(--theme-size-xl)');
  });
});
