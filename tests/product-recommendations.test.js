import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { pickRandomProducts, toCartItem, isProductAdded, addProductToCart } from '../src/services/productRecommendations.js';
import { cartService } from '../src/services/cartService.js';

const product = (id, price = '278', variantId = Date.now()) => ({
  id: String(id), name: 'Same product name',
  verients: [{ id: variantId, name: 'Same product name', color: 'default', size: 'default', storage: '', selling_price: price, mrp: '4155', img1: `https://example.test/${id}.jpg`, features: '<p>Product details</p>' }],
});
const originals = new Map(['localStorage', 'window'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
let values, events;
beforeEach(() => {
  values = new Map(); events = [];
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { dispatchEvent: (event) => events.push(event.type) } });
});
afterEach(() => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

test('random recommendations include eight unique other products without mutating the catalogue', () => {
  const products = Array.from({ length: 51 }, (_, i) => product(i + 1));
  const originalIds = products.map((entry) => entry.id);
  const picks = pickRandomProducts([...products, products[0]], '1', 8, () => 0.25);
  assert.equal(picks.length, 8);
  assert.equal(new Set(picks.map((entry) => entry.id)).size, 8);
  assert.ok(picks.every((entry) => entry.id !== '1'));
  assert.deepEqual(products.map((entry) => entry.id), originalIds);
});

test('recommendations handle a smaller catalogue and retain distinct same-name products', () => {
  assert.deepEqual(pickRandomProducts([], '1'), []);
  const picks = pickRandomProducts([product(1), product(6, '279'), product(7)], '7', 8, () => 0);
  assert.deepEqual(new Set(picks.map((entry) => entry.id)), new Set(['1', '6']));
});

test('cart items keep catalogue identity, price, image and description across variant ID changes', () => {
  const first = product(1, '278', 1700000000001);
  const item = toCartItem(first);
  assert.equal(item.id, '1');
  assert.equal(item.catalogProductId, '1');
  assert.equal(item.variantId, 1700000000001);
  assert.equal(item.selling_price, '278');
  assert.equal(item.features, '<p>Product details</p>');
  assert.equal(item.img1, 'https://example.test/1.jpg');
  assert.equal(isProductAdded([item], product(1, '278', 1700000099999)), true);
  assert.equal(isProductAdded([item], product(6, '279')), false);
});

test('a click persists one cart item, updates cart listeners, and a repeat cannot increase quantity', () => {
  addProductToCart(product(1));
  const persisted = JSON.parse(values.get('cart_items'));
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].productId, '1');
  assert.equal(persisted[0].qty, 1);
  assert.deepEqual(events, ['cartUpdated']);
  addProductToCart(product(1, '278', 1700000099999));
  assert.equal(cartService.getCartItems().length, 1);
  assert.equal(cartService.getCartItems()[0].qty, 1);
  assert.deepEqual(events, ['cartUpdated']);
});

test('same-name products and different selected variants can be added independently', () => {
  const first = product(1);
  addProductToCart(first);
  addProductToCart(product(6, '279'));
  const red = { ...first.verients[0], color: 'red' };
  assert.equal(isProductAdded(cartService.getCartItems(), first, red), false);
  addProductToCart(first, red);
  assert.equal(cartService.getCartItems().length, 3);
  assert.equal(isProductAdded(cartService.getCartItems(), first, red), true);
});

test('legacy temporary variant IDs restore Added without merging differently priced products', () => {
  const first = product(1, '278', 1700000000001);
  cartService.addToCart(first.verients[0]);
  assert.equal(isProductAdded(cartService.getCartItems(), product(1, '278', 1700000099999)), true);
  assert.equal(isProductAdded(cartService.getCartItems(), product(6, '279')), false);
  addProductToCart(product(1, '278', 1700000099999));
  assert.equal(cartService.getCartItems().length, 1);
});

test('removal clears Added state and permits a fresh one-item addition', () => {
  const current = product(1);
  const [item] = addProductToCart(current);
  cartService.removeFromCart(item.cartItemId);
  assert.equal(isProductAdded(cartService.getCartItems(), current), false);
  assert.equal(addProductToCart(current).length, 1);
});

test('failed browser storage never reports a successful addition', (t) => {
  t.mock.method(console, 'error', () => {});
  localStorage.setItem = () => { throw new Error('Storage unavailable'); };
  assert.throws(() => addProductToCart(product(1)), /Could not save/);
  assert.equal(cartService.getCartItems().length, 0);
  assert.equal(isProductAdded(cartService.getCartItems(), product(1)), false);
  assert.deepEqual(events, []);
});
