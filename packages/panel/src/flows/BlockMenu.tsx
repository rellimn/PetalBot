import { useRef, useState } from 'react';
import type { Block, Flow, FlowContext } from '@petalbot/flows';
import {
  Field,
  IconButton,
  icons,
  Menu,
  Popover,
  Select,
  typeLabel,
  type MenuItem,
  type PopoverAnchor,
} from '@petalbot/ui-sdk';
import { moveBlock, placeOf, updateBlock } from './blocks.ts';
import type { BlockLine } from './lines.ts';
import styles from './flows.module.css';

/**
 * For a menu whose item moves the focus elsewhere (a popover at the menu's trigger, a field that
 * opens): the menu would put the focus back on its trigger as it closes, which dismisses the
 * popover or takes the focus from the field. `mark()` in the item, `onCloseAutoFocus`
 * on the menu.
 */
export function useMenuOpens(): {
  readonly mark: () => void;
  readonly onCloseAutoFocus: (event: Event) => void;
} {
  const opening = useRef(false);
  return {
    mark: () => {
      opening.current = true;
    },
    onCloseAutoFocus: (event) => {
      if (!opening.current) return;
      opening.current = false;
      event.preventDefault();
    },
  };
}

/** An If fails only when a check can't be read; steps fail when they do. */
export const failureLabel = (block: Block): string =>
  block.type === 'if' ? "If a check can't be read" : 'If this fails';

export const IF_FAILURE_HELP =
  "A plugin value can't be read (its plugin is stopped or fails). A false check, or a missing value, goes to Else.";

export const FAILURE_TEXT = {
  stop: 'Stop the flow',
  continue: 'Continue',
  handle: 'Run steps, then stop',
} as const;

export interface BlockMenuProps {
  readonly block: Block;
  readonly flow: Flow;
  readonly context: FlowContext;
  /** The block's hidden lines: More settings. */
  readonly hidden: readonly BlockLine[];
  readonly onChange: (flow: Flow) => void;
  /** Rename... opens `name`, a More settings item its line's key. */
  readonly onOpen: (key: string) => void;
  /** The page removes it at once, or asks first when steps hang off it. */
  readonly onRemove: (block: Block) => void;
}

/** The selected block's "...": the rare things, each where the design guide puts them. */
export function BlockMenu({
  block,
  flow,
  context,
  hidden,
  onChange,
  onOpen,
  onRemove,
}: BlockMenuProps) {
  const button = useRef<HTMLButtonElement>(null);
  const [failure, setFailure] = useState(false);
  const opens = useMenuOpens();
  const place = placeOf(flow.blocks, block.id);
  const move = (delta: -1 | 1) => {
    onChange({ ...flow, blocks: moveBlock(flow.blocks, block.id, delta) });
  };
  const isFirst = place === undefined || place.index === 0;
  const isLast = place === undefined || place.index === place.length - 1;
  const items: MenuItem[] = [
    ...(block.type === 'if'
      ? []
      : [
          {
            label: 'Rename...',
            onSelect: () => {
              opens.mark();
              onOpen('name');
            },
          },
        ]),
    ...(hidden.length === 0
      ? []
      : [
          {
            label: 'More settings',
            items: hidden.map((line): MenuItem => ({
              label: line.label,
              ...(line.kind === 'setting'
                ? { note: typeLabel(line.field.type, line.field.optional) }
                : {}),
              onSelect: () => {
                opens.mark();
                onOpen(line.key);
              },
            })),
          },
        ]),
    ...('onFailure' in block
      ? [
          {
            label: `${failureLabel(block)}...`,
            note: FAILURE_TEXT[block.onFailure.mode],
            onSelect: () => {
              opens.mark();
              setFailure(true);
            },
          },
        ]
      : []),
    {
      label: 'Move up',
      disabled: isFirst,
      ...(isFirst ? { hint: 'Already first' } : {}),
      onSelect: () => {
        move(-1);
      },
    },
    {
      label: 'Move down',
      disabled: isLast,
      ...(isLast ? { hint: 'Already last' } : {}),
      onSelect: () => {
        move(1);
      },
    },
    {
      label: 'Remove',
      onSelect: () => {
        onRemove(block);
      },
    },
  ];
  return (
    <>
      <Menu
        label={`More actions for ${block.name}`}
        items={items}
        onCloseAutoFocus={opens.onCloseAutoFocus}
        trigger={
          <IconButton
            ref={button}
            size="sm"
            label={`More actions for ${block.name}`}
            icon={icons.More}
          />
        }
      />
      {'onFailure' in block ? (
        <FailurePopover
          block={block}
          context={context}
          anchor={button}
          open={failure}
          onOpenChange={setFailure}
          onChange={(next) => {
            onChange({ ...flow, blocks: updateBlock(flow.blocks, block.id, () => next) });
          }}
        />
      ) : null}
    </>
  );
}

export interface FailurePopoverProps {
  readonly block: Block;
  readonly context: FlowContext;
  readonly anchor: PopoverAnchor;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onChange: (block: Block) => void;
}

/** "If this fails": what happens when the block fails, and retries; changes apply at once. */
export function FailurePopover({
  block,
  context,
  anchor,
  open,
  onOpenChange,
  onChange,
}: FailurePopoverProps) {
  if (!('onFailure' in block)) return null;
  const step =
    block.type === 'step'
      ? context.catalog.steps.find(
          (s) => s.plugin === block.call.plugin && s.member === block.call.member,
        )
      : undefined;
  return (
    <Popover
      anchor={anchor}
      label={failureLabel(block)}
      side="bottom"
      open={open}
      onOpenChange={onOpenChange}
    >
      <div className={styles.failurePopover}>
        <Field
          label={failureLabel(block)}
          {...(block.type === 'if' ? { info: IF_FAILURE_HELP } : {})}
        >
          <Select
            options={(['stop', 'continue', 'handle'] as const).map((mode) => ({
              value: mode,
              label: FAILURE_TEXT[mode],
            }))}
            value={block.onFailure.mode}
            onChange={(event) => {
              const mode = event.target.value;
              const current = block.onFailure;
              const onFailure =
                mode === 'handle'
                  ? { mode, blocks: current.mode === 'handle' ? current.blocks : [] }
                  : { mode: mode === 'continue' ? ('continue' as const) : ('stop' as const) };
              onChange({ ...block, onFailure } as Block);
            }}
          />
        </Field>
        {block.type === 'step' && step?.retryable === true ? (
          <Field label="Retry">
            <Select
              options={[
                { value: '0', label: 'No retry' },
                ...[1, 2, 3, 4, 5].map((times) => ({
                  value: String(times),
                  label: `Retry up to ${String(times)} ${times === 1 ? 'time' : 'times'}`,
                })),
              ]}
              value={String(block.retry?.times ?? 0)}
              onChange={(event) => {
                const times = Number(event.target.value);
                const next = { ...block };
                if (times === 0) delete next.retry;
                else next.retry = { times };
                onChange(next);
              }}
            />
          </Field>
        ) : null}
      </div>
    </Popover>
  );
}
