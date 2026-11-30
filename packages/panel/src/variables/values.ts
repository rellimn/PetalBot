/** A variable value as the Variables page shows it: yes/no, numbers and text. */
export const shownValue = (value: unknown): string =>
  typeof value === 'boolean'
    ? value
      ? 'yes'
      : 'no'
    : typeof value === 'number' || typeof value === 'string'
      ? String(value)
      : '';
