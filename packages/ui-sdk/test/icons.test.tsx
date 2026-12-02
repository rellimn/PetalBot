import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderIcons } from '../scripts/icons.ts';
import { icons } from '../src/index.ts';
import { makeIcon } from '../src/icons/make-icon.tsx';
import { ICONS } from '../src/icons/manifest.ts';

describe('icons', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'petalbot-icons-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('match the manifest; run `npx -y pnpm@12.10.1 icons` after changing it', async () => {
    const committed = await readFile(
      join(import.meta.dirname, '../src/icons/icons.generated.ts'),
      'utf8',
    );
    expect(committed, 'icons.generated.ts is out of date: run npx -y pnpm@12.10.1 icons').toBe(
      await renderIcons(),
    );
  });

  it('rejects an SVG that is not one path in the Material view box', async () => {
    await writeFile(join(dir, 'add.svg'), '<svg viewBox="0 0 24 24"><path d="M0 0"/></svg>');
    await expect(renderIcons(dir, { Add: 'add' })).rejects.toThrow('add.svg: expected one <path');
  });

  it('rejects an SVG with two paths', async () => {
    await writeFile(
      join(dir, 'add.svg'),
      '<svg viewBox="0 -960 960 960"><path d="M1"/><path d="M2"/></svg>',
    );
    await expect(renderIcons(dir, { Add: 'add' })).rejects.toThrow('add.svg: expected one <path');
  });

  it('rejects a name that is not an identifier in PascalCase', async () => {
    await expect(renderIcons(dir, { 'Arrow-Back': 'arrow_back' })).rejects.toThrow(
      'Arrow-Back: icon names are PascalCase identifiers',
    );
  });

  it('passes a cropped view box through for icons that need a bigger glyph', async () => {
    await writeFile(
      join(dir, 'more_horiz.svg'),
      '<svg viewBox="0 -960 960 960"><path d="M1 1Z"/></svg>',
    );
    const text = await renderIcons(dir, {
      More: { file: 'more_horiz', viewBox: '160 -800 640 640' },
    });
    expect(text).toContain("export const More = makeIcon('More', 'M1 1Z', '160 -800 640 640');");
  });

  it('renders a cropped view box', () => {
    const Icon = makeIcon('More', 'M0 0Z', '160 -800 640 640');
    const { container } = render(<Icon aria-hidden />);
    expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('160 -800 640 640');
  });

  it('names a missing file', async () => {
    await expect(renderIcons(dir, { Nope: 'nope' })).rejects.toThrow('nope.svg not found');
  });

  it('renders a decorative 16 px svg by default', () => {
    const Icon = makeIcon('Add', 'M0 0Z');
    const { container } = render(<Icon aria-hidden />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('data-icon')).toBe('Add');
    expect(svg?.getAttribute('width')).toBe('16');
    expect(svg?.getAttribute('height')).toBe('16');
    expect(svg?.getAttribute('viewBox')).toBe('0 -960 960 960');
    expect(svg?.getAttribute('fill')).toBe('currentColor');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('focusable')).toBe('false');
    expect(svg?.querySelector('path')?.getAttribute('d')).toBe('M0 0Z');
  });

  it('takes a size', () => {
    const Icon = makeIcon('Add', 'M0 0Z');
    const { container } = render(<Icon size={20} />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('20');
    expect(svg?.getAttribute('height')).toBe('20');
  });

  it('exports every manifest name', () => {
    expect(Object.keys(icons).sort()).toEqual(Object.keys(ICONS).sort());
  });
});
