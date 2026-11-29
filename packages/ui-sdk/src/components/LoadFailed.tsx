import { Button } from './Button.tsx';
import { Notification } from './Notification.tsx';

export interface LoadFailedProps {
  /** What failed to load, in lower case ("commands"). */
  readonly what: string;
  readonly onRetry?: () => void;
}

/** The state of a page or section whose data failed to load. */
export function LoadFailed({ what, onRetry }: LoadFailedProps) {
  return (
    <Notification
      tone="danger"
      title={`Couldn't load ${what}.`}
      {...(onRetry === undefined ? {} : { action: <Button onClick={onRetry}>Try again</Button> })}
    />
  );
}
