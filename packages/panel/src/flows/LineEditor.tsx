import { useRef, useState, type ReactNode } from 'react';
import {
  paramType,
  rootsOf,
  type Block,
  type Flow,
  type FlowContext,
  type FlowType,
  type Problem,
} from '@petalbot/flows';
import { ResetToDefault, Select } from '@petalbot/ui-sdk';
import { VariableDialog } from '../variables/VariableDialog.tsx';
import { initialSetting, updateBlock } from './blocks.ts';
import { canReset, resetSetting, withSetting, type BlockLine } from './lines.ts';
import { NumberErrorsProvider, useNumberErrorRegistry, useNumberErrorReport } from './numbers.ts';
import { useDismiss } from './open-line.ts';
import { useCanEditVariables } from './rights.ts';
import { SettingField } from './SettingField.tsx';
import styles from './flows.module.css';

/** The variable select's "New variable..." entry. */
const NEW_VARIABLE = '\u0000new';

/** A "Choose..." entry while `value` is none of the options (unset, or gone). */
export function withChoose(
  options: { value: string; label: string }[],
  value: string,
): { value: string; label: string }[] {
  return options.some((option) => option.value === value)
    ? options
    : [{ value, label: 'Choose...' }, ...options];
}

/**
 * An open line's frame: closes on Escape or a click outside (keeping the edit), stays open while
 * a number box in it shows an error (Escape still closes it and puts the stored number back).
 */
export function OpenFrame({
  onClose,
  children,
}: {
  readonly onClose: (by: 'escape' | 'outside') => void;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [errors, report] = useNumberErrorRegistry(useNumberErrorReport());
  const keep = [...errors.values()].some((error) => error !== '');
  useDismiss(ref, onClose, keep);
  return (
    <div ref={ref} className={styles.openLine} data-open-line>
      <NumberErrorsProvider value={report}>{children}</NumberErrorsProvider>
    </div>
  );
}

export interface LineEditorProps {
  readonly block: Block;
  readonly line: BlockLine;
  readonly flow: Flow;
  readonly context: FlowContext;
  /** The block's problems about this line: shown in the field. */
  readonly problems: readonly Problem[];
  readonly onChange: (flow: Flow) => void;
  readonly onClose: (by: 'escape' | 'outside') => void;
}

/** The open line: its field (or the variable, subflow or output select), in place. */
export function LineEditor(props: LineEditorProps) {
  return (
    <OpenFrame onClose={props.onClose}>
      <LineField {...props} />
    </OpenFrame>
  );
}

function LineField({ block, line, flow, context, problems, onChange, onClose }: LineEditorProps) {
  const edit = (next: Block) => {
    onChange({ ...flow, blocks: updateBlock(flow.blocks, block.id, () => next) });
  };
  const error = problems.length === 0 ? undefined : problems.map((p) => p.message).join(' ');
  switch (line.kind) {
    case 'setting':
      return (
        <SettingField
          name={line.label}
          field={line.field}
          setting={line.setting}
          flow={flow}
          context={context}
          blockId={block.id}
          {...(block.type === 'forEach' && line.key === 'list'
            ? { fits: (type: FlowType) => type.kind === 'list' }
            : {})}
          {...(error === undefined ? {} : { error })}
          reset={
            canReset(block, line, flow, context) ? (
              <ResetToDefault
                changed
                onReset={() => {
                  edit(resetSetting(block, line.key, flow, context));
                  // At its default the line folds away again.
                  onClose('outside');
                }}
              />
            ) : undefined
          }
          onChange={(next) => {
            edit(withSetting(block, line.key, next));
          }}
        />
      );
    case 'variable':
      return <VariableSelect block={block} flow={flow} context={context} edit={edit} />;
    case 'subflow':
      return block.type !== 'runSubflow' ? null : (
        <SelectLine label="Subflow" error={error}>
          <Select
            aria-label="Subflow"
            options={withChoose(
              context.flows
                .filter((f) => f.kind === 'subflow' && f.id !== flow.id)
                .map((f) => ({ value: f.id, label: f.name })),
              block.subflow,
            )}
            value={block.subflow}
            onChange={(event) => {
              edit({ ...block, subflow: event.target.value, inputs: {} });
            }}
          />
        </SelectLine>
      );
    case 'output':
      return block.type !== 'setOutput' ? null : (
        <SelectLine label="Output" error={error}>
          <Select
            aria-label="Output"
            options={withChoose(
              flow.outputs.map((output) => ({ value: output.name, label: output.name })),
              block.output,
            )}
            value={block.output}
            onChange={(event) => {
              const output = flow.outputs.find((param) => param.name === event.target.value);
              edit({
                ...block,
                output: event.target.value,
                ...(output
                  ? { value: initialSetting(paramType(output.type), rootsOf(flow, context)) }
                  : {}),
              });
            }}
          />
        </SelectLine>
      );
  }
}

/** A line whose control is a select: the label above it, as a setting field's head. */
export function SelectLine({
  label,
  error,
  children,
}: {
  readonly label: string;
  readonly error?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className={styles.settingField} role="group" aria-label={label}>
      <div className={styles.settingHead} data-field-head>
        <span className={styles.settingName}>{label}</span>
      </div>
      {children}
      {error === undefined ? null : <p className={styles.fieldError}>{error}</p>}
    </div>
  );
}

function VariableSelect({
  block,
  flow,
  context,
  edit,
}: {
  readonly block: Block;
  readonly flow: Flow;
  readonly context: FlowContext;
  readonly edit: (block: Block) => void;
}) {
  const canCreate = useCanEditVariables();
  const [creating, setCreating] = useState(false);
  if (
    block.type !== 'setVariable' &&
    block.type !== 'addVariable' &&
    block.type !== 'resetVariable'
  ) {
    return null;
  }
  return (
    <SelectLine label="Variable">
      <Select
        aria-label="Variable"
        options={[
          ...withChoose(
            context.variables.map((v) => ({ value: v.id, label: v.name })),
            block.variable,
          ),
          ...(canCreate ? [{ value: NEW_VARIABLE, label: 'New variable...' }] : []),
        ]}
        value={block.variable}
        onChange={(event) => {
          if (event.target.value === NEW_VARIABLE) {
            setCreating(true);
            return;
          }
          const next = { ...block, variable: event.target.value };
          delete next.viewer;
          edit(next);
        }}
      />
      {creating ? (
        <VariableDialog
          defaultScope={rootsOf(flow, context).types.has('user') ? 'viewer' : 'global'}
          onCreated={(variable) => {
            const next = { ...block, variable: variable.id };
            delete next.viewer;
            edit(next);
          }}
          onClose={() => {
            setCreating(false);
          }}
        />
      ) : null}
    </SelectLine>
  );
}
