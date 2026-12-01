import { Status, type PluginInfo } from '@petalbot/ui-sdk';
import styles from './admin.module.css';

/** Marks only what is off: a running plugin shows nothing. */
export function StateMark({ info }: { readonly info: PluginInfo }) {
  switch (info.state) {
    case 'running':
      return info.degraded ? <Status tone="warning">Degraded</Status> : null;
    case 'failed':
      return <Status tone="danger">Failed</Status>;
    case 'disabled':
      return <Status tone="off">Disabled</Status>;
    case 'starting':
      return <span className={styles.muted}>Starting...</span>;
    case 'stopping':
      return <span className={styles.muted}>Stopping...</span>;
  }
}
