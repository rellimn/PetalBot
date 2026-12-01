import { describe, expect, it } from 'vitest';
import { unknownTokens } from '../../src/component/tokens.ts';

describe('unknownTokens', () => {
  it('unknownTokens finds --theme-glwo and ignores known and --other vars', () => {
    const css = `
      .a { color: var(--theme-accent); background: var(--theme-glwo); }
      .b { --value: 3; width: var(--other); border-color: var(--theme-glwo, red); }
      .c { color: var(--theme-heart-pink); }
    `;
    expect(unknownTokens(css, new Set(['accent']))).toEqual(['glwo', 'heart-pink']);
    expect(unknownTokens(css, new Set(['accent', 'glwo', 'heart-pink']))).toEqual([]);
  });
});
