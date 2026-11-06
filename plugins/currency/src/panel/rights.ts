/**
 * What the panel user may do with currencies (the server checks again).
 */
import { usePermission, useUser } from '@petalbot/ui-sdk';
import type { Currency } from '../model.ts';

export interface Rights {
  /** Edit and delete currencies (owners always). */
  readonly edit: boolean;
  readonly create: boolean;
  /** Import and export. */
  readonly transfer: boolean;
  /** Adjust balances and handle unclaimed ones of `currency`. */
  readonly adjust: (currency: Currency) => boolean;
}

export function useRights(): Rights {
  const owner = useUser().role === 'owner';
  const edit = usePermission('currency.editCurrencies');
  const create = usePermission('currency.createCurrencies');
  const transfer = usePermission('currency.transfer');
  return {
    edit,
    create,
    transfer,
    adjust: (currency) => owner || edit || currency.modsAdjust,
  };
}
