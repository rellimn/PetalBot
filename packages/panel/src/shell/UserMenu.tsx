import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import {
  Button,
  Field,
  Popover,
  Select,
  useApi,
  useToast,
  useUser,
  type ColorMode,
  type Density,
} from '@petalbot/ui-sdk';
import { useLeave } from '../app/context.ts';
import { usePreferences, useSavePreferences } from '../app/preferences.ts';
import { errorText } from '../plugins/actions.tsx';
import styles from './TopBar.module.css';

export function UserMenu() {
  const user = useUser();
  const api = useApi();
  const toast = useToast();
  const leave = useLeave();
  const preferences = usePreferences();
  const save = useSavePreferences();
  const [loggingOut, setLoggingOut] = useState(false);

  const logOut = async (): Promise<void> => {
    setLoggingOut(true);
    try {
      await api.post('/auth/logout');
      leave('/');
    } catch (error) {
      setLoggingOut(false);
      toast({ title: 'Logging out failed', description: errorText(error), tone: 'danger' });
    }
  };

  return (
    <Popover
      label="Account and appearance"
      trigger={
        <button type="button" className={styles.user}>
          <span className={styles.userName}>{user.name}</span>
          <ChevronDown size={16} aria-hidden />
        </button>
      }
    >
      <p className={styles.popoverText}>
        Logged in as <strong>{user.name}</strong> ({user.role})
      </p>
      <Field label="Mode">
        <Select
          value={preferences.mode}
          options={[
            { value: 'system', label: 'Follow the system' },
            { value: 'dark', label: 'Always dark' },
            { value: 'light', label: 'Always light' },
          ]}
          onChange={(event) => {
            save({ ...preferences, mode: event.target.value as ColorMode });
          }}
        />
      </Field>
      <Field label="Density">
        <Select
          value={preferences.density}
          options={[
            { value: 'comfortable', label: 'Comfortable' },
            { value: 'compact', label: 'Compact' },
          ]}
          onChange={(event) => {
            save({ ...preferences, density: event.target.value as Density });
          }}
        />
      </Field>
      <Button
        variant="ghost"
        loading={loggingOut}
        onClick={() => {
          void logOut();
        }}
      >
        Log out
      </Button>
    </Popover>
  );
}
