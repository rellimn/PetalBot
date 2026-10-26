import { Link } from '@tanstack/react-router';
import { Button, Dialog } from '@petalbot/ui-sdk';
import styles from './flows.module.css';

/** Instead of a delete that would be refused: who uses it, as links. */
export function InUseDialog({
  name,
  users,
  others = [],
  onClose,
}: {
  readonly name: string;
  readonly users: readonly { readonly id: string; readonly name: string }[];
  /** Users that aren't flows, like a command (`!deaths`). */
  readonly others?: readonly string[];
  readonly onClose: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Can't delete ${name}`}
      footer={
        <Button variant="primary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className={styles.form}>
        <p>
          {others.length > 0 ? 'Remove it from these first:' : 'Remove it from these flows first:'}
        </p>
        <ul className={styles.outputs}>
          {users.map((user) => (
            <li key={user.id}>
              <Link to="/flows/$flowId" params={{ flowId: user.id }} onClick={onClose}>
                {user.name}
              </Link>
            </li>
          ))}
          {others.map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}
