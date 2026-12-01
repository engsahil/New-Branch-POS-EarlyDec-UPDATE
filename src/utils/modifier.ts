/**
 * Selected add-on/topping quantities.
 *
 * A modifier selection is one entry in a line's `toppings`/`addOns` array and
 * `price` is the price of ONE portion. Until now the entry carried no count,
 * so selecting an option twice was impossible: the checkbox only toggled
 * membership. Entries may now carry `quantity` (portions on one unit of the
 * line). Records written before the field existed read as one portion, so
 * stored orders, receipts, backups and their totals keep their exact meaning.
 *
 * These helpers are the single source of truth for that conversion, so the
 * cart, checkout, receipts and cost reporting cannot drift apart.
 */

import type { ID, Paisa } from '@/types/common';
import type { SelectedAddOn, SelectedTopping } from '@/types/domain';

export type SelectedModifier = SelectedTopping | SelectedAddOn;

/** Upper bound for one modifier selection; mirrors the line quantity cap. */
export const MAX_MODIFIER_QUANTITY = 999;

/**
 * Portions of a selected modifier. Absent, non-finite or out-of-range values
 * fall back to a single portion so a malformed record can never price
 * negatively or divide totals by an unsafe value.
 */
export function modifierQuantity(
  entry: Pick<SelectedModifier, 'quantity'> | null | undefined,
): number {
  const raw = entry?.quantity;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 1;
  return Math.min(MAX_MODIFIER_QUANTITY, Math.max(1, Math.floor(raw)));
}

/** Extended price of a selection: portion price × selected portions. */
export function modifierTotal(entry: SelectedModifier): Paisa {
  const price =
    typeof entry.price === 'number' && Number.isFinite(entry.price)
      ? Math.max(0, entry.price)
      : 0;
  return price * modifierQuantity(entry);
}

/** Matches a selection by stable id, falling back to name for legacy rows. */
export function modifierMatches(
  entry: SelectedModifier,
  ref: { id: ID; name: string },
): boolean {
  return entry.modifierId ? entry.modifierId === ref.id : entry.name === ref.name;
}

export function findSelectedModifier<T extends SelectedModifier>(
  entries: T[],
  ref: { id: ID; name: string },
): T | undefined {
  return entries.find((entry) => modifierMatches(entry, ref));
}

/**
 * Set the portion count of one modifier in a selection list.
 *
 * Zero (or less) removes the selection, which is what the minus control does
 * at one portion. An option that is not yet selected is added once. The
 * array is never mutated and an option is never duplicated: repeated
 * increases update the existing entry's quantity.
 */
export function setModifierQuantity<T extends SelectedModifier>(
  entries: T[],
  ref: { id: ID; name: string; price: Paisa },
  quantity: number,
): T[] {
  const index = entries.findIndex((entry) => modifierMatches(entry, ref));
  const next = Math.floor(Number.isFinite(quantity) ? quantity : 0);

  if (next <= 0) {
    return index === -1 ? entries : entries.filter((_, i) => i !== index);
  }

  const capped = Math.min(MAX_MODIFIER_QUANTITY, next);
  if (index === -1) {
    const added: SelectedModifier = {
      modifierId: ref.id,
      name: ref.name,
      price: ref.price,
      quantity: capped,
    };
    return [...entries, added as T];
  }

  return entries.map((entry, i) =>
    i === index ? { ...entry, quantity: capped } : entry,
  );
}

/** Step one modifier's quantity, removing the selection when it reaches zero. */
export function stepModifierQuantity<T extends SelectedModifier>(
  entries: T[],
  ref: { id: ID; name: string; price: Paisa },
  delta: number,
): T[] {
  const current = findSelectedModifier(entries, ref);
  const base = current ? modifierQuantity(current) : 0;
  return setModifierQuantity(entries, ref, base + Math.floor(delta));
}

/** Compact label for lists and confirmations: “Cheese ×2”, or just the name. */
export function modifierSummaryLabel(entry: SelectedModifier): string {
  const quantity = modifierQuantity(entry);
  return quantity > 1 ? `${entry.name} ×${quantity}` : entry.name;
}
