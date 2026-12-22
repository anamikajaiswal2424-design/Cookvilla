import { cartService } from './cartService.js';

const options = ['color', 'size', 'storage'];
const text = (value) => String(value ?? '');
const variantFor = (product, variant) => variant || product.verients?.[0] || product;

export function pickRandomProducts(products, currentProductId, count = 8, random = Math.random) {
  const seen = new Set();
  const candidates = products.filter((product) => {
    const id = text(product.id);
    if (!id || id === text(currentProductId) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  for (let index = candidates.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [candidates[index], candidates[other]] = [candidates[other], candidates[index]];
  }
  return candidates.slice(0, Math.max(0, count));
}

export function toCartItem(product, selectedVariant) {
  const variant = variantFor(product, selectedVariant);
  return {
    ...variant,
    id: product.id,
    productId: product.id,
    catalogProductId: product.id,
    variantId: variant.id,
    name: variant.name || product.name,
    selling_price: variant.selling_price ?? product.selling_price,
    mrp: variant.mrp ?? product.mrp,
  };
}

export function isProductAdded(cartItems, product, selectedVariant) {
  const variant = variantFor(product, selectedVariant);
  return cartItems.some((item) => {
    if (!options.every((key) => text(item[key]) === text(variant[key]))) return false;
    const id = item.catalogProductId ?? item.productId ?? item.id;
    if (text(id) === text(product.id)) return true;
    // Older carts used temporary variant IDs generated when reading the CSV.
    // Match those only by name, price and options, preserving same-name SKUs.
    return item.catalogProductId == null && /^\d{13,}$/.test(text(id)) &&
      item.name === (variant.name || product.name) &&
      Number(item.selling_price) === Number(variant.selling_price ?? product.selling_price);
  });
}

export function addProductToCart(product, selectedVariant) {
  const existing = cartService.getCartItems();
  if (isProductAdded(existing, product, selectedVariant)) return existing;
  cartService.addToCart(toCartItem(product, selectedVariant));
  const saved = cartService.getCartItems();
  if (!isProductAdded(saved, product, selectedVariant)) {
    throw new Error('Could not save this product to your cart. Please try again.');
  }
  return saved;
}
