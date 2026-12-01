import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { localTimeZone } from '@petalbot/flows';
import {
  Field,
  LoadFailed,
  Select,
  Spinner,
  Surface,
  SurfaceSection,
  useApi,
  useToast,
} from '@petalbot/ui-sdk';
import {
  instanceSettingsKey,
  saveInstanceSettings,
  useInstanceSettings,
} from '../app/instance-settings.ts';
import { errorText } from '../plugins/actions.tsx';

/** The browser's zones, plus UTC and the stored one (its list may name a zone differently). */
const zones = (current: string): string[] => {
  const known = Intl.supportedValuesOf('timeZone');
  return [...new Set([current, 'UTC', ...known])].toSorted();
};

/** System > Settings > General: the instance-wide settings. */
export function GeneralSettings() {
  const settings = useInstanceSettings();
  if (settings.data === undefined) {
    return settings.isError ? (
      <LoadFailed
        what="the settings"
        onRetry={() => {
          void settings.refetch();
        }}
      />
    ) : (
      <Spinner label="Loading the settings" />
    );
  }
  return <GeneralForm current={settings.data.timeZone} />;
}

function GeneralForm({ current }: { readonly current: string }) {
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
    <Surface
      title="General"
      save={{
        dirty: zone !== current,
        saving: save.isPending,
        onSave: async () => {
          try {
            await save.mutateAsync();
            return true;
          } catch {
            return false;
          }
        },
        onDiscard: () => {
          setZone(current);
        },
      }}
    >
      <SurfaceSection>
        <Field
          label="Time zone"
          info="Scheduled flows run and commands read and show times in this zone. Panel times always use your browser's zone."
        >
          <Select
            options={zones(current).map((name) => ({
              value: name,
              label: name === localTimeZone() ? `${name} (this browser)` : name,
            }))}
            value={zone}
            onChange={(event) => {
              setZone(event.target.value);
            }}
          />
        </Field>
      </SurfaceSection>
    </Surface>
  );
}
