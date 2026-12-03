import { ArrowBack, Search, Wand } from '../icons/icons.generated.ts';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
} from 'react';
import { FORMAT_ARITY, formatsFor, type FormatName } from '@petalbot/flows';
import {
  filterTree,
  typeLabel,
  type Fits,
  type ValueGroup,
  type ValueNode,
} from '../values/values.ts';
import { moveHighlight, visibleRows, type PickerRow } from '../values/search.ts';
import { ExpandChevron } from './ExpandChevron.tsx';
import { keepSearchFocus } from './search-focus.ts';
import { Button } from './Button.tsx';
import { IconButton } from './IconButton.tsx';
import { Input } from './Input.tsx';
import {
  ChoiceInputRow,
  ValueInputRow,
  isChoice,
  startingInputs,
  withInputs,
  type Chosen,
} from './ValueInputs.tsx';
import { Popover, type PopoverAnchor } from './Popover.tsx';
import { keepOpeningHeight } from './keep-height.ts';
import styles from './ValuePicker.module.css';

/** A format chosen in the picker's format step, with its arguments. */
export interface PickedFormat {
  readonly name: FormatName;
  readonly args: readonly (string | number)[];
}

export interface ValuePickerProps {
  readonly groups: readonly ValueGroup[];
  /** Only values that fit are offered. */
  readonly type: Fits;
  /** The picked stored expression, and the format chosen in the format step (if any). */
  readonly onPick: (expr: string, format?: PickedFormat) => void;
  /** The button that opens it. Optional with `anchor` (then it opens only through `open`). */
  readonly trigger?: ReactElement;
  /** Where it opens instead of the trigger (a value's place in a text). */
  readonly anchor?: PopoverAnchor;
  /** With `side="left"`: the field it opens below when it fits there (see `Popover`). */
  readonly belowOf?: RefObject<Element | null>;
  /** Opens below `belowOf` (decided when opening, `fitsBelow`). */
  readonly below?: boolean;
  /** The side it opens on; with a side set, it opens below at full width on phones. */
  readonly side?: 'bottom' | 'left';
  /** Controls it when given (with `onOpenChange`). */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /**
   * Ask for a value's inputs before picking it (default). When false, a value with inputs is
   * picked at once with the inputs it starts with (set them in the value popover).
   */
  readonly askInputs?: boolean;
  /**
   * Typing `{` into the still empty search: the field opened it with `{` and now types a literal
   * brace. It closes first.
   */
  readonly onBrace?: () => void;
  /** How an expression reads (step and variable names instead of ids). */
  readonly display: (expr: string) => string;
  /** Opens right away (after "Use a value" with nothing to bind). */
  readonly defaultOpen?: boolean;
  /** Offer a Format button on rows whose type has formats (where a template is typed). */
  readonly formats?: boolean;
  /** The popover's accessible name. Default "Values". */
  readonly label?: string;
  /** The search box's accessible name. Default "Search values". */
  readonly searchLabel?: string;
  /** When it closes and would focus the trigger again; preventDefault to focus elsewhere. */
  readonly onCloseAutoFocus?: (event: Event) => void;
}

/** How each format changes a value, shown next to its name. */
const EXAMPLES: Readonly<Record<FormatName, string>> = {
  number: '1,234',
  duration: '2m 5s',
  count: '1 sub / 2 subs',
  plural: 'sub / subs',
  upper: 'ABC',
  lower: 'abc',
  date: '25 Oct 2026',
  datetime: '25 Oct 2026, 21:30',
  relative: 'in 25m',
};

type ValueRow = Extract<PickerRow, { kind: 'value' }>;

/** How a row's type reads: the named type, else "per viewer, number". */
const rowType = (node: ValueNode): string =>
  node.typeName ??
  `${node.typeNote === undefined ? '' : `${node.typeNote}, `}${typeLabel(node.type, node.optional)}`;

/**
 * A searchable, typed tree of the values a field can use, by label and grouped by task. The search
 * box drives it from the keyboard (a combobox over a listbox of rows).
 */
export function ValuePicker({
  groups,
  type,
  onPick,
  trigger,
  anchor,
  belowOf,
  below,
  side,
  open: controlled,
  onOpenChange,
  askInputs = true,
  onBrace,
  display,
  defaultOpen = false,
  formats = false,
  label = 'Values',
  searchLabel = 'Search values',
  onCloseAutoFocus,
}: ValuePickerProps) {
  const [uncontrolled, setOpen] = useState(defaultOpen);
  const open = controlled ?? uncontrolled;
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  // The highlighted row's id; the first row when unset or no longer shown.
  const [highlight, setHighlight] = useState<string | undefined>(undefined);
  const searchBox = useRef<HTMLInputElement>(null);
  const baseId = useId();
  const [formatting, setFormatting] = useState<ValueNode | undefined>(undefined);
  const [asking, setAsking] = useState<ValueNode | undefined>(undefined);
  // The button that opened the format or input step gets focus back on Back.
  const opener = useRef<HTMLElement | null>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (formatting !== undefined || asking !== undefined || !returning.current) return;
    returning.current = false;
    opener.current?.focus();
  }, [formatting, asking]);
  const fitting = filterTree(groups, type);
  const reset = () => {
    setSearch('');
    setExpanded(new Set());
    setHighlight(undefined);
    setFormatting(undefined);
    setAsking(undefined);
  };
  // Opened from outside (`open`): starts fresh like one opened by its trigger.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) reset();
  }
  const close = () => {
    setOpen(false);
    onOpenChange?.(false);
    reset();
  };
  const pick = (expr: string, format?: PickedFormat) => {
    close();
    onPick(expr, format);
  };
  const onFormat = formats
    ? (node: ValueNode, button: HTMLElement) => {
        opener.current = button;
        setFormatting(node);
      }
    : undefined;
  const onInputs = (node: ValueNode, button: HTMLElement) => {
    opener.current = button;
    setAsking(node);
  };
  const back = () => {
    // From a format opened in the input step: back to that step, its inputs kept.
    if (formatting !== undefined && asking !== undefined) {
      setFormatting(undefined);
      return;
    }
    returning.current = true;
    setFormatting(undefined);
    setAsking(undefined);
  };
  const rows = visibleRows(fitting, type, search, expanded);
  const valueRows = rows.filter((row): row is ValueRow => row.kind === 'value');
  const ids = valueRows.map((row) => row.id);
  const current = valueRows.find((row) => row.id === highlight) ?? valueRows[0];
  const listId = `${baseId}-list`;
  const detailId = `${baseId}-detail`;
  const optionId = (id: string) => `${baseId}-o${String(ids.indexOf(id))}`;
  const toggle = (id: string) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
    setHighlight(id);
  };
  const activate = (row: ValueRow) => {
    if (!row.fits) {
      if (row.expandable) toggle(row.id);
      return;
    }
    const node = row.placed.node;
    if ((node.inputs ?? []).length > 0 && !askInputs) {
      pick(withInputs(node, startingInputs(node)));
      return;
    }
    if ((node.inputs ?? []).length > 0) {
      setHighlight(row.id);
      if (searchBox.current) onInputs(node, searchBox.current);
    } else pick(node.expr);
  };
  const moveTo = (id: string | undefined) => {
    if (id === undefined) return;
    setHighlight(id);
    document.getElementById(optionId(id))?.scrollIntoView({ block: 'nearest' });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const at = current;
    if (event.key === '{' && search === '' && onBrace !== undefined) {
      event.preventDefault();
      close();
      onBrace();
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault();
        moveTo(moveHighlight(ids, at?.id, event.key === 'ArrowDown' ? 1 : -1));
        return;
      case 'Enter':
        // Inside a form: never submit it.
        event.preventDefault();
        if (at) activate(at);
        return;
      case 'ArrowRight':
        if (at?.expandable === true && !at.expanded) {
          event.preventDefault();
          toggle(at.id);
        }
        return;
      case 'ArrowLeft': {
        if (at === undefined || search.trim() !== '') return;
        if (at.expanded) {
          event.preventDefault();
          toggle(at.id);
          return;
        }
        // To the parent: the nearest row above that is one level up.
        const index = valueRows.indexOf(at);
        const parent = valueRows
          .slice(0, index)
          .findLast((row) => row.depth === at.depth - 1 && row.placed.group === at.placed.group);
        if (parent) {
          event.preventDefault();
          moveTo(parent.id);
        }
        return;
      }
    }
  };
  const searching = search.trim() !== '';
  const renderRow = (row: ValueRow) => (
    <OptionRow
      key={row.id}
      id={optionId(row.id)}
      row={row}
      searching={searching}
      highlighted={row === current}
      detailId={detailId}
      onActivate={activate}
      onToggle={toggle}
      onHover={(id) => {
        if (id !== highlight) setHighlight(id);
      }}
      onFormat={onFormat}
    />
  );
  // Rows under their group's heading (a `group` named by it); flat while searching.
  const sections: { heading: Extract<PickerRow, { kind: 'heading' }>; rows: ValueRow[] }[] = [];
  for (const row of rows) {
    if (row.kind === 'heading') sections.push({ heading: row, rows: [] });
    else sections.at(-1)?.rows.push(row);
  }
  const detail = current?.placed.node;
  return (
    <Popover
      {...(trigger === undefined ? {} : { trigger })}
      {...(anchor === undefined ? {} : { anchor })}
      {...(side === undefined ? {} : { side })}
      {...(belowOf === undefined ? {} : { belowOf })}
      {...(below === undefined ? {} : { below })}
      label={label}
      className={styles.popover}
      {...(onCloseAutoFocus === undefined ? {} : { onCloseAutoFocus })}
      align="start"
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setOpen(true);
          onOpenChange?.(true);
        } else close();
      }}
    >
      {formatting === undefined ? null : (
        <FormatStep
          node={formatting}
          shown={display(formatting.expr)}
          onBack={back}
          onPick={(format) => {
            pick(formatting.expr, format);
          }}
        />
      )}
      {asking === undefined ? null : (
        <InputStep
          hidden={formatting !== undefined}
          node={asking}
          groups={groups}
          display={display}
          onBack={back}
          onPick={(expr) => {
            pick(expr);
          }}
          onFormat={
            formats && formatsFor(asking.type).length > 0
              ? (expr) => {
                  setFormatting({ ...asking, expr });
                }
              : undefined
          }
        />
      )}
      <div
        ref={keepOpeningHeight}
        className={styles.values}
        hidden={formatting !== undefined || asking !== undefined}
      >
        <div className={styles.search}>
          <Search size={16} aria-hidden className={styles.searchIcon} />
          <Input
            ref={searchBox}
            role="combobox"
            aria-label={searchLabel}
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            {...(current === undefined ? {} : { 'aria-activedescendant': optionId(current.id) })}
            placeholder="Search"
            className={styles.searchInput}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setHighlight(undefined);
            }}
            onKeyDown={onKeyDown}
          />
        </div>
        <div role="listbox" id={listId} aria-label={label} className={styles.list}>
          {searching
            ? valueRows.map(renderRow)
            : sections.map(({ heading, rows: inGroup }) => {
                const headingId = `${baseId}-g${String(sections.findIndex((s) => s.heading === heading))}`;
                return (
                  <div
                    key={heading.id}
                    role="group"
                    aria-labelledby={headingId}
                    className={styles.group}
                  >
                    <div role="presentation" className={styles.groupHeading}>
                      <span id={headingId}>{heading.group.label}</span>
                      {heading.group.hint === undefined ? null : (
                        <span className={styles.groupHint}>{heading.group.hint}</span>
                      )}
                    </div>
                    {inGroup.map(renderRow)}
                  </div>
                );
              })}
        </div>
        {fitting.length === 0 ? (
          <p className={styles.empty}>
            Nothing here fits{typeof type === 'function' ? '' : ` (${typeLabel(type)})`}.
          </p>
        ) : searching && valueRows.length === 0 ? (
          <p className={styles.empty}>Nothing matches.</p>
        ) : null}
        {detail === undefined ? null : (
          <p id={detailId} className={styles.detail}>
            {detail.description === undefined ? null : <span>{detail.description} </span>}
            <span className={styles.path}>{display(detail.expr)}</span>
          </p>
        )}
      </div>
    </Popover>
  );
}

/** One value row: its label and type, guide lines for its depth, Format and the chevron. */
function OptionRow({
  id,
  row,
  searching,
  highlighted,
  detailId,
  onActivate,
  onToggle,
  onHover,
  onFormat,
}: {
  readonly id: string;
  readonly row: ValueRow;
  readonly searching: boolean;
  readonly highlighted: boolean;
  readonly detailId: string;
  readonly onActivate: (row: ValueRow) => void;
  readonly onToggle: (id: string) => void;
  readonly onHover: (id: string) => void;
  readonly onFormat: ((node: ValueNode, button: HTMLElement) => void) | undefined;
}) {
  const { node, trail, group } = row.placed;
  // While searching, rows of several groups mix: the group tells two "User" rows apart.
  const name = searching ? `${trail.join(' > ')}, ${group.label}` : trail.join(' > ');
  return (
    <div
      role="option"
      id={id}
      aria-selected={highlighted}
      aria-label={name}
      {...(row.expandable ? { 'aria-expanded': row.expanded } : {})}
      {...(highlighted ? { 'aria-describedby': detailId } : {})}
      className={styles.row}
      data-highlighted={highlighted || undefined}
      data-parent={row.fits ? undefined : true}
      onMouseDown={keepSearchFocus}
      onClick={() => {
        onActivate(row);
      }}
      onMouseMove={() => {
        onHover(row.id);
      }}
    >
      {Array.from({ length: row.depth }, (_, level) => (
        <span key={level} className={styles.guide} aria-hidden />
      ))}
      <span className={styles.label}>
        {searching ? trail.join(' > ') : (trail.at(-1) ?? node.key)}
      </span>
      <span className={styles.type}>{rowType(node)}</span>
      <span className={styles.end}>
        {searching ? <span className={styles.groupName}>{group.label}</span> : null}
        {row.fits ? <FormatButton node={node} label={name} onFormat={onFormat} /> : null}
        {row.expandable ? (
          <span
            className={styles.chevron}
            aria-hidden
            onClick={(event) => {
              event.stopPropagation();
              onToggle(row.id);
            }}
          >
            <ExpandChevron open={row.expanded} />
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** The Format button of a row whose type has formats (only when the picker offers them). */
function FormatButton({
  node,
  label,
  onFormat,
}: {
  readonly node: ValueNode;
  readonly label: string;
  readonly onFormat: ((node: ValueNode, button: HTMLElement) => void) | undefined;
}) {
  // A value with inputs is formatted from its input step.
  if (onFormat === undefined || node.inputs !== undefined || formatsFor(node.type).length === 0)
    return null;
  return (
    <IconButton
      label={`Format ${label}`}
      icon={Wand}
      size="sm"
      variant="ghost"
      onClick={(event) => {
        // The row behind it would pick the value.
        event.stopPropagation();
        onFormat(node, event.currentTarget);
      }}
    />
  );
}

/** The formats that fit a value; `count` and `plural` ask for their two words first. */
function FormatStep({
  node,
  shown,
  onBack,
  onPick,
}: {
  readonly node: ValueNode;
  readonly shown: string;
  readonly onBack: () => void;
  readonly onPick: (format: PickedFormat) => void;
}) {
  const [asking, setAsking] = useState<FormatName | undefined>(undefined);
  const [one, setOne] = useState('');
  const [other, setOther] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (asking !== undefined) first.current?.focus();
  }, [asking]);
  return (
    <div className={styles.picker}>
      <div className={styles.formatHead}>
        <IconButton label="Back" icon={ArrowBack} size="sm" variant="ghost" onClick={onBack} />
        <h4 ref={heading} tabIndex={-1}>
          Format {shown}
        </h4>
      </div>
      <ul className={styles.tree}>
        {formatsFor(node.type).map((name) => (
          <li key={name}>
            <button
              type="button"
              className={styles.pick}
              aria-pressed={FORMAT_ARITY[name] > 0 ? asking === name : undefined}
              onClick={() => {
                if (FORMAT_ARITY[name] === 0) onPick({ name, args: [] });
                else setAsking(name);
              }}
            >
              <span className={styles.pickKey}>{name}</span>{' '}
              <span className={styles.muted}>{EXAMPLES[name]}</span>
            </button>
          </li>
        ))}
      </ul>
      {asking === undefined ? null : (
        <form
          className={styles.formatArgs}
          onSubmit={(event) => {
            event.preventDefault();
            // React events cross the popover's portal: keep this from submitting an outer form.
            event.stopPropagation();
            if (one !== '' && other !== '') onPick({ name: asking, args: [one, other] });
          }}
        >
          <Input
            ref={first}
            aria-label="One"
            placeholder="One"
            value={one}
            onChange={(event) => {
              setOne(event.target.value);
            }}
          />
          <Input
            aria-label="Other"
            placeholder="Other"
            value={other}
            onChange={(event) => {
              setOther(event.target.value);
            }}
          />
          <Button type="submit" size="sm" variant="primary" disabled={one === '' || other === ''}>
            Insert
          </Button>
        </form>
      )}
    </div>
  );
}

/** Asks for a value's inputs, one row each, before inserting it. */
function InputStep({
  hidden,
  node,
  groups,
  display,
  onBack,
  onPick,
  onFormat,
}: {
  /** While its Format step shows: kept, so Back returns to the chosen inputs. */
  readonly hidden: boolean;
  readonly node: ValueNode;
  readonly groups: readonly ValueGroup[];
  readonly display: (expr: string) => string;
  readonly onBack: () => void;
  readonly onPick: (expr: string) => void;
  readonly onFormat: ((expr: string) => void) | undefined;
}) {
  const inputs = node.inputs ?? [];
  const [chosen, setChosen] = useState<Chosen>(() => startingInputs(node));
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!hidden) heading.current?.focus();
  }, [hidden]);
  const missing = inputs.some((input) => !input.optional && (chosen[input.name] ?? '') === '');
  const choose = (name: string, value: string) => {
    setChosen({ ...chosen, [name]: value });
  };
  return (
    <form
      className={styles.picker}
      hidden={hidden}
      onSubmit={(event) => {
        event.preventDefault();
        // React events cross the popover's portal: keep this from submitting an outer form.
        event.stopPropagation();
        if (!missing) onPick(withInputs(node, chosen));
      }}
    >
      <div className={styles.formatHead}>
        <IconButton label="Back" icon={ArrowBack} size="sm" variant="ghost" onClick={onBack} />
        <h4 ref={heading} tabIndex={-1}>
          {node.label ?? display(node.expr)}
        </h4>
      </div>
      {inputs.map((input) =>
        isChoice(input) ? (
          <ChoiceInputRow
            key={input.name}
            input={input}
            value={chosen[input.name] ?? ''}
            onChange={(value) => {
              choose(input.name, value);
            }}
          />
        ) : (
          <ValueInputRow
            key={input.name}
            input={input}
            groups={groups}
            display={display}
            value={chosen[input.name] ?? ''}
            onChange={(value) => {
              choose(input.name, value);
            }}
          />
        ),
      )}
      <div className={styles.inputActions}>
        {onFormat === undefined ? null : (
          <Button
            size="sm"
            disabled={missing}
            onClick={() => {
              onFormat(withInputs(node, chosen));
            }}
          >
            Format...
          </Button>
        )}
        <Button type="submit" size="sm" variant="primary" disabled={missing}>
          Insert
        </Button>
      </div>
    </form>
  );
}
