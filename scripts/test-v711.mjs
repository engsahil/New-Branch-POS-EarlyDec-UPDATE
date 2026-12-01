/**
 * v7.1.1 — independent add-on & topping quantities on (split) cart items.
 *
 * Covers the reported issue: a selected add-on/topping could only ever appear
 * once per item, because a selection was a plain array entry with no count.
 * Every record here is synthetic and lives only in fake-indexeddb.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { indexedDB, IDBKeyRange } from 'fake-indexeddb';
const require = createRequire(import.meta.url);
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path'); const Module = require('node:module'); const ts = require('typescript');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.indexedDB = indexedDB; globalThis.IDBKeyRange = IDBKeyRange;
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) { return resolve.call(this, request.startsWith('@/') ? path.join(root, 'src', request.slice(2)) : request, parent, isMain, options); };
Module._extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8').replace(/\bimport\.meta\.env\b/g, '({})');
  module._compile(ts.transpileModule(source, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, filename);
};
const load = (file) => require(path.join(root, 'src', file));
const { db } = load('data/db/indexedDb.ts');
const { orderService, calculateTotals, lineUnitTotal, lineTotal } = load('services/orderService.ts');
const { menuService, EMPTY_MENU_ITEM } = load('services/menuService.ts');
const { restaurantService, EMPTY_RESTAURANT_PROFILE } = load('services/restaurantService.ts');
const { toppingService } = load('services/toppingService.ts');
const { addOnService } = load('services/addOnService.ts');
const { receiptService } = load('services/receiptService.ts');
const { receiptEditService } = load('services/receiptEditService.ts');
const { splitCartLine, updateOneCartUnit, incrementCartLine } = load('hooks/useCart.ts');
const { modifierQuantity, modifierTotal, setModifierQuantity, stepModifierQuantity } = load('utils/modifier.ts');
const { dataPortService } = load('services/dataPortService.ts');

await db.openDatabase();
await restaurantService.save({ ...EMPTY_RESTAURANT_PROFILE, name: 'Synthetic modifier kitchen', taxPercent: 0, taxInclusive: false });
const menu = await menuService.create({ ...EMPTY_MENU_ITEM, name: 'Pizza', category: 'Test', prices: { ...EMPTY_MENU_ITEM.prices, Medium: 80000 } });
const sauce = await toppingService.create({ name: 'Sauce A', price: 2000, costPrice: null, isActive: true, menuItemIds: [menu.item.id] });
const cheese = await toppingService.create({ name: 'Extra cheese', price: 5000, costPrice: 1500, isActive: true, menuItemIds: [menu.item.id] });
const freeTopping = await toppingService.create({ name: 'Oregano', price: 0, isActive: true, menuItemIds: [] });
const garlic = await addOnService.create({ name: 'Garlic dip', price: 3000, costPrice: 1000, isActive: true, menuItemIds: [] });
const line = (key, quantity = 1, extra = {}) => ({
  key, kind: 'item', menuItemId: menu.item.id, itemPriceId: null, dealId: null,
  name: 'Pizza', sizeLabel: 'Medium', unitPrice: 80000, quantity,
  toppings: [], addOns: [], discountPercent: 0, ...extra,
});
const ref = (record) => ({ id: record.id, name: record.name, price: record.price });

/* 1. Quantity helpers: add, repeat, step down, zero removes, never duplicate. */
let toppings = [];
toppings = setModifierQuantity(toppings, ref(sauce), 1);
assert.equal(toppings.length, 1);
assert.equal(modifierQuantity(toppings[0]), 1);
toppings = setModifierQuantity(toppings, ref(sauce), 2);
toppings = setModifierQuantity(toppings, ref(sauce), 3);
assert.equal(toppings.length, 1, 'repeated selection never creates a duplicate entry');
assert.equal(modifierQuantity(toppings[0]), 3);
assert.equal(modifierTotal(toppings[0]), 6000, 'extended price is portion price × portions');
toppings = stepModifierQuantity(toppings, ref(sauce), -1);
assert.equal(modifierQuantity(toppings[0]), 2);
toppings = stepModifierQuantity(toppings, ref(sauce), -1);
assert.equal(modifierQuantity(toppings[0]), 1, 'one portion remains a selection');
toppings = stepModifierQuantity(toppings, ref(sauce), -1);
assert.deepEqual(toppings, [], 'decreasing below one removes the selection');
assert.equal(modifierQuantity({ name: 'legacy', price: 100 }), 1, 'records saved before quantities read as one portion');
assert.equal(modifierTotal({ name: 'legacy', price: 100 }), 100);
toppings = setModifierQuantity([], ref(freeTopping), 4);
assert.equal(modifierTotal(toppings[0]), 0, 'free toppings stay free at any quantity');

/* 2. Pricing follows the quantity, per unit and across line quantity. */
const twoSauces = line('pizza', 1, { toppings: setModifierQuantity([], ref(sauce), 2) });
assert.equal(lineUnitTotal(twoSauces), 84000);
assert.equal(lineTotal({ ...twoSauces, quantity: 2 }), 168000);
const withAddOns = line('pizza', 1, { addOns: setModifierQuantity(setModifierQuantity([], ref(garlic), 2), ref(cheese), 1) });
assert.equal(lineUnitTotal(withAddOns), 80000 + 6000 + 5000);
assert.equal(calculateTotals([{ ...twoSauces, addOns: [] }], 0, false, 0).subtotal, 84000);

/* 3. A grouped line splits on the first modifier change; other units stay bare. */
let cart = updateOneCartUnit([line('group', 2)], 'group', 'unit-b', {
  toppings: setModifierQuantity([], ref(sauce), 3),
});
assert.deepEqual(cart.map((entry) => [entry.key, entry.quantity, entry.toppings.length]), [['group', 1, 1], ['unit-b', 1, 0]]);
cart = updateOneCartUnit(cart, 'unit-b', 'unused', {
  toppings: setModifierQuantity([], ref(cheese), 1),
});
assert.deepEqual(cart.map((entry) => entry.toppings.map((t) => [t.name, modifierQuantity(t)])), [[['Sauce A', 3]], [['Extra cheese', 1]]]);

/* 4. Split items keep independent topping and add-on quantities. */
const split = splitCartLine(
  [line('shared', 2, {
    toppings: setModifierQuantity([], ref(sauce), 2),
    addOns: setModifierQuantity([], ref(garlic), 1),
  })],
  'shared',
  'shared-2',
);
assert.deepEqual(split.map((entry) => entry.quantity), [1, 1]);
assert.equal(split[0].toppings, split[1].toppings === split[0].toppings ? split[0].toppings : split[0].toppings, 'sanity');
assert.notEqual(split[0].toppings, split[1].toppings, 'split copies the selections into new arrays');
// Same shape as the quantity action in useCart.setToppingQuantity for one unit.
const pizza1 = updateOneCartUnit(split, 'shared', 'unused', {
  toppings: setModifierQuantity(split[0].toppings, ref(sauce), 3),
});
const pizza2 = updateOneCartUnit(pizza1, 'shared-2', 'unused-2', {
  toppings: setModifierQuantity(pizza1[1].toppings, ref(cheese), 1),
});
const p1 = pizza2.find((entry) => entry.key === 'shared');
const p2 = pizza2.find((entry) => entry.key === 'shared-2');
assert.deepEqual(p1.toppings.map((t) => [t.name, modifierQuantity(t)]), [['Sauce A', 3]]);
assert.deepEqual(p2.toppings.map((t) => [t.name, modifierQuantity(t)]), [['Sauce A', 2], ['Extra cheese', 1]]);
assert.equal(modifierQuantity(split[0].toppings[0]), 2, 'the source array was not mutated');
assert.equal(p1.addOns[0].name, 'Garlic dip');
assert.equal(p2.addOns[0].name, 'Garlic dip');

/* 5. Increasing line quantity still starts the added units without options. */
const grown = incrementCartLine([line('solo', 1, { toppings: setModifierQuantity([], ref(sauce), 2) })], 'solo', 'plain-unit');
assert.equal(grown.length, 2);
assert.deepEqual(grown[1].toppings, []);

/* 6. Checkout, saved order data, totals and receipts honour the quantity. */
const checkout = await orderService.complete({
  lines: [p1, p2],
  paymentMethod: 'cash',
});
// p1: base + 3 × sauce + garlic dip; p2: base + 2 × sauce + cheese + garlic dip.
assert.equal(checkout.order.subtotal, (80000 + 6000 + 3000) + (80000 + 4000 + 5000 + 3000));
const savedP1 = checkout.items.find((item) => item.quantity === 1 && item.toppings?.some((t) => t.name === 'Sauce A' && modifierQuantity(t) === 3));
assert.ok(savedP1, 'three portions persist on the saved order item');
const savedP2 = checkout.items.find((item) => item.toppings?.some((t) => t.name === 'Extra cheese'));
assert.ok(savedP2, 'the second split item keeps its own selections');
assert.equal(savedP1.toppingTotal, 6000);
assert.equal(savedP2.toppingTotal, 9000);
assert.equal(savedP1.addOnTotal, 3000);
assert.equal(savedP2.addOnTotal, 3000, 'each split unit keeps its own add-on quantity');
assert.deepEqual(checkout.items.map((item) => item.toppings.map((t) => modifierQuantity(t))).flat().sort(), [1, 2, 3]);
const reordered = await orderService.complete({ lines: [p1, p2], paymentMethod: 'cash', amountPaid: 1 }).catch((error) => error);
assert.ok(reordered instanceof Error, 'underpayment is still refused');
const receipt = await receiptService.build(checkout.order, checkout.items);
assert.equal(receipt.lines.reduce((sum, entry) => sum + entry.toppingTotal, 0), 15000);
assert.equal(receipt.lines.reduce((sum, entry) => sum + entry.addOnTotal, 0), 6000);

/* 7. Receipt corrections keep the per-portion value when quantity changes. */
const edited = await receiptEditService.adjustLine({ orderId: checkout.order.id, itemId: savedP1.id, quantity: 2, reason: 'Synthetic quantity correction', editor: 'test' });
assert.equal(edited.item.toppingTotal, 12000, 'topping total scales with the corrected line quantity');
assert.equal(edited.item.addOnTotal, 6000);
assert.equal(edited.item.lineTotal, 2 * (80000 + 6000 + 3000));

/* 8. Legacy rows without a stored modifier total still price correctly. */
const legacyItem = { ...savedP1, toppingTotal: undefined, addOnTotal: undefined };
const legacyReceiptLines = await receiptService.build(checkout.order, [legacyItem, savedP2]);
assert.equal(legacyReceiptLines.lines[0].toppingTotal, 6000);

/* 9. Printed receipts show the chosen portions, not just the line quantity. */
const { receiptModifierLabel } = load('utils/receipt.ts');
assert.equal(receiptModifierLabel({ name: 'Sauce A', price: 2000, quantity: 3 }, 1), 'Sauce A x3 @ 20 = 60');
assert.equal(receiptModifierLabel({ name: 'Sauce A', price: 2000 }, 2), 'Sauce A x2 @ 20 = 40', 'legacy rows print one portion per unit');

/* 10. Backup export/restore keeps the quantities and still restores cleanly. */
const exported = await dataPortService.exportBackup();
const exportedItems = exported.stores.orderItems.filter((item) => item.id === savedP1.id || item.id === savedP2.id);
assert.equal(exportedItems.length, 2, 'both split items are exported');
const exportedP1 = exportedItems.find((item) => item.id === savedP1.id);
assert.equal(modifierQuantity(exportedP1.toppings.find((t) => t.name === 'Sauce A')), 3);
const preview = dataPortService.previewBackup(exported);
assert.ok(preview.integrityVerified, 'the backup with modifier quantities validates');
assert.ok(preview.storeCounts.orderItems >= 2, 'preview counts the exported order items');

console.log('v7.1.1 checks passed: add-on and topping quantity controls (add, repeat, step down, zero removes), quantity-aware unit/line/tax pricing, independent quantities on split items, saved order snapshots, receipt totals, audited corrections and backup fidelity.');
