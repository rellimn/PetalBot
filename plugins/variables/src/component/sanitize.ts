/**
 * Component markup is HTML with inline SVG, cleaned by an allow-list before it is ever shown: no
 * scripts, no event handlers, no frames, forms or links, no `<style>` (CSS has its own field) and
 * only `https:` / `data:image/` / `#` URLs. SVG animations may only animate presentation
 * attributes, so `<animate attributeName="href" to="javascript:...">` can't swap in a script URL.
 */
import DOMPurify, { type DOMPurify as Purifier } from 'dompurify';

export interface Sanitized {
  readonly fragment: DocumentFragment;
  /** What was dropped, e.g. `<script>`, `onerror`. */
  readonly removed: readonly string[];
}

const SMIL = new Set(['animate', 'set', 'animatetransform']);
/** What SVG animations may change. */
const ANIMATABLE = new Set([
  'opacity',
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-opacity',
  'stroke-width',
  'stroke-dasharray',
  'stroke-dashoffset',
  'transform',
  'r',
  'cx',
  'cy',
  'x',
  'y',
  'width',
  'height',
  'd',
  'offset',
  'stop-color',
]);
const URL_ATTRIBUTES = new Set(['href', 'xlink:href', 'src', 'srcset', 'poster', 'background']);
const SAFE_URL = /^(https:|data:image\/|#)/i;

/** `srcset` lists several URLs; every one must be safe. */
const safeUrls = (name: string, value: string) =>
  (name === 'srcset' ? value.split(',') : [value]).every((url) => SAFE_URL.test(url.trim()));

const FORBIDDEN = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'link',
  'base',
  'meta',
  'form',
  'a',
  'foreignObject',
];

interface Instance {
  readonly purify: Purifier;
  /** Filled by the hooks during one sanitize call. */
  readonly dropped: string[];
}

type PurifyWindow = Window & typeof globalThis;

const instances = new WeakMap<PurifyWindow, Instance>();

function instanceFor(window: PurifyWindow): Instance {
  const known = instances.get(window);
  if (known !== undefined) return known;
  const purify = DOMPurify(window);
  const dropped: string[] = [];
  const badAnimations = new WeakSet<Node>();
  purify.addHook('uponSanitizeAttribute', (node, data) => {
    const tag = node.nodeName.toLowerCase();
    if (SMIL.has(tag) && data.attrName === 'attributename') {
      if (!ANIMATABLE.has(data.attrValue.trim().toLowerCase())) badAnimations.add(node);
    }
    if (URL_ATTRIBUTES.has(data.attrName) && !safeUrls(data.attrName, data.attrValue)) {
      data.keepAttr = false;
      dropped.push(`${data.attrName} on <${tag}>`);
    }
  });
  purify.addHook('afterSanitizeAttributes', (node) => {
    const tag = node.nodeName.toLowerCase();
    if (!SMIL.has(tag)) return;
    if (badAnimations.has(node) || !node.hasAttribute('attributeName')) {
      node.parentNode?.removeChild(node);
      dropped.push(`<${tag}>`);
    }
  });
  const instance = { purify, dropped };
  instances.set(window, instance);
  return instance;
}

const IGNORED = new Set(['body', 'html', 'head']);

export function sanitizeMarkup(markup: string, window: PurifyWindow): Sanitized {
  const { purify, dropped } = instanceFor(window);
  dropped.length = 0;
  const fragment = purify.sanitize(markup, {
    RETURN_DOM_FRAGMENT: true,
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    ADD_TAGS: [...SMIL],
    ADD_ATTR: ['attributename', 'values', 'dur', 'repeatcount', 'begin', 'from', 'to', 'keytimes'],
    FORBID_TAGS: FORBIDDEN,
  });
  const removed = purify.removed.flatMap((entry): string[] => {
    if ('attribute' in entry && entry.attribute !== null) return [entry.attribute.name];
    if ('element' in entry) {
      const name = entry.element.nodeName.toLowerCase();
      return IGNORED.has(name) ? [] : [`<${name}>`];
    }
    return [];
  });
  return { fragment, removed: [...new Set([...removed, ...dropped])] };
}
