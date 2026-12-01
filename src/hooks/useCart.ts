/**
 * Cart state for the POS.
 *
 * Held in component state rather than the database: an in-progress order is
 * not a business record until it is completed. Completion is what writes
 * permanently (see orderService.complete).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  calculateTotals,
  cartLineKey,
  dealLineKey,
  MAX_LINE_QUANTITY,
  orderService,
  type CartLine,
  type CartTotals,
} from '@/services/orderService';
import type { ID, Paisa } from '@/types/common';
import { createId } from '@/utils/id';
import type { SelectedAddOn, SelectedTopping } from '@/types/domain';
import { setModifierQuantity } from '@/utils/modifier';

export interface UseCartResult {
  lines: CartLine[];
  totals: CartTotals;
  isEmpty: boolean;
  /** Order-level discount currently applied (paisa). */
  discount: Paisa;
  setDiscount: (value: Paisa) => void;
  addLine: (input: {
    menuItemId: ID;
    itemPriceId: ID | null;
    name: string;
    sizeLabel: string;
    unitPrice: Paisa;
    /** Item-level discount percentage from the menu item, if any. */
    discountPercent?: number | null;
  }) => void;
  addDeal: (input: { dealId: ID; name: string; unitPrice: Paisa; version: string }) => void;
  setQuantity: (key: string, quantity: number) => void;
  incrementLine: (key: string) => void;
  decrementLine: (key: string) => void;
  removeLine: (key: string) => void;
  splitLine: (key: string) => void;
  updateLineToppings: (key: string, toppings: SelectedTopping[]) => void;
  updateLineAddOns: (key: string, addOns: SelectedAddOn[]) => void;
  /**
   * Set how many portions of one add-on/topping go on this line. Zero removes
   * the selection. The change still applies to exactly one unit of a grouped
   * line, so other split units are never touched.
   */
  setToppingQuantity: (
    key: string,
    ref: { id: ID; name: string; price: Paisa },
    quantity: number,
  ) => void;
  setAddOnQuantity: (
    key: string,
    ref: { id: ID; name: string; price: Paisa },
    quantity: number,
  ) => void;
  clear: () => void;
}

/** Separate one unit while preserving all existing selections and pricing. */
export function splitCartLine(lines: CartLine[], key: string, newKey: string): CartLine[] {
  const index = lines.findIndex((line) => line.key === key);
  const line = lines[index];
  if (!line || line.quantity < 2 || lines.some((item) => item.key === newKey)) return lines;
  const next = [...lines];
  next.splice(index, 1, { ...line, quantity: line.quantity - 1 },
    { ...line, key: newKey, quantity: 1, toppings: line.toppings.map((entry) => ({ ...entry })), addOns: line.addOns.map((entry) => ({ ...entry })) });
  return next;
}

/** Apply a modifier change to one unit, keeping the other units untouched. */
export function updateOneCartUnit(lines: CartLine[], key: string, newKey: string, changes: Partial<Pick<CartLine, 'toppings' | 'addOns'>>): CartLine[] {
  const index = lines.findIndex((line) => line.key === key);
  const line = lines[index];
  if (!line) return lines;
  if (line.quantity <= 1) return lines.map((item) => item.key === key ? { ...item, ...changes } : item);
  if (lines.some((item) => item.key === newKey)) return lines;
  const next = [...lines];
  next.splice(index, 1, { ...line, quantity: 1, ...changes }, { ...line, key: newKey, quantity: line.quantity - 1 });
  return next;
}

/** An added unit starts without the selected unit's customizations. */
export function incrementCartLine(lines: CartLine[], key: string, newKey: string): CartLine[] {
  const line = lines.find((item) => item.key === key);
  if (!line) return lines;
  if (line.toppings.length || line.addOns.length) {
    if (lines.some((item) => item.key === newKey)) return lines;
    return [...lines, { ...line, key: newKey, quantity: 1, toppings: [], addOns: [] }];
  }
  return lines.map((item) => item.key === key ? { ...item, quantity: Math.min(MAX_LINE_QUANTITY, item.quantity + 1) } : item);
}

export function useCart(): UseCartResult {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState<Paisa>(0);
  const [tax, setTax] = useState({ taxPercent: 0, taxInclusive: false });

  useEffect(() => {
    let active = true;
    void orderService.taxConfig().then((config) => {
      if (active) setTax(config);
    });
    return () => {
      active = false;
    };
  }, []);

  // An emptied cart never carries a discount into the next order.
  useEffect(() => {
    if (lines.length === 0) setDiscount(0);
  }, [lines.length]);

  const addLine = useCallback<UseCartResult['addLine']>((input) => {
    const key = cartLineKey(input.menuItemId, input.sizeLabel);

    setLines((prev) => {
      const existing = prev.find((line) => line.key === key && line.toppings.length === 0 && line.addOns.length === 0);

      if (existing) {
        return prev.map((line) =>
          line.key === existing.key
            ? {
                ...line,
                quantity: Math.min(MAX_LINE_QUANTITY, line.quantity + 1),
              }
            : line,
        );
      }

      return [
        ...prev,
        {
          ...input,
          key: prev.some((line) => line.key === key) ? `${key}::${createId()}` : key,
          kind: 'item' as const,
          dealId: null,
          quantity: 1,
          toppings: [],
          addOns: [],
        },
      ];
    });
  }, []);

  const addDeal = useCallback<UseCartResult['addDeal']>((input) => {
    const key = dealLineKey(input.dealId);

    setLines((prev) => {
      const existing = prev.find((line) => line.key === key && line.toppings.length === 0 && line.addOns.length === 0);
      if (existing) {
        return prev.map((line) =>
          line.key === existing.key
            ? {
                ...line,
                quantity: Math.min(MAX_LINE_QUANTITY, line.quantity + 1),
              }
            : line,
        );
      }

      return [
        ...prev,
        {
          key: prev.some((line) => line.key === key) ? `${key}::${createId()}` : key,
          kind: 'deal' as const,
          menuItemId: null,
          dealId: input.dealId,
          dealVersion: input.version,
          itemPriceId: null,
          name: input.name,
          sizeLabel: null,
          unitPrice: input.unitPrice,
          quantity: 1,
          toppings: [],
          addOns: [],
        },
      ];
    });
  }, []);

  const setQuantity = useCallback((key: string, quantity: number) => {
    const next = Math.floor(quantity);
    const newKey = `${key}::${createId()}`;
    setLines((prev) => {
      const line = prev.find((item) => item.key === key);
      if (!line) return prev;
      if (next <= 0) return prev.filter((item) => item.key !== key);
      if (next > line.quantity && (line.toppings.length || line.addOns.length)) {
        const added = Math.min(MAX_LINE_QUANTITY, next) - line.quantity;
        return added > 0 ? [...prev, { ...line, key: newKey, quantity: added, toppings: [], addOns: [] }] : prev;
      }
      return prev.map((item) => item.key === key ? { ...item, quantity: Math.min(MAX_LINE_QUANTITY, next) } : item);
    });
  }, []);

  const incrementLine = useCallback((key: string) => {
    const newKey = `${key}::${createId()}`;
    setLines((prev) => incrementCartLine(prev, key, newKey));
  }, []);

  const decrementLine = useCallback(
    (key: string) =>
      setLines((prev) =>
        prev
          .map((line) =>
            line.key === key ? { ...line, quantity: line.quantity - 1 } : line,
          )
          .filter((line) => line.quantity > 0),
      ),
    [],
  );

  const removeLine = useCallback(
    (key: string) => setLines((prev) => prev.filter((l) => l.key !== key)),
    [],
  );

  // Split one unit into a separate line, retaining its current modifiers.
  const splitLine = useCallback((key: string) => {
    const newKey = `${key}::${createId()}`;
    setLines((prev) => splitCartLine(prev, key, newKey));
  }, []);

  const updateLineToppings = useCallback((key: string, toppings: SelectedTopping[]) => {
    const newKey = `${key}::${createId()}`;
    setLines((prev) => updateOneCartUnit(prev, key, newKey, { toppings }));
  }, []);

  const updateLineAddOns = useCallback((key: string, addOns: SelectedAddOn[]) => {
    const newKey = `${key}::${createId()}`;
    setLines((prev) => updateOneCartUnit(prev, key, newKey, { addOns }));
  }, []);

  const setToppingQuantity = useCallback<UseCartResult['setToppingQuantity']>(
    (key, ref, quantity) => {
      const newKey = `${key}::${createId()}`;
      setLines((prev) => {
        const line = prev.find((item) => item.key === key);
        if (!line) return prev;
        const toppings = setModifierQuantity(line.toppings, ref, quantity);
        if (toppings === line.toppings) return prev;
        return updateOneCartUnit(prev, key, newKey, { toppings });
      });
    },
    [],
  );

  const setAddOnQuantity = useCallback<UseCartResult['setAddOnQuantity']>(
    (key, ref, quantity) => {
      const newKey = `${key}::${createId()}`;
      setLines((prev) => {
        const line = prev.find((item) => item.key === key);
        if (!line) return prev;
        const addOns = setModifierQuantity(line.addOns, ref, quantity);
        if (addOns === line.addOns) return prev;
        return updateOneCartUnit(prev, key, newKey, { addOns });
      });
    },
    [],
  );

  const clear = useCallback(() => setLines([]), []);

  const totals = useMemo(
    () => calculateTotals(lines, tax.taxPercent, tax.taxInclusive, discount),
    [lines, tax, discount],
  );

  return {
    lines,
    totals,
    isEmpty: lines.length === 0,
    discount,
    setDiscount,
    addLine,
    addDeal,
    setQuantity,
    incrementLine,
    decrementLine,
    removeLine,
    splitLine,
    updateLineToppings,
    updateLineAddOns,
    setToppingQuantity,
    setAddOnQuantity,
    clear,
  };
}
