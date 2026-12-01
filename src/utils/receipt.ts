import type { OrderType, OrderStatus, SelectedAddOn, SelectedTopping } from '@/types/domain';
import { formatMoney } from './currency';
import { modifierQuantity } from './modifier';

/** Consistent human-readable order type for customer and kitchen receipts. */
export function receiptOrderTypeLabel(type: OrderType): string {
  switch (type) {
    case 'dine-in':
      return 'Dine-In';
    case 'delivery':
      return 'Delivery';
    default:
      return 'Takeaway';
  }
}

/**
 * A modifier price is per portion; the extended price covers every chosen
 * portion on every unit of the line (one portion for older saved rows).
 */
export function receiptModifierLabel(entry: SelectedTopping | SelectedAddOn, quantity: number): string {
  const portions = modifierQuantity(entry) * (Number.isFinite(quantity) ? Math.max(0, Math.floor(quantity)) : 0);
  return `${entry.name} x${portions} @ ${formatMoney(entry.price, { withSymbol: false })} = ${formatMoney(entry.price * portions, { withSymbol: false })}`;
}
export function receiptStatusLabel(status: OrderStatus): string | null {
  return status === 'cancelled' ? 'CANCELLED — NOT A VALID SALE' : status === 'refunded' ? 'REFUNDED — ORIGINAL RECEIPT' : null;
}
