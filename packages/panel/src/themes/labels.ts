import type { SelectOption } from '@petalbot/ui-sdk';
import type { TokenGroup } from '../app/endpoints.ts';

export const GROUP_LABELS: Readonly<Record<TokenGroup, string>> = {
  colors: 'Colors',
  fonts: 'Fonts',
  sizes: 'Sizes',
  spacing: 'Spacing',
  radius: 'Radius',
};

export const KIND_OPTIONS: readonly SelectOption[] = [
  { value: 'color', label: 'Color' },
  { value: 'size', label: 'Size' },
  { value: 'font', label: 'Font' },
  { value: 'other', label: 'Other' },
];
