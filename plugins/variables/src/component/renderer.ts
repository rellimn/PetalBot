/**
 * Draws a component into a shadow root: `<style>` with its CSS and `<div class="pb-root">` with
 * its sanitized markup. Values only change the bound text nodes and attributes and the root's
 * `--<slot>` properties, so the same DOM nodes stay and CSS transitions run.
 */
import { parseTemplate, renderTemplate, type Template } from '@petalbot/flows';
import { sanitizeMarkup } from './sanitize.ts';
import type { Slot, SlotValues } from './schema.ts';
import { numberProperties } from './slots.ts';

export interface RootState {
  readonly mode: string;
  readonly state: 'entering' | 'shown' | 'leaving';
  /** Slot names whose value just changed. */
  readonly changed: readonly string[];
}

type Binding =
  | { readonly node: Text; readonly template: Template }
  | { readonly element: Element; readonly name: string; readonly template: Template };

/** Slot values never become URLs. */
const NOT_BOUND = new Set(['href', 'src', 'xlink:href', 'srcset', 'poster', 'background']);

function templateOf(text: string): Template | undefined {
  if (!text.includes('{') && !text.includes('}')) return undefined;
  const parsed = parseTemplate(text);
  return parsed.ok ? parsed.template : undefined;
}

export class ComponentView {
  readonly #shadow: ShadowRoot;
  readonly #style: HTMLStyleElement;
  #root: HTMLDivElement;
  #bindings: Binding[] = [];
  #slots: readonly Slot[] = [];
  #properties: readonly string[] = [];

  constructor(host: HTMLElement) {
    this.#shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    const document = host.ownerDocument;
    this.#style = document.createElement('style');
    this.#root = document.createElement('div');
    this.#root.className = 'pb-root';
    this.#shadow.replaceChildren(this.#style, this.#root);
  }

  /** The `.pb-root` element; a new one after each `setComponent`. */
  get root(): HTMLElement {
    return this.#root;
  }

  setComponent(markup: string, css: string, slots: readonly Slot[]): void {
    const document = this.#shadow.ownerDocument;
    const window = document.defaultView;
    if (window === null) return;
    const { fragment } = sanitizeMarkup(markup, window);
    const bindings: Binding[] = [];
    const walker = document.createTreeWalker(
      fragment,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    );
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (node instanceof window.Text) {
        const template = templateOf(node.data);
        if (template !== undefined) bindings.push({ node, template });
        continue;
      }
      if (!(node instanceof window.Element)) continue;
      for (const attribute of [...node.attributes]) {
        if (NOT_BOUND.has(attribute.name.toLowerCase())) continue;
        const template = templateOf(attribute.value);
        if (template !== undefined)
          bindings.push({ element: node, name: attribute.name, template });
      }
    }
    const root = document.createElement('div');
    root.className = 'pb-root';
    for (const [name, value] of Object.entries(this.#root.dataset)) {
      if (value !== undefined) root.dataset[name] = value;
    }
    root.append(fragment);
    this.#style.textContent = css;
    this.#root.replaceWith(root);
    this.#root = root;
    this.#bindings = bindings;
    this.#slots = slots;
    this.#properties = [];
  }

  setValues(values: SlotValues): void {
    const text = (template: Template) =>
      renderTemplate(template, (expr) => {
        const value = values[expr.path[0] ?? ''];
        return value === undefined ? { ok: false, missing: true } : { ok: true, value };
      }).text;
    for (const binding of this.#bindings) {
      if ('node' in binding) binding.node.data = text(binding.template);
      else binding.element.setAttribute(binding.name, text(binding.template));
    }
    const properties = numberProperties(this.#slots, values);
    for (const name of this.#properties) {
      if (!Object.hasOwn(properties, name)) this.#root.style.removeProperty(`--${name}`);
    }
    for (const [name, value] of Object.entries(properties)) {
      this.#root.style.setProperty(`--${name}`, value);
    }
    this.#properties = Object.keys(properties);
  }

  setState({ mode, state, changed }: RootState): void {
    this.#root.dataset.mode = mode;
    this.#root.dataset.state = state;
    if (changed.length === 0) delete this.#root.dataset.changed;
    else this.#root.dataset.changed = changed.join(' ');
  }
}
