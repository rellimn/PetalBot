import { afterEach, describe, expect, it, vi } from 'vitest';
import { chainType, formatsFor, formatValue } from '../src/formats.ts';
import { templateWithIds, templateWithNames } from '../src/template-names.ts';
import {
  appendFormat,
  closingBrace,
  expressionsOf,
  parseExpr,
  parseTemplate,
  printExpr,
  printTemplate,
  renderTemplate,
  type Expr,
  type Resolved,
  type Template,
} from '../src/template.ts';

function parsed(text: string): Template {
  const result = parseTemplate(text);
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('; '));
  return result.template;
}

const lit = (value: string | number) => ({ kind: 'literal' as const, value });

/** Renders with values looked up by the printed path (`user.displayName`). */
function render(text: string, values: Record<string, unknown> = {}, failing: string[] = []) {
  return renderTemplate(parsed(text), (expr): Resolved => {
    const key = expr.path.join('.');
    if (failing.includes(key)) return { ok: false, error: `${key} failed` };
    return Object.hasOwn(values, key)
      ? { ok: true, value: values[key] }
      : { ok: false, missing: true };
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('parseTemplate', () => {
  it('splits text and values', () => {
    expect(parsed('Hi {user.displayName}!').parts).toEqual([
      'Hi ',
      { kind: 'path', path: ['user', 'displayName'], args: {}, formats: [] },
      '!',
    ]);
  });

  it('reads step names with spaces up to the next dot', () => {
    const [expr] = parsed('{steps.Charge redeemer.newBalance}').parts;
    expect(expr).toMatchObject({ path: ['steps', 'Charge redeemer', 'newBalance'] });
  });

  it('reads ids, arguments, fallbacks and formats', () => {
    expect(parsed('{steps.#k3f9.newBalance}').parts[0]).toMatchObject({
      path: ['steps', '#k3f9', 'newBalance'],
    });
    expect(parsed('{currency.balance viewer=raid.from}').parts[0]).toEqual({
      kind: 'path',
      path: ['currency', 'balance'],
      args: { viewer: { kind: 'path', path: ['raid', 'from'], args: {}, formats: [] } },
      formats: [],
    });
    expect(parsed("{counter.get.value counter='main'}").parts[0]).toMatchObject({
      args: { counter: { kind: 'literal', value: 'main' } },
    });
    expect(parsed("{reward.input ?? 'nothing'}").parts[0]).toMatchObject({
      fallback: { kind: 'literal', value: 'nothing' },
    });
    expect(parsed("{hugs | plural 'hug' 'hugs'}").parts[0]).toMatchObject({
      formats: [
        {
          name: 'plural',
          args: [
            { kind: 'literal', value: 'hug' },
            { kind: 'literal', value: 'hugs' },
          ],
        },
      ],
    });
  });

  it('reads variable ids (ULIDs)', () => {
    expect(parsed('{vars.#01JCCCCCCCCCCCCCCCCCCCCCCC}').parts[0]).toMatchObject({
      path: ['vars', '#01JCCCCCCCCCCCCCCCCCCCCCCC'],
    });
  });

  it('reads functions', () => {
    expect(parsed('{random 1 100}').parts[0]).toEqual({
      kind: 'call',
      fn: 'random',
      args: [
        { kind: 'literal', value: 1 },
        { kind: 'literal', value: 100 },
      ],
      formats: [],
    });
  });

  it('reports errors with their position', () => {
    const unclosed = parseTemplate('Hi {user');
    expect(unclosed).toMatchObject({ ok: false, errors: [{ start: 3 }] });
    const format = parseTemplate('{user | nope}');
    expect(format.ok).toBe(false);
    if (!format.ok) expect(format.errors[0]?.message).toMatch(/Unknown format "nope"/);
    expect(parseTemplate('{}').ok).toBe(false);
    expect(parseTemplate("{x ?? 'a}").ok).toBe(false);
  });

  it('prints what it parsed', () => {
    for (const text of [
      'Hi {user.displayName}!',
      '{{literal}} braces',
      "{reward.input ?? 'nothing'}",
      '{timer.remaining | duration}',
      "{hugs | plural 'hug' 'hugs'}",
      '{random 1 100}',
      "{pick 'a' 'b' 'c'}",
      '{currency.balance viewer=raid.from}',
      '{steps.#k3f9.newBalance ?? 0 | number}',
      "{x ?? 'it\\'s'}",
    ]) {
      expect(printTemplate(parsed(text))).toBe(text);
    }
  });

  it('parses a lone expression for value settings', () => {
    const expr = parseExpr('raid.from');
    expect(expr).toEqual({
      ok: true,
      expr: { kind: 'path', path: ['raid', 'from'], args: {}, formats: [] },
    });
    if (expr.ok) expect(printExpr(expr.expr)).toBe('raid.from');
    expect(parseExpr('').ok).toBe(false);
  });

  it('lists the expressions of a template, arguments included', () => {
    const exprs = expressionsOf(parsed('{a.b viewer=c.d} and {e}'));
    expect(exprs.map((e: Expr) => (e.kind === 'path' ? e.path.join('.') : e.fn))).toEqual([
      'a.b',
      'c.d',
      'e',
    ]);
  });
});

describe('renderTemplate', () => {
  it('inserts values', () => {
    expect(render('Hi {user.displayName}!', { 'user.displayName': 'Mia' })).toEqual({
      text: 'Hi Mia!',
      warnings: [],
    });
  });

  it('keeps doubled braces literal', () => {
    expect(render('{{x}}').text).toBe('{x}');
  });

  it('uses the fallback for missing values, without a warning', () => {
    expect(render("{reward.input ?? 'nothing'}")).toEqual({ text: 'nothing', warnings: [] });
  });

  it('renders a missing value as empty text with a warning', () => {
    expect(render('[{reward.input}]')).toEqual({
      text: '[]',
      warnings: ['reward.input is missing'],
    });
  });

  it('reports a failing value unless a fallback catches it', () => {
    expect(render('{currency.balance}', {}, ['currency.balance'])).toEqual({
      text: '',
      warnings: [],
      failed: 'currency.balance failed',
    });
    expect(render('{currency.balance ?? 0}', {}, ['currency.balance']).text).toBe('0');
  });

  it('formats durations in seconds', () => {
    expect(render('{t | duration}', { t: 3725 }).text).toBe('1h 2m');
    expect(render('{t | duration}', { t: 125 }).text).toBe('2m 5s');
    expect(render('{t | duration}', { t: 45 }).text).toBe('45s');
  });

  it('formats numbers, case and plurals', () => {
    expect(render('{n | number}', { n: 12345 }).text).toBe('12,345');
    expect(render('{s | upper} {s | lower}', { s: 'Mia' }).text).toBe('MIA mia');
    expect(render("{n | plural 'hug' 'hugs'}", { n: 1 }).text).toBe('hug');
    expect(render("{n | plural 'hug' 'hugs'}", { n: 2 }).text).toBe('hugs');
  });

  it('renders yes/no, viewers and lists', () => {
    expect(render('{a}', { a: true }).text).toBe('yes');
    expect(render('{v}', { v: { id: '1', login: 'mia', displayName: 'Mia' } }).text).toBe('Mia');
    expect(render('{l}', { l: ['a', 'b'] }).text).toBe('a, b');
  });

  it('draws random numbers inclusively', () => {
    vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0.9999);
    expect(render('{random 1 100} {random 1 100}').text).toBe('1 100');
  });

  it('picks one of the given texts', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    expect(render("{pick 'a' 'b' 'c'}").text).toBe('b');
  });

  it('renders now as local date and time', () => {
    expect(render('{now}').text).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it('never parses inserted values', () => {
    expect(render('{message.text}', { 'message.text': '{random 1 100} {user.login}' }).text).toBe(
      '{random 1 100} {user.login}',
    );
  });
});

describe('formats for the picker', () => {
  it('lists the formats that fit a type', () => {
    expect(formatsFor({ kind: 'number', integer: true })).toEqual([
      'number',
      'duration',
      'count',
      'plural',
    ]);
    expect(formatsFor({ kind: 'text' })).toEqual(['upper', 'lower']);
    expect(formatsFor({ kind: 'viewer' })).toEqual(['upper', 'lower']);
    expect(formatsFor({ kind: 'yesno' })).toEqual([]);
    expect(formatsFor({ kind: 'list', of: { kind: 'text' } })).toEqual([]);
    expect(formatsFor({ kind: 'object', fields: {} })).toEqual([]);
  });

  it('types a chain of formats', () => {
    const number = { kind: 'number', integer: true } as const;
    const format = (name: string) => ({ name, args: [] }) as Expr['formats'][number];
    expect(chainType(number, [format('number'), format('upper')])).toEqual({
      ok: true,
      type: { kind: 'text' },
    });
    expect(chainType(number, [format('upper')])).toEqual({
      ok: false,
      at: 0,
      format: 'upper',
      got: number,
    });
    expect(chainType(number, [format('number'), format('duration')])).toEqual({
      ok: false,
      at: 1,
      format: 'duration',
      got: { kind: 'text' },
    });
    expect(chainType({ kind: 'time' }, [format('relative'), format('lower')])).toMatchObject({
      ok: true,
    });
    expect(chainType({ kind: 'viewer' }, [format('upper')])).toMatchObject({ ok: true });
    expect(chainType({ kind: 'text' }, [format('plural')])).toEqual({
      ok: false,
      at: 0,
      format: 'plural',
      got: { kind: 'text' },
    });
  });

  it('appends a format to an expression', () => {
    expect(appendFormat('count', 'duration')).toBe('count | duration');
    expect(appendFormat('count | number', 'plural', ['sub', 'subs'])).toBe(
      "count | number | plural 'sub' 'subs'",
    );
    expect(appendFormat('not {valid', 'upper')).toBe('not {valid');
  });

  it('keeps quotes in format arguments', () => {
    const expr = appendFormat('n', 'plural', ["don't", '"x"']);
    const result = parseTemplate(`{${expr}}`);
    if (!result.ok) throw new Error('did not parse');
    expect(renderTemplate(result.template, () => ({ ok: true, value: 1 })).text).toBe("don't");
    expect(renderTemplate(result.template, () => ({ ok: true, value: 2 })).text).toBe('"x"');
  });

  it('counts with a word: the number, then the word', () => {
    const t = (n: number) => formatValue(n, [{ name: 'count', args: [lit('hug'), lit('hugs')] }]);
    expect(t(1)).toBe('1 hug');
    expect(t(12)).toBe('12 hugs');
    expect(t(1234)).toBe('1234 hugs');
    expect(t(0)).toBe('0 hugs');
  });

  it('counts with separators when asked', () => {
    const args = [lit('hug'), lit('hugs'), lit('separated')];
    expect(formatValue(702433, [{ name: 'count', args }])).toBe('702,433 hugs');
    const parsed = parseTemplate("{x | count 'hug' 'hugs' 'separated'}");
    expect(parsed.ok).toBe(true);
  });

  it("takes only 'separated' as count's third argument", () => {
    const parsed = parseTemplate("{x | count 'hug' 'hugs' 'loud'}");
    expect(parsed.ok ? [] : parsed.errors.map((e) => e.message)).toEqual([
      "count's third argument can only be 'separated'",
    ]);
    expect(parseTemplate("{x | upper 'a'}").ok).toBe(false);
  });

  it('reads count from a template', () => {
    const parsed = parseTemplate("{x | count 'hug' 'hugs'}");
    expect(parsed.ok && parsed.template.parts[0]).toMatchObject({
      formats: [{ name: 'count', args: [{ value: 'hug' }, { value: 'hugs' }] }],
    });
  });

  it('offers count for numbers, after duration', () => {
    expect(formatsFor({ kind: 'number', integer: false })).toEqual([
      'number',
      'duration',
      'count',
      'plural',
    ]);
  });

  it('finds the closing brace past quoted ones', () => {
    expect(closingBrace("{x ?? '}'} y", 0)).toBe(9);
    expect(closingBrace('{x', 0)).toBe(-1);
  });
});

describe('variable names in templates', () => {
  const vars = [{ id: 'v1', name: 'deaths' }];

  it('rewrites variable names to ids and back', () => {
    expect(templateWithIds('Deaths: {vars.deaths | number}', vars)).toBe(
      'Deaths: {vars.#v1 | number}',
    );
    expect(templateWithNames('Deaths: {vars.#v1 | number}', vars)).toBe(
      'Deaths: {vars.deaths | number}',
    );
    expect(templateWithIds('{vars.nope}', vars)).toBe('{vars.nope}');
    expect(templateWithIds('{broken', vars)).toBe('{broken');
    expect(templateWithIds('{counter.get counter=vars.deaths}', vars)).toBe(
      '{counter.get counter=vars.#v1}',
    );
  });
});

describe('times in templates', () => {
  const BERLIN = 'Europe/Berlin';
  const NOW = Date.UTC(2026, 9, 25, 20, 0);
  const t = Date.UTC(2026, 9, 25, 20, 30);

  it('shows times with their type', () => {
    const result = parseTemplate('{t} / {t | date} / {n | relative} / {n}');
    if (!result.ok) throw new Error('did not parse');
    const rendered = renderTemplate(
      result.template,
      (expr) =>
        expr.path[0] === 't'
          ? { ok: true, value: t, type: { kind: 'time' } }
          : { ok: true, value: t },
      { timeZone: BERLIN, now: NOW },
    );
    expect(rendered.text).toBe(`21:30 / 25 Oct 2026 / in 30m / ${String(t)}`);
  });

  it('keeps {now} as before', () => {
    const result = parseTemplate('{now} | {now | relative} | {now | datetime}');
    if (!result.ok) throw new Error('did not parse');
    expect(
      renderTemplate(result.template, () => ({ ok: false, missing: true }), {
        timeZone: BERLIN,
        now: NOW,
      }).text,
    ).toBe('2026-10-25 21:00 | now | 25 Oct 2026, 21:00');
  });

  it('offers time formats', () => {
    expect(formatsFor({ kind: 'time' })).toEqual(['date', 'datetime', 'relative']);
  });
});
