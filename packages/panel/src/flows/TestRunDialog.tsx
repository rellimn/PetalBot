import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useRef, useState, type ReactNode } from 'react';
import {
  paramField,
  variableType,
  type Catalog,
  type CatalogTrigger,
  type Flow,
  type FlowField,
  type FlowType,
  type Variable,
} from '@petalbot/flows';
import {
  ApiError,
  Banner,
  Button,
  Checkbox,
  Dialog,
  Field,
  Input,
  LoadFailed,
  Select,
  Spinner,
  Time,
  useApi,
  useConnection,
  useToast,
} from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import {
  flowsKeys,
  loadChatConnections,
  loadRecentEvents,
  testFlow,
  type RecentEvent,
} from './api.ts';
import { inputSample, placeholderPayload, sampleOf, TEST_VIEWER, triggerLabel } from './values.ts';
import styles from './flows.module.css';

/** Used when no chat connection is known; sends to it fail. */
const FALLBACK_CONNECTION = 'twitch:testchannel';

export function RunWarning() {
  return (
    <Banner tone="warning">
      <strong>This runs the flow.</strong> Any changes the run makes are active immediately.
      <br />
      Select a recent event as trigger or enter custom values.
    </Banner>
  );
}

/** The API's message, with its issues ("text: Required"). */
export function refusal(error: unknown): string {
  if (error instanceof ApiError && error.issues.length > 0) {
    const issues = error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    return `${error.message} (${issues.join('; ')})`;
  }
  return errorText(error);
}

export function TestRunDialog({
  flow,
  draft,
  catalog,
  variables,
  onClose,
}: {
  /** The version to test: the draft in edit mode, else the stored flow. */
  readonly flow: Flow;
  /** `flow` is a draft: it is sent along and tested instead of the stored version. */
  readonly draft: boolean;
  readonly catalog: Catalog;
  readonly variables: readonly Variable[];
  readonly onClose: () => void;
}) {
  const api = useApi();
  const connection = useConnection();
  const toast = useToast();
  const navigate = useNavigate();
  const [entry, setEntry] = useState(0);
  const trigger = flow.triggers[entry];
  const event =
    trigger?.type === 'event' ? catalog.triggers.find((t) => t.id === trigger.event) : undefined;
  const recent = useQuery({
    queryKey: flowsKeys.recent(trigger ?? { type: 'manual' }),
    queryFn: () => loadRecentEvents(api, trigger ?? { type: 'manual' }),
    enabled: event !== undefined,
  });
  const connections = useQuery({
    queryKey: ['flows', 'chat-connections'],
    queryFn: () => loadChatConnections(connection),
  });
  const firstConnection = connections.data?.[0] ?? FALLBACK_CONNECTION;
  const [source, setSource] = useState<'recent' | 'placeholder' | undefined>(undefined);
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const [values, setValues] = useState<Record<string, unknown> | undefined>(undefined);
  const [included, setIncluded] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const events = recent.data ?? [];
  const chosenSource = source ?? (events.length > 0 ? 'recent' : 'placeholder');
  const chosenEvent = events.find((e) => e.id === picked) ?? events[0];
  const variable =
    trigger?.type === 'variable' ? variables.find((v) => v.id === trigger.variable) : undefined;
  const inputs = flow.kind === 'subflow' ? inputFields(flow) : undefined;
  const placeholders =
    values ??
    (inputs
      ? inputDefaults(inputs, firstConnection)
      : defaultValues(event, variable, firstConnection));

  const choose = (next: number) => {
    setEntry(next);
    setSource(undefined);
    setPicked(undefined);
    setValues(undefined);
    setIncluded(new Set());
  };

  // Set synchronously, so a second click before the next render sends nothing.
  const sending = useRef(false);
  const run = async () => {
    if (sending.current) return;
    sending.current = true;
    let payload: unknown = {};
    if (event && chosenSource === 'recent' && chosenEvent) payload = chosenEvent.payload;
    else if (event) payload = withoutExcluded(event.payload, placeholders, included, '');
    else if (variable || inputs) payload = placeholders;
    setBusy(true);
    try {
      const { runId } = await testFlow(api, flow.id, {
        values: payload,
        ...(flow.triggers.length > 1 ? { entry: entry + 1 } : {}),
        ...(draft ? { flow } : {}),
      });
      onClose();
      // The draft stays in localStorage; leaving for the run needs no "Leave without saving?".
      void navigate({
        to: '/flows/$flowId/runs/$runId',
        params: { flowId: flow.id, runId },
        ignoreBlocker: true,
      });
    } catch (error) {
      toast({ title: 'The run was refused', description: refusal(error), tone: 'danger' });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const editValues = (from: RecentEvent) => {
    const payload = isRecord(from.payload) ? from.payload : {};
    setValues(payload);
    setIncluded(new Set(event ? optionalPathsIn(event.payload, payload, '') : []));
    setSource('placeholder');
  };

  let body: ReactNode;
  if (inputs) {
    body =
      Object.keys(inputs).length === 0 ? (
        <p className={styles.muted}>This subflow takes no inputs.</p>
      ) : (
        <ValuesForm
          fields={inputs}
          path=""
          values={placeholders}
          filter={{}}
          included={included}
          onValues={setValues}
          onIncluded={setIncluded}
          connection={firstConnection}
        />
      );
  } else if (event) {
    body = (
      <>
        <fieldset className={styles.choice}>
          <legend>Values</legend>
          <label>
            <input
              type="radio"
              name="test-source"
              checked={chosenSource === 'recent'}
              disabled={events.length === 0}
              onChange={() => {
                setSource('recent');
              }}
            />{' '}
            A recent event
          </label>
          <label>
            <input
              type="radio"
              name="test-source"
              checked={chosenSource === 'placeholder'}
              onChange={() => {
                setSource('placeholder');
              }}
            />{' '}
            Placeholder values
          </label>
        </fieldset>
        {recent.isPending ? <Spinner label="Loading recent events" /> : null}
        {recent.isError ? (
          <LoadFailed
            what="recent events"
            onRetry={() => {
              void recent.refetch();
            }}
          />
        ) : null}
        {chosenSource === 'recent' && chosenEvent ? (
          <ul className={styles.recent} aria-label="Recent events">
            {events.map((recentEvent) => (
              <li key={recentEvent.id}>
                <label>
                  <input
                    type="radio"
                    name="recent-event"
                    checked={recentEvent.id === chosenEvent.id}
                    onChange={() => {
                      setPicked(recentEvent.id);
                    }}
                  />{' '}
                  <span className={styles.muted}>
                    <Time at={recentEvent.timestamp} />
                  </span>{' '}
                  {recentEvent.who === undefined ? null : <strong>{recentEvent.who}</strong>}{' '}
                  {recentEvent.summary}
                </label>
              </li>
            ))}
            <li>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  editValues(chosenEvent);
                }}
              >
                Edit values
              </Button>
            </li>
          </ul>
        ) : null}
        {chosenSource === 'placeholder' ? (
          <ValuesForm
            fields={event.payload.kind === 'object' ? event.payload.fields : {}}
            path=""
            values={placeholders}
            filter={trigger?.type === 'event' ? trigger.filter : {}}
            included={included}
            onValues={setValues}
            onIncluded={setIncluded}
            connection={firstConnection}
          />
        ) : null}
      </>
    );
  } else if (variable) {
    const type = variableType(variable.type);
    body = (
      <ValuesForm
        fields={{
          value: { type, optional: false, label: 'Value' },
          previous: { type, optional: false, label: 'Previous value' },
          ...(variable.scope === 'viewer'
            ? { user: { type: { kind: 'viewer' }, optional: false, label: 'Viewer' } }
            : {}),
        }}
        path=""
        values={placeholders}
        filter={{}}
        included={included}
        onValues={setValues}
        onIncluded={setIncluded}
        connection={firstConnection}
      />
    );
  } else {
    body = <p className={styles.muted}>This flow needs no values to start.</p>;
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Run ${flow.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={() => {
              void run();
            }}
          >
            Run for real
          </Button>
        </>
      }
    >
      <div className={styles.form}>
        <RunWarning />
        {flow.triggers.length > 1 ? (
          <Field label="Trigger">
            <Select
              options={flow.triggers.map((t, at) => ({
                value: String(at + 1),
                label: `${String(at + 1)}. ${triggerLabel(t, catalog, variables)}`,
              }))}
              value={String(entry + 1)}
              onChange={(next) => {
                choose(Number(next.target.value) - 1);
              }}
            />
          </Field>
        ) : null}
        {body}
      </div>
    </Dialog>
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A subflow's inputs as the fields of the values form. */
function inputFields(flow: Flow): Record<string, FlowField> {
  return Object.fromEntries(flow.inputs.map((param) => [param.name, paramField(param)]));
}

function inputDefaults(
  fields: Readonly<Record<string, FlowField>>,
  connection: string,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [name, sampleOf(field.type, name, connection)]),
  );
}

function defaultValues(
  event: CatalogTrigger | undefined,
  variable: Variable | undefined,
  connection: string,
): Record<string, unknown> {
  if (event) return placeholderPayload(event, connection);
  if (variable) {
    const type = variableType(variable.type);
    const sample = inputSample(type, 'value', connection);
    const platform = connection.split(':')[0] ?? 'twitch';
    return {
      value: sample,
      previous: sample,
      ...(variable.scope === 'viewer' ? { user: { ...TEST_VIEWER, platform, connection } } : {}),
    };
  }
  return {};
}

/** Optional fields (by path) the payload has. */
function optionalPathsIn(type: FlowType, value: unknown, path: string): string[] {
  if (type.kind !== 'object' || !isRecord(value)) return [];
  return Object.entries(type.fields).flatMap(([key, field]) => {
    const at = path === '' ? key : `${path}.${key}`;
    if (!(key in value)) return [];
    return [...(field.optional ? [at] : []), ...optionalPathsIn(field.type, value[key], at)];
  });
}

/** The values without the optional fields that aren't included. */
function withoutExcluded(
  type: FlowType,
  value: unknown,
  included: ReadonlySet<string>,
  path: string,
): unknown {
  if (type.kind !== 'object' || !isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    const at = path === '' ? key : `${path}.${key}`;
    const field = type.fields[key];
    if (field?.optional === true && !included.has(at)) continue;
    out[key] = field ? withoutExcluded(field.type, inner, included, at) : inner;
  }
  return out;
}

function ValuesForm({
  fields,
  path,
  values,
  filter,
  included,
  onValues,
  onIncluded,
  connection,
}: {
  readonly fields: Readonly<Record<string, FlowField>>;
  readonly path: string;
  readonly values: Record<string, unknown>;
  readonly filter: Readonly<Record<string, unknown>>;
  readonly included: ReadonlySet<string>;
  readonly onValues: (values: Record<string, unknown>) => void;
  readonly onIncluded: (included: ReadonlySet<string>) => void;
  readonly connection: string;
}) {
  return (
    <div className={styles.valuesForm}>
      {Object.entries(fields).map(([key, field]) => {
        const at = path === '' ? key : `${path}.${key}`;
        const fixedByFilter = path === '' && key in filter;
        const value = fixedByFilter ? filter[key] : values[key];
        const set = (next: unknown) => {
          onValues({ ...values, [key]: next });
        };
        const include = field.optional ? (
          <Checkbox
            label={`Include ${field.label}`}
            checked={included.has(at)}
            onCheckedChange={(checked) => {
              const next = new Set(included);
              if (checked) next.add(at);
              else next.delete(at);
              onIncluded(next);
              if (checked && values[key] === undefined)
                set(inputSample(field.type, key, connection));
            }}
          />
        ) : null;
        if (field.optional && !included.has(at)) return <div key={key}>{include}</div>;
        const type = field.type;
        if (type.kind === 'object' || type.kind === 'viewer') {
          const inner =
            type.kind === 'object'
              ? type.fields
              : ({
                  id: { type: { kind: 'text' }, optional: false, label: 'Id' },
                  login: { type: { kind: 'text' }, optional: false, label: 'Login' },
                  displayName: { type: { kind: 'text' }, optional: false, label: 'Display name' },
                  ...(path === '' && 'platform' in (isRecord(value) ? value : {})
                    ? {
                        platform: { type: { kind: 'text' }, optional: false, label: 'Platform' },
                        connection: {
                          type: { kind: 'connection' },
                          optional: false,
                          label: 'Connection',
                        },
                      }
                    : {}),
                  ...type.extra,
                } satisfies Record<string, FlowField>);
          return (
            <fieldset key={key} className={styles.valuesGroup}>
              <legend>{field.label}</legend>
              {include}
              <ValuesForm
                fields={inner}
                path={at}
                values={isRecord(value) ? value : {}}
                filter={{}}
                included={included}
                onValues={set}
                onIncluded={onIncluded}
                connection={connection}
              />
            </fieldset>
          );
        }
        return (
          <div key={key}>
            {include}
            <ValueInput
              label={at}
              title={field.label}
              type={type}
              value={value}
              disabled={fixedByFilter}
              help={fixedByFilter ? 'set by the filter' : undefined}
              onChange={set}
            />
          </div>
        );
      })}
    </div>
  );
}

function ValueInput({
  label,
  title,
  type,
  value,
  disabled,
  help,
  onChange,
}: {
  readonly label: string;
  readonly title: string;
  readonly type: FlowType;
  readonly value: unknown;
  readonly disabled: boolean;
  readonly help: string | undefined;
  readonly onChange: (value: unknown) => void;
}) {
  if (type.kind === 'yesno') {
    return (
      <Checkbox
        label={title}
        checked={value === true}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    );
  }
  if (type.kind === 'list' || type.kind === 'unsupported') {
    return (
      <p className={styles.muted}>
        {title}: {JSON.stringify(value ?? null)}
      </p>
    );
  }
  const shown = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  return (
    <Field label={title} {...(help === undefined ? {} : { help })}>
      <Input
        aria-label={label}
        type={type.kind === 'number' ? 'number' : 'text'}
        value={shown}
        disabled={disabled}
        onChange={(event) => {
          const raw = event.target.value;
          onChange(type.kind === 'number' ? Number(raw) : raw);
        }}
      />
    </Field>
  );
}
