import { Alert, Info, Success, Warning } from '../icons/icons.generated.ts';
import type { MaterialIcon } from '../icons/make-icon.tsx';

/** The icon each message tone shows (banners, notifications, toasts). */
export const TONE_ICONS: Readonly<Record<'info' | 'success' | 'warning' | 'danger', MaterialIcon>> =
  {
    info: Info,
    success: Success,
    warning: Warning,
    danger: Alert,
  };
