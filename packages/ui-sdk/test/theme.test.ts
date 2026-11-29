import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COLOR_TOKENS,
  DARK_SCHEMES,
  DENSITY_TOKENS,
  LIGHT_SCHEMES,
} from '../src/theme/appearance.ts';

// happy-dom replaces the global URL, which fs does not accept.
const read = (file: string): string =>
  readFileSync(join(import.meta.dirname, '../src/theme', file), 'utf8');
const css = read('theme.css');

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `missing block ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('}', start));
}

const hex = (body: string, token: string): string => {
  const match = new RegExp(`${token}:\\s*(#[0-9a-f]{6})`, 'i').exec(body);
  expect(match, `${token} is a #rrggbb colour`).not.toBeNull();
  return match?.[1] ?? '#000000';
};

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(color: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((index) => {
    const channel = parseInt(color.slice(index, index + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

describe('theme.css', () => {
  it('defines only rose and light', () => {
    expect([...DARK_SCHEMES, ...LIGHT_SCHEMES].map((scheme) => scheme.id)).toEqual([
      'rose',
      'light',
    ]);
    expect(css).not.toMatch(/data-scheme='(lavender|spring-leaf|peach-blossom|dark-gray|cream)'/);
  });

  it('uses plain colours for every accent token', () => {
    for (const { id } of [...DARK_SCHEMES, ...LIGHT_SCHEMES]) {
      const body = block(`:root[data-scheme='${id}']`);
      expect(body, id).not.toContain('gradient(');
      for (const token of ['--pb-accent', '--pb-accent-text', '--pb-brand', '--pb-focus-ring']) {
        hex(body, token);
      }
    }
  });

  it('keeps text readable on shell, page and surface', () => {
    for (const { id } of [...DARK_SCHEMES, ...LIGHT_SCHEMES]) {
      const body = block(`:root[data-scheme='${id}']`);
      for (const text of ['--pb-text', '--pb-text-muted']) {
        for (const ground of ['--pb-surface-1', '--pb-bg', '--pb-surface-2']) {
          expect(
            contrast(hex(body, text), hex(body, ground)),
            `${id}: ${text} on ${ground}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('keeps status, accent text and focus readable on every tone', () => {
    for (const { id } of [...DARK_SCHEMES, ...LIGHT_SCHEMES]) {
      const body = block(`:root[data-scheme='${id}']`);
      const grounds = ['--pb-surface-1', '--pb-bg', '--pb-surface-2', '--pb-raised'];
      for (const text of ['--pb-success', '--pb-warning', '--pb-danger', '--pb-accent-text']) {
        for (const ground of grounds) {
          expect(
            contrast(hex(body, text), hex(body, ground)),
            `${id}: ${text} on ${ground}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      for (const ground of grounds) {
        expect(
          contrast(hex(body, '--pb-focus-ring'), hex(body, ground)),
          `${id}: focus ring on ${ground}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('has square corners', () => {
    const root = block(':root');
    for (const token of ['--pb-radius-sm', '--pb-radius-md', '--pb-radius-lg']) {
      expect(root, token).toMatch(new RegExp(`${token}: 0;`));
    }
  });

  it('defines every color token in every scheme', () => {
    for (const { id } of [...DARK_SCHEMES, ...LIGHT_SCHEMES]) {
      const body = block(`:root[data-scheme='${id}']`);
      for (const token of COLOR_TOKENS) expect(body, `${id} ${token}`).toContain(`${token}:`);
      expect(body).toContain(
        `color-scheme: ${DARK_SCHEMES.some((s) => s.id === id) ? 'dark' : 'light'}`,
      );
    }
  });

  it('defines every density token for both densities and Rose as the default', () => {
    const comfortable = block(':root');
    const compact = block(":root[data-density='compact']");
    for (const token of DENSITY_TOKENS) {
      expect(comfortable, token).toContain(`${token}:`);
      expect(compact, token).toContain(`${token}:`);
    }
    expect(css).toContain(":root,\n:root[data-scheme='rose'] {");
  });

  it('uses Figtree for text and the wordmark', () => {
    const root = block(':root');
    expect(root).toMatch(/--pb-font-family:\s*'Figtree Variable'/);
    expect(root).toMatch(/--pb-font-family-display:\s*'Figtree Variable'/);
    expect(css).toContain("@import './panel-fonts.css';");
    expect(css).not.toContain("@import './fonts.css';");
  });
});

describe('fonts', () => {
  it('keeps Nunito for overlays and adds Figtree', () => {
    const overlay = read('fonts.css');
    expect(overlay).toContain("font-family: 'Nunito Sans Variable'");
    expect(overlay).toContain("@import './panel-fonts.css';");
    const panel = read('panel-fonts.css');
    expect(panel).toContain("font-family: 'Figtree Variable'");
    expect(panel).toContain('@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2');
    expect(panel).toContain(
      '@fontsource-variable/figtree/files/figtree-latin-ext-wght-normal.woff2',
    );
  });

  it('lowers Figtree by 6.7% of an em so text centres beside icons', () => {
    const panel = read('panel-fonts.css');
    // Figtree's own ascent/descent are 95% / 25%; the total stays 120%.
    expect(panel.match(/ascent-override: 101.7%;/g)).toHaveLength(2);
    expect(panel.match(/descent-override: 18.3%;/g)).toHaveLength(2);
    expect(panel.match(/line-gap-override: 0%;/g)).toHaveLength(2);
  });
});
