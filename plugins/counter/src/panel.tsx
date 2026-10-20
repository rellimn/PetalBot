/**
 * The counter's panel: the Counters page and the dashboard widget.
 *
 * Runs in the browser, loaded by the PetalBot panel. It may import the contract, the client and
 * @petalbot/ui-sdk, never server code. Components use ui-sdk components and this file's CSS
 * module (no Tailwind), so they follow the user's color scheme and density.
 *
 * Guide: docs/plugin-guide.md#6-the-panel.
 * Read next: src/overlays/display.tsx.
 */
import { useState } from 'react';
import { Hash } from 'lucide-react';
import {
  Button,
  Card,
  ConfirmButton,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Numeric,
  Spinner,
  definePanel,
  type WidgetProps,
} from '@petalbot/ui-sdk';
import { api } from './client.ts';
import { counterContract, type Counter } from './contract.ts';
import styles from './panel.module.css';

/**
 * One counter with its actions. Mutations raise their own toasts on failure, worded by the
 * client's `failures`. `presentFailure` overrides that here, because the row knows the name.
 *
 * The buttons answer at once, each in its own way: +step bounces (the value follows a moment
 * later through counter.changed), Reset asks for a second click and spins only when slow, and
 * Remove asks in a dialog because it can't be undone.
 */
function CounterRow({ counter }: { readonly counter: Counter }) {
  const presentFailure = () => `${counter.name} no longer exists. `;
  const increment = api.counter.increment.useMutation({ error: 'Could not count', presentFailure });
  const reset = api.counter.reset.useMutation({ error: 'Could not reset', presentFailure });
  const remove = api.counter.remove.useMutation({
    presentFailure,
    success: `Removed ${counter.name}`,
    error: 'Could not remove',
  });
  const [removing, setRemoving] = useState(false);
  const step = `+${String(counter.step)}`;
  return (
    <div className={styles.row}>
      <span className={styles.name}>{counter.name}</span>
      <span className={styles.value}>
        <Numeric>{counter.value}</Numeric>
      </span>
      <div className={styles.actions}>
        <Button
          variant="primary"
          size="sm"
          feedback="bounce"
          aria-label={`${step} ${counter.name}`}
          onClick={() => {
            increment.mutate({ counter: counter.id });
          }}
        >
          {step}
        </Button>
        <ConfirmButton
          size="sm"
          confirmLabel="Confirm reset"
          loading={reset.isPending}
          loadingDelay={300}
          onConfirm={() => {
            reset.mutate({ counter: counter.id });
          }}
        >
          Reset
        </ConfirmButton>
        <Button
          size="sm"
          variant="danger"
          onClick={() => {
            setRemoving(true);
          }}
        >
          Remove
        </Button>
      </div>
      {removing ? (
        <ConfirmDialog
          open
          title={`Remove ${counter.name}?`}
          message="Its value is deleted. Widgets and overlays that show it go empty."
          confirmLabel="Remove"
          tone="danger"
          busy={remove.isPending}
          onConfirm={() => {
            remove.mutate(
              { counter: counter.id },
              {
                onSettled: () => {
                  setRemoving(false);
                },
              },
            );
          }}
          onCancel={() => {
            setRemoving(false);
          }}
        />
      ) : null}
    </div>
  );
}

/** A name field and a Create button; a duplicate name comes back as a validation error. */
function CreateCounter() {
  const create = api.counter.create.useMutation({ error: 'Could not create the counter' });
  const [name, setName] = useState('');
  return (
    <form
      className={styles.create}
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate(
          { name },
          {
            onSuccess: () => {
              setName('');
            },
          },
        );
      }}
    >
      <Field label="New counter">
        <Input
          value={name}
          maxLength={40}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </Field>
      <Button
        type="submit"
        variant="primary"
        loading={create.isPending}
        disabled={name.trim() === ''}
      >
        Create
      </Button>
    </form>
  );
}

function CountersPage() {
  // Live through the client definition: refetched on listChanged, patched on changed.
  const counters = api.counter.list.useQuery();
  return (
    <Card title="Counters">
      {counters.isPending ? <Spinner label="Loading counters" /> : null}
      {counters.data?.length === 0 ? <EmptyState title="No counters yet" /> : null}
      {counters.data?.map((counter) => (
        <CounterRow key={counter.id} counter={counter} />
      ))}
      <CreateCounter />
    </Card>
  );
}

/**
 * The dashboard widget. Each placed instance has its own config: the counter picked with
 * choice('counter.options'). The dashboard titles it "Counter · <name>" by itself.
 */
function CounterWidget({ config }: WidgetProps<typeof counterContract, 'value'>) {
  const counter = api.counter.get.useQuery({ counter: config.counter });
  const increment = api.counter.increment.useMutation({ error: 'Could not count' });
  if (counter.isPending) return <Spinner label="Loading the counter" />;
  // null, not an error: the counter was deleted after this widget was placed.
  if (counter.data === null || counter.data === undefined) {
    return <p className={styles.muted}>This counter was deleted</p>;
  }
  return (
    <div className={styles.widget}>
      <span className={styles.value}>
        <Numeric>{counter.data.value}</Numeric>
      </span>
      <Button
        size="sm"
        feedback="bounce"
        onClick={() => {
          increment.mutate({ counter: config.counter });
        }}
      >
        {`+${String(counter.data.step)}`}
      </Button>
    </div>
  );
}

export default definePanel(counterContract, {
  pages: [
    { path: 'counter', title: 'Counters', icon: Hash, minRole: 'mod', component: CountersPage },
  ],
  // Keys must match the contract's widgets; the config type comes from there.
  widgets: {
    value: {
      title: 'Counter',
      description: 'An example for plugin authors. To count things on stream, use variables.',
      minRole: 'mod',
      component: CounterWidget,
    },
  },
  // No custom settings form: the generated one handles `step` well enough.
});
