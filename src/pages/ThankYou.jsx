import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { cartService } from "../services/cartService";
import { readPayment, savePayment } from "../services/paymentService";
import "./PaymentConfirmation.css";

const sentPurchaseEvents = new Set();

const cartFingerprint = (items) => JSON.stringify(items.map((item) => ({
  id: item.productId || item.id,
  name: item.name || item.product_name || "",
  color: item.color || "",
  size: item.size || "",
  storage: item.storage || "",
  qty: Number(item.qty || 1),
})));

const finishConfirmedCart = (payment) => {
  const marker = `gunofknew_fulfilled_${payment.txnid}`;
  let handled = payment.fulfilled === true;
  try { handled ||= Boolean(localStorage.getItem(marker)); } catch { /* Storage can be blocked. */ }
  try { handled ||= Boolean(sessionStorage.getItem(marker)); } catch { /* Storage can be blocked. */ }
  if (handled) return;

  let matches = false;
  try {
    const currentCarts = ["checkout_cart", "cart_items"]
      .map((key) => localStorage.getItem(key))
      .filter((raw) => raw !== null)
      .map((raw) => JSON.parse(raw));
    matches = Boolean(payment.cartFingerprint) && currentCarts.length > 0 &&
      currentCarts.every((items) => Array.isArray(items) && cartFingerprint(items) === payment.cartFingerprint);
  } catch {
    // Leave the cart intact when its contents cannot be checked.
  }

  let persisted = false;
  try { localStorage.setItem(marker, "handled"); persisted = true; } catch { /* Try tab storage below. */ }
  try { sessionStorage.setItem(marker, "handled"); persisted = true; } catch { /* Receipt display remains available. */ }
  if (!matches || !persisted) return;

  cartService.clearCart();
  try {
    localStorage.removeItem("checkout_cart");
    localStorage.removeItem("selected_verient");
  } catch {
    // Payment remains confirmed even if browser storage becomes unavailable.
  }
};

const ThankYou = () => {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const payment = readPayment();
  const [fallbackDate] = useState(() => new Date().toLocaleString("en-IN"));
  const transactionId = params.get("transactionId") || params.get("order_id") || payment?.txnid || "";
  const amount = params.get("amount") ?? payment?.confirmed?.amount ?? payment?.amount ?? "";
  const status = params.get("status") || (payment?.confirmed?.status === "success" ? "done" : "");
  const date = params.get("date") || fallbackDate;

  useEffect(() => {
    const retained = readPayment();
    const result = retained?.confirmed;
    if (!retained?.txnid || retained.txnid !== transactionId || result?.status !== "success") return;

    finishConfirmedCart(retained);
    savePayment({ ...retained, fulfilled: true, trackingActive: false });

    const confirmedAmount = Number(result.amount ?? retained.amount);
    if (typeof window.fbq === "function" && Number.isFinite(confirmedAmount) && confirmedAmount > 0) {
      try {
        const eventKey = `gunofknew_purchase_${retained.txnid}`;
        const alreadySent = sentPurchaseEvents.has(eventKey)
          || localStorage.getItem(eventKey)
          || sessionStorage.getItem(eventKey);
        if (!alreadySent) {
          const contents = Array.isArray(retained.contents) ? retained.contents : [];
          window.fbq("track", "Purchase", {
            value: confirmedAmount,
            currency: "INR",
            order_id: retained.txnid,
            content_type: "product",
            content_ids: contents.map((item) => item.id),
            contents,
            num_items: contents.reduce((total, item) => total + Number(item.quantity || 0), 0),
          }, { eventID: retained.txnid });
          sentPurchaseEvents.add(eventKey);
          localStorage.setItem(eventKey, "sent");
          sessionStorage.setItem(eventKey, "sent");
        }
      } catch {
        // Analytics failures must not change the payment receipt.
      }
    }
  }, [transactionId]);

  return (
    <main className="payment-confirmation confirmation-container">
      <section className="confirmation-box">
        <svg className="ft-green-tick" xmlns="http://www.w3.org/2000/svg" height="100" width="100" viewBox="0 0 48 48" aria-hidden="true">
          <circle className="circle" fill="#5bb543" cx="24" cy="24" r="22" />
          <path className="tick" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" strokeMiterlimit="10" d="M14 27l5.917 4.917L34 17" />
        </svg>
        <p className="confirmation-message py-3">
          Thank you for your payment! Your transaction has been successfully completed.
        </p>
        <div className="transaction-details">
          <p><strong>Transaction ID:</strong> {transactionId}</p>
          <p><strong>Amount:</strong> ₹{amount}</p>
          <p><strong>Paid Status:</strong> {status}</p>
          <p><strong>Date:</strong> {date}</p>
        </div>
        <Link to="/" className="confirmation-button">Go to Home</Link>
      </section>
    </main>
  );
};

export default ThankYou;
