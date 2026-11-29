import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { localTimeZone } from '@petalbot/flows';
import { Button, Card, Field, Select, Spinner, useApi, useToast } from '@petalbot/ui-sdk';
import {
  instanceSettingsKey,
  saveInstanceSettings,
  useInstanceSettings,
} from '../app/instance-settings.ts';
import { OwnerOnly } from '../app/OwnerOnly.tsx';
import { errorText } from '../plugins/actions.tsx';
import styles from './admin.module.css';
import { PageHeader } from '../shell/PageHeader.tsx';

/** The browser's zones, plus UTC and the stored one (its list may name a zone differently). */
const zones = (current: string): string[] => {
  const known = Intl.supportedValuesOf('timeZone');
  return [...new Set([current, 'UTC', ...known])].toSorted();
};

/** Admin > Settings: instance-wide settings, owners only. */
export function InstanceSettingsPage() {
  return (
    <OwnerOnly>
      <SettingsContent />
    </OwnerOnly>
  );
}

function SettingsContent() {
  const settings = useInstanceSettings();
  return (
    <div className={styles.page}>
      <PageHeader title="Settings" pinKey="/settings" />
      {settings.data === undefined ? (
        <Spinner label="Loading the settings" />
      ) : (
        <TimeZoneCard current={settings.data.timeZone} />
      )}
    </div>
  );
}

function TimeZoneCard({ current }: { readonly current: string }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [zone, setZone] = useState(current);
  const save = useMutation({
    mutationFn: () => saveInstanceSettings(api, { timeZone: zone }),
    onSuccess: (saved) => {
      queryClient.setQueryData(instanceSettingsKey, saved);
      toast({ title: 'Settings saved', tone: 'success' });
    },
    onError: (error) => {
      toast({ title: 'Settings not saved', description: errorText(error), tone: 'danger' });
    },
  });
  return (
    <Card title="Time">
      <Field label="Time zone" help="Used to read and show times in flows and commands.">
        <Select
          options={zones(current).map((name) => ({
            value: name,
            label: name === localTimeZone() ? `${name} (this server)` : name,
          }))}
          value={zone}
          onChange={(event) => {
            setZone(event.target.value);
          }}
        />
      </Field>
      <div>
        <Button
          variant="primary"
          loading={save.isPending}
          disabled={zone === current}
          onClick={() => {
            save.mutate();
          }}
        >
          Save
        </Button>
      </div>
    </Card>
  );
}
