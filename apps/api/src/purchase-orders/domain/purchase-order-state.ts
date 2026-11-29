import { ConflictException } from '@nestjs/common';

export type OrderStatus =
  | 'DRAFT'
  | 'OPEN'
  | 'PARTIALLY_RECEIVED'
  | 'CLOSED'
  | 'CANCELLED';
export type OrderOrigin = 'ETL_IMPORTED' | 'APP_CREATED';

/**
 * Orders imported by the ETL are read-only for editing and cancelling. They
 * still accept goods receipts and invoices, which never change the order.
 */
export function assertAppOwned(order: { origin: OrderOrigin }): void {
  if (order.origin !== 'APP_CREATED') {
    throw new ConflictException({
      code: 'PURCHASE_ORDER_READ_ONLY_ETL',
      message:
        'Purchase orders imported by the ETL are read-only. Goods receipts can still be recorded.',
    });
  }
}

export function canReceive(status: OrderStatus): boolean {
  return status === 'OPEN' || status === 'PARTIALLY_RECEIVED';
}

export function canInvoice(status: OrderStatus): boolean {
  return status !== 'DRAFT' && status !== 'CANCELLED';
}

/** Actions the UI may offer; the backend re-checks every one of them. */
export function allowedActions(order: {
  origin: OrderOrigin;
  status: OrderStatus;
}): string[] {
  const actions: string[] = [];
  if (canReceive(order.status)) {
    actions.push('RECORD_RECEIPT');
  }
  if (order.origin === 'APP_CREATED') {
    if (order.status === 'DRAFT') {
      actions.push('EDIT', 'REPLACE_LINES', 'ISSUE', 'CANCEL');
    } else if (order.status === 'OPEN') {
      actions.push('EDIT_EXPECTED_DATE', 'CANCEL', 'CLOSE');
    } else if (order.status === 'PARTIALLY_RECEIVED') {
      actions.push('CLOSE');
    }
  }
  return actions;
}
