import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { localService } from "../services/localService";
import { cartService } from "../services/cartService";
import {
  addProductToCart,
  isProductAdded,
  pickRandomProducts,
} from "../services/productRecommendations";
import "./RecommendedProducts.css";

const money = (value) => new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
}).format(Number(value) || 0);

function RecommendationImage({ src, name }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [src]);

  if (!src || failed) {
    return (
      <div className="recommended-products__image-placeholder">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <circle cx="8" cy="8" r="1.5" />
          <path d="m3 16 5-5 4 4 3-3 6 6" />
        </svg>
        <span>Image unavailable</span>
      </div>
    );
  }

  return <img src={src} alt={name} loading="lazy" onError={() => setFailed(true)} />;
}

const RecommendedProducts = ({ currentProductId }) => {
  const headingId = useId();
  const track = useRef(null);
  const [selection, setSelection] = useState({ productId: "", products: [] });
  const [cartItems, setCartItems] = useState(() => cartService.getCartItems());
  const [scrollState, setScrollState] = useState({ previous: false, next: false });
  const productId = String(currentProductId ?? "");
  const products = selection.productId === productId ? selection.products : [];

  useEffect(() => {
    if (!productId) return undefined;
    let active = true;

    localService.getProducts({ start: 0, length: Number.MAX_SAFE_INTEGER })
      .then((result) => {
        if (!active) return;
        setSelection({
          productId,
          products: result.success ? pickRandomProducts(result.data, productId, 8) : [],
        });
      })
      .catch(() => {
        if (active) setSelection({ productId, products: [] });
      });

    return () => { active = false; };
  }, [productId]);

  useEffect(() => {
    const refreshCart = () => setCartItems(cartService.getCartItems());
    refreshCart();
    window.addEventListener("cartUpdated", refreshCart);
    window.addEventListener("storage", refreshCart);
    return () => {
      window.removeEventListener("cartUpdated", refreshCart);
      window.removeEventListener("storage", refreshCart);
    };
  }, []);

  const updateScrollState = useCallback(() => {
    const element = track.current;
    if (!element) return;
    const next = {
      previous: element.scrollLeft > 2,
      next: element.scrollLeft + element.clientWidth < element.scrollWidth - 2,
    };
    setScrollState((previous) => previous.previous === next.previous && previous.next === next.next ? previous : next);
  }, []);

  useEffect(() => {
    const element = track.current;
    if (!element) return undefined;
    element.scrollLeft = 0;
    const frame = requestAnimationFrame(updateScrollState);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateScrollState);
    observer?.observe(element);
    window.addEventListener("resize", updateScrollState);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", updateScrollState);
    };
  }, [selection, updateScrollState]);

  const scrollProducts = (direction) => {
    const element = track.current;
    if (!element) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollBy({
      left: direction * Math.max(element.clientWidth * 0.85, 164),
      behavior: reducedMotion ? "auto" : "smooth",
    });
  };

  const handleAdd = (product) => {
    try {
      const saved = addProductToCart(product);
      setCartItems(saved);
      toast.success("Product added to cart");
    } catch (error) {
      setCartItems(cartService.getCartItems());
      toast.error(error.message || "Could not add product to cart. Please try again.");
    }
  };

  if (!products.length) return null;

  return (
    <section className="recommended-products" aria-labelledby={headingId}>
      <div className="recommended-products__header">
        <h3 id={headingId}>You may also like</h3>
        <div className="recommended-products__controls">
          <button type="button" aria-label="Previous products" disabled={!scrollState.previous} onClick={() => scrollProducts(-1)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m14 6-6 6 6 6" /></svg>
          </button>
          <button type="button" aria-label="Next products" disabled={!scrollState.next} onClick={() => scrollProducts(1)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m10 6 6 6-6 6" /></svg>
          </button>
        </div>
      </div>
      <div ref={track} className="recommended-products__track" role="list" aria-label="Recommended products" tabIndex={0} onScroll={updateScrollState}>
        {products.map((product) => {
          const variant = product.verients?.[0] || product;
          const name = variant.name || product.name;
          const price = variant.selling_price || product.selling_price;
          const mrp = variant.mrp || product.mrp;
          const added = isProductAdded(cartItems, product);

          return (
            <article className="recommended-products__card" role="listitem" data-product-id={product.id} key={product.id}>
              <Link className="recommended-products__link" to={`/product-details/${encodeURIComponent(product.id)}`}>
                <div className="recommended-products__image"><RecommendationImage src={variant.img1 || product.img1} name={name} /></div>
                <span className="recommended-products__name" title={name}>{name}</span>
              </Link>
              <div className="recommended-products__prices">
                <strong>{money(price)}</strong>
                {Number(mrp) > Number(price) && <del>{money(mrp)}</del>}
              </div>
              <button type="button" className={`recommended-products__add${added ? " recommended-products__add--added" : ""}`} disabled={added} onClick={() => handleAdd(product)} aria-live="polite">
                {added ? <><span aria-hidden="true">✓ </span>Added</> : "Add to Cart"}
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
};

export default RecommendedProducts;
