import { Link, useLocation } from '@tanstack/react-router';
import { Menu as MenuIcon } from 'lucide-react';
import { Badge, IconButton, Menu, useUser } from '@petalbot/ui-sdk';
import { useDevAuth, useLeave } from '../app/context.ts';
import { HealthDot } from './HealthDot.tsx';
import styles from './TopBar.module.css';
import { UserMenu } from './UserMenu.tsx';

export function TopBar({ onMenu }: { readonly onMenu: () => void }) {
  const devAuth = useDevAuth();
  return (
    <header className={styles.topbar}>
      <IconButton className={styles.menuButton} label="Menu" icon={MenuIcon} onClick={onMenu} />
      <Link to="/" className={styles.logo}>
        ✿ PetalBot
      </Link>
      <span className={styles.spacer} />
      {devAuth ? <DevRoleSwitch /> : null}
      <HealthDot />
      <UserMenu />
    </header>
  );
}

/** Dev login only: switch between owner and mod without restarting the server. */
function DevRoleSwitch() {
  const user = useUser();
  const leave = useLeave();
  const other = user.role === 'owner' ? 'mod' : 'owner';
  const location = useLocation();
  const here = `${location.pathname}${location.searchStr}`;
  return (
    <Menu
      label={`dev login: ${user.role}`}
      trigger={
        <button type="button" className={styles.devLogin} aria-label={`dev login: ${user.role}`}>
          <Badge tone="warning">{`dev login: ${user.role}`}</Badge>
        </button>
      }
      items={[
        {
          label: `Switch to ${other}`,
          onSelect: () => {
            leave(`/auth/login?role=${other}&returnTo=${encodeURIComponent(here)}`);
          },
        },
      ]}
    />
  );
}
