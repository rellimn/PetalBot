// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { sanitizeMarkup } from '../../src/component/index.ts';

const html = (markup: string) => {
  const { fragment, removed } = sanitizeMarkup(markup, window);
  const box = document.createElement('div');
  box.append(fragment);
  return { html: box.innerHTML, removed };
};

describe('sanitizeMarkup', () => {
  it('keeps the heart, slot braces and presentation animations', () => {
    const result = html(
      '<svg viewBox="0 0 100 90"><defs><clipPath id="h"><path d="M50 85 L10 45 Z"/></clipPath></defs>' +
        '<rect clip-path="url(#h)" class="fill" style="--x:{current}"/>' +
        '<animate attributeName="opacity" values="0;1" dur="1s"/></svg>' +
        '<span class="count" data-x="{goal}">{current} : {goal}</span>',
    );
    for (const kept of [
      'viewBox="0 0 100 90"',
      'clipPath',
      'clip-path="url(#h)"',
      'style="--x:{current}"',
      'data-x="{goal}"',
      '{current} : {goal}',
      '<animate attributeName="opacity"',
    ]) {
      expect(result.html).toContain(kept);
    }
    expect(result.removed).toEqual([]);
  });

  it('drops script vectors', () => {
    const result = html(
      '<img src=x onerror="alert(1)"><svg><animate attributeName="href" to="javascript:alert(1)"/>' +
        '<set attributeName="onload" to="alert(1)"/><a href="javascript:alert(1)">x</a>' +
        '<foreignObject><div>hi</div></foreignObject><image href="javascript:alert(1)"/>' +
        '<image href="https://example.com/a.png"/></svg><style>body{}</style><script>alert(1)</script>' +
        '<iframe src="x"></iframe><form></form><link rel="stylesheet" href="https://x">' +
        '<meta http-equiv="refresh" content="0">',
    );
    expect(result.html).not.toMatch(
      /onerror|javascript|<script|<style|<iframe|<a |foreignobject|<form|<link|<meta|attributename="href"|attributename="onload"/i,
    );
    expect(result.html).toContain('https://example.com/a.png');
    expect(result.removed).toContain('<script>');
    expect(result.removed).toContain('onerror');
  });

  it('checks every URL attribute, not only href and src', () => {
    const result = html(
      '<img srcset="http://x.example/a.png 1x"><video poster="http://x.example/p.png"></video>' +
        '<table background="http://x.example/b.png"></table>',
    );
    expect(result.html).not.toContain('http://');
  });

  it('keeps data:image sources and refuses other data URLs', () => {
    expect(html('<img src="data:image/png;base64,AAA">').html).toContain(
      'src="data:image/png;base64,AAA"',
    );
    expect(html('<img src="data:text/html,x">').html).toBe('<img>');
  });
});
