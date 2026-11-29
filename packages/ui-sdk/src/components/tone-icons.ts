import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from 'lucide-react';

/** The icon each message tone shows (banners, notifications, toasts). */
export const TONE_ICONS: Readonly<Record<'info' | 'success' | 'warning' | 'danger', LucideIcon>> = {
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  danger: CircleAlert,
};
