import { useNavigate } from "react-router-dom";
import { useState, useEffect, useCallback, useRef } from "react";
import { initiatePayment, verifyPayment, readPayment, savePayment } from "../services/paymentService";
import "./Payment.css";

// Use the storefront's existing Pixel without importing another tracker.
function firePixelEvent(name, params) {
  if (typeof window.fbq === "function") window.fbq("track", name, params || {});
}

// activeTab IDs:
//   1 = Pay with PhonePe (default — first option)
//   2 = Pay with Paytm
//   3 = Scan QR
//
// Payment tracking uses the trusted MongoDB importer for every method, with the
// Paytm Order Status API as an additional source for Paytm and QR payments.
const TAB = { PHONEPE: 1, PAYTM: 2, QR: 3 };

// ── Stepper helpers ──────────────────────────────────────────
const stepCircle = (state) => ({
  width: 28,
  height: 28,
  borderRadius: "50%",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: 13,
  fontWeight: 700,
  background: state === "done" || state === "active" ? "#2874F0" : "#fff",
  color: state === "done" || state === "active" ? "#fff" : "#888",
  border: state === "pending" ? "2px solid #ddd" : "none",
});

const stepLabel = (state) => ({
  fontSize: 11,
  marginTop: 6,
  color: state === "active" ? "#222" : state === "done" ? "#2874F0" : "#888",
  fontWeight: state === "active" || state === "done" ? 600 : 500,
  textAlign: "center",
});

// ── Option tile helpers ──────────────────────────────────────
const optionStyle = (isActive) => ({
  border: isActive ? "2px solid #9f2089" : "1px solid #ddd",
  borderRadius: 12,
  padding: 0,
  margin: "12px 0",
  background: isActive ? "#fdf3fc" : "#fff",
  minHeight: 76,
  display: "flex",
  alignItems: "center",
  cursor: "pointer",
  transition: "all 0.15s",
});
const optionLabelStyle = {
  display: "flex",
  alignItems: "center",
  gap: 18,
  width: "100%",
  padding: "16px 20px",
  cursor: "pointer",
  margin: 0,
};
const optionText = {
  fontSize: 16,
  fontWeight: 600,
  color: "#222",
};

// ── Brand icons (cleaner SVGs, no rendering artifacts at small sizes) ──
function PhonePeIcon({ size = 40 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
      <rect width="64" height="64" rx="14" fill="#5F259F" />
      <path
        d="M45.7 26.34c0-1.18-.97-2.16-2.16-2.16h-3.99l-9.13-10.46c-.83-1-2.16-1.33-3.49-1l-3.16 1c-.5.17-.66.83-.33 1.16l9.96 9.46H18.42c-.5 0-.83.33-.83.83v1.66c0 1.18.97 2.16 2.16 2.16h2.32v7.97c0 5.97 3.16 9.46 8.46 9.46 1.66 0 2.99-.17 4.65-.83v5.31c0 1.5 1.16 2.66 2.66 2.66h2.32c.5 0 1-.5 1-1v-23.74h3.82c.5 0 .83-.33.83-.83zM35.07 39.62c-1 .5-2.32.66-3.32.66-2.66 0-3.99-1.33-3.99-4.31v-7.97h7.31v11.62z"
        fill="#fff"
      />
    </svg>
  );
}

function ScanQrIcon({ size = 40 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="qr-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1a1a1a" />
          <stop offset="1" stopColor="#444" />
        </linearGradient>
      </defs>
      <rect x="6" y="6" width="22" height="22" rx="4" fill="none" stroke="url(#qr-grad)" strokeWidth="3" />
      <rect x="13" y="13" width="8" height="8" rx="2" fill="url(#qr-grad)" />
      <rect x="36" y="6" width="22" height="22" rx="4" fill="none" stroke="url(#qr-grad)" strokeWidth="3" />
      <rect x="43" y="13" width="8" height="8" rx="2" fill="url(#qr-grad)" />
      <rect x="6" y="36" width="22" height="22" rx="4" fill="none" stroke="url(#qr-grad)" strokeWidth="3" />
      <rect x="13" y="43" width="8" height="8" rx="2" fill="url(#qr-grad)" />
      <rect x="36" y="36" width="8" height="8" rx="1.5" fill="url(#qr-grad)" />
      <rect x="50" y="36" width="8" height="8" rx="1.5" fill="url(#qr-grad)" />
      <rect x="36" y="50" width="8" height="8" rx="1.5" fill="url(#qr-grad)" />
      <rect x="50" y="50" width="8" height="8" rx="1.5" fill="url(#qr-grad)" />
      <rect x="43" y="43" width="8" height="8" rx="1.5" fill="url(#qr-grad)" />
    </svg>
  );
}

// The target storefront keeps its existing cart and address formats.
function storedJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || "null") || fallback; }
  catch { return fallback; }
}

function loadCheckoutCart() {
  const checkout = storedJson("checkout_cart", []);
  if (Array.isArray(checkout) && checkout.length) return checkout;
  const cart = storedJson("cart_items", []);
  return Array.isArray(cart) ? cart : [];
}

const Payment = () => {
  const navigate = useNavigate();
  const [cart] = useState(loadCheckoutCart);
  const [user13] = useState(() => storedJson("user", storedJson("address", {})));
  const sellingPrice = Math.round(cart.reduce((sum, item) => sum + Number(item.selling_price || 0) * Number(item.qty || 1), 0) * 100) / 100;
  const mrp = Math.round(cart.reduce((sum, item) => sum + Number(item.mrp || 0) * Number(item.qty || 1), 0) * 100) / 100;
  const quantity = cart.reduce((sum, item) => sum + Number(item.qty || 1), 0);
  const data = cart[0] || {};
  const customerEmail = user13.email || "";
  const customerPhone = user13.phone || user13.mobile || "";
  const [activeTab, setActiveTab] = useState(TAB.PHONEPE);
  const [txnid, setTxnid] = useState("");
  const [paytmIntent, setPaytmIntent] = useState("");
  const [phonepeIntent, setPhonepeIntent] = useState("");
  const [qrCodeUrl, setQrCodeUrl] = useState("");
  const [initiated, setInitiated] = useState(false);
  const [initError, setInitError] = useState("");
  const [pendingApp, setPendingApp] = useState(null);
  const [showQrPopup, setShowQrPopup] = useState(false);
  // All methods can resolve through the trusted importer.
  const [trackPayment, setTrackPayment] = useState(false);
  const [canCancel, setCanCancel] = useState(false);
  const [time, setTime] = useState(300);
  const processedRef = useRef(false);
  const initiationRef = useRef(null);
  const STICKY_WINDOW_MS = 60_000;

  useEffect(() => {
    const timer = setInterval(() => {
      setTime((previous) => {
        if (previous <= 1) {
          clearInterval(timer);
          return 0;
        }
        return previous - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Reuse the same in-flight request during React StrictMode's effect replay.
  useEffect(() => {
    if (!(sellingPrice > 0)) return undefined;
    let active = true;
    if (!initiationRef.current) {
      initiationRef.current = initiatePayment({
        amount: sellingPrice,
        productinfo: data.name || "Order",
        firstname: user13.firstname || user13.username || user13.name || "",
        email: user13.email || "",
        phone: user13.phone || user13.mobile || "",
      });
    }
    initiationRef.current.then((payment) => {
      if (!active) return;
      setTxnid(payment.txnid);
      setPaytmIntent(payment.paytmIntent);
      setPhonepeIntent(payment.phonepeIntent);
      setQrCodeUrl(payment.qrCodeUrl);
      const cartFingerprint = JSON.stringify(cart.map((item) => ({
        id: item.productId || item.id,
        name: item.name || item.product_name || "",
        color: item.color || "",
        size: item.size || "",
        storage: item.storage || "",
        qty: Number(item.qty || 1),
      })));
      const contents = cart.map((item) => ({
        id: String(item.productId || item.id || item.name || "product"),
        quantity: Number(item.qty || 1),
        item_price: Number(item.selling_price || 0),
      }));
      savePayment({ ...payment, amount: sellingPrice, mrp, cartFingerprint, contents, initiatedAt: Date.now() });
      setInitiated(true);
    }).catch((error) => {
      if (active) setInitError(error.message || "Could not initiate payment");
    });
    return () => { active = false; };
  }, [sellingPrice, mrp, data.name, user13, cart]);

  useEffect(() => {
    if (!txnid || !initiated || !trackPayment) return undefined;
    const controller = new AbortController();
    const poll = async () => {
      while (!controller.signal.aborted && !processedRef.current) {
        try {
          const result = await verifyPayment({ txnid, amount: sellingPrice, email: customerEmail, phone: customerPhone }, { signal: controller.signal });
          if (controller.signal.aborted || processedRef.current) return;
          if (result.status === "success") {
            processedRef.current = true;
            savePayment({ ...(readPayment() || {}), txnid, amount: sellingPrice, mrp, confirmed: result });
            navigate(`/PaymentConfirmation?${new URLSearchParams({ transactionId: txnid, amount: String(sellingPrice), status: "done", utr: result.utr || "" })}`, { replace: true });
            return;
          }
          if (result.status === "failure") {
            processedRef.current = true;
            savePayment({ ...(readPayment() || {}), txnid, amount: sellingPrice, mrp, terminalFailure: true });
            navigate(`/PaymentFailed?${new URLSearchParams({ transactionId: txnid, amount: String(sellingPrice), amount1: String(mrp), status: "Failed" })}`, { replace: true });
            return;
          }
        } catch {
          if (controller.signal.aborted) return;
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    };
    poll();
    return () => controller.abort();
  }, [txnid, initiated, trackPayment, navigate, sellingPrice, mrp, customerEmail, customerPhone]);

  useEffect(() => {
    if (!pendingApp) {
      setCanCancel(false);
      return undefined;
    }
    setCanCancel(false);
    const timer = setTimeout(() => setCanCancel(true), STICKY_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [pendingApp]);

  // Preserve Kitchan's back-button guard without a deep-link-blocking
  // beforeunload confirmation. Keep React Router's history metadata intact.
  useEffect(() => {
    if (!pendingApp && !showQrPopup) return undefined;
    const buffer = () => {
      try { window.history.pushState({ ...window.history.state, paymentGuard: true }, ""); }
      catch { /* Back buffering is unavailable in some embedded browsers. */ }
    };
    buffer();
    window.addEventListener("popstate", buffer);
    return () => window.removeEventListener("popstate", buffer);
  }, [pendingApp, showQrPopup]);

  const launchDeepLink = useCallback((url) => {
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, []);

  const openIntent = useCallback(
    (app) => {
      const url = app === "phonepe" ? phonepeIntent : paytmIntent;
      if (!url) return;
      setPendingApp(app);
      setTrackPayment(true);
      setTimeout(() => launchDeepLink(url), 50);
    },
    [phonepeIntent, paytmIntent, launchDeepLink]
  );

  const retryIntent = useCallback(() => {
    if (!pendingApp) return;
    const url = pendingApp === "phonepe" ? phonepeIntent : paytmIntent;
    launchDeepLink(url);
  }, [pendingApp, phonepeIntent, paytmIntent, launchDeepLink]);

  // Explicit "I didn't pay" — close the loader and stop polling.
  const cancelIntent = useCallback(() => {
    setPendingApp(null);
    setTrackPayment(false);
  }, []);

  const downloadQr = useCallback(async () => {
    if (!qrCodeUrl) return;
    try {
      const res = await fetch(qrCodeUrl);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `payment-qr-${txnid}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {}
  }, [qrCodeUrl, txnid]);

  const shareQr = useCallback(async () => {
    if (!qrCodeUrl) return;
    try {
      const res = await fetch(qrCodeUrl);
      const blob = await res.blob();
      const file = new File([blob], `payment-qr-${txnid}.png`, { type: "image/png" });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: "UPI Payment QR" });
      } else {
        downloadQr();
      }
    } catch {
      downloadQr();
    }
  }, [qrCodeUrl, txnid, downloadQr]);

  const handleContinue = () => {
    if (!initiated) return;
    firePixelEvent('AddPaymentInfo', {
      value: Number(sellingPrice) || 0,
      currency: 'INR',
    });
    if (activeTab === TAB.QR) {
      setShowQrPopup(true);
      // QR pays into the same Paytm VPA with tr=ORDERID, so the Paytm Order
      // Status API resolves it — tracking on.
      setTrackPayment(true);
      return;
    }
    openIntent(activeTab === TAB.PHONEPE ? "phonepe" : "paytm");
  };

  const minutes = Math.floor(time / 60);
  const seconds = time % 60;

  if (!sellingPrice || sellingPrice <= 0) return (
    <div className="kitchan-payment-page empty-payment">
      <p>Your cart is empty.</p>
      <button onClick={() => navigate("/")}>Continue shopping</button>
    </div>
  );

  return (
    <div className="kitchan-payment-page">
      <div className="container-fluid py-2 header-container">
        <div className="row header py-2">
          <div className="col-1">
            <div className="menu-icon" id="back_btn">
              <svg
                width={19}
                height={16}
                viewBox="0 0 19 16"
                xmlns="http://www.w3.org/2000/svg"
                onClick={() => navigate("/")}
              >
                <path
                  d="M17.556 7.847H1M7.45 1L1 7.877l6.45 6.817"
                  stroke="#000"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
              </svg>
            </div>
          </div>
          <div className="col-8">
            <div className="menu-logo">
              <h4 className="mb-0 mt-1 ms-2">Payments</h4>
            </div>
          </div>
        </div>
      </div>

      {/* ── Address > Order Summary > Payment progress stepper ───── */}
      <div
        style={{
          background: "#fff",
          padding: "16px 12px 14px",
          borderBottom: "1px solid #eaeaf2",
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", maxWidth: 460, margin: "0 auto" }}>
          {/* Step 1: Address (done) */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 80 }}>
            <div style={stepCircle("done")}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <span style={stepLabel("done")}>Address</span>
          </div>
          {/* Connector */}
          <div style={{ flex: 1, height: 2, background: "#2874F0", marginTop: 13 }} />
          {/* Step 2: Order Summary (done) */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 110 }}>
            <div style={stepCircle("done")}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <span style={stepLabel("done")}>Order Summary</span>
          </div>
          {/* Connector */}
          <div style={{ flex: 1, height: 2, background: "#2874F0", marginTop: 13 }} />
          {/* Step 3: Payment (active) */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 80 }}>
            <div style={stepCircle("active")}>3</div>
            <span style={stepLabel("active")}>Payment</span>
          </div>
        </div>
      </div>

      <div className="card py-1 my-1">
        <div className="py-3 px-3">
          <div className="container-fluid px-0 offerend-container">
            <h4>
              {" "}
              Offer ends in{" "}
              <span className="offer-timer" id="offerend-time">
                {minutes}min {seconds}sec
              </span>
            </h4>
          </div>

          {/* ── 1. Pay with PhonePe (default) ─────────────────────── */}
          <div
            id="divphonepe"
            className={`form-check available-method ${activeTab === TAB.PHONEPE ? "active" : ""}`}
            pay-type="phonepe"
            onClick={() => setActiveTab(TAB.PHONEPE)}
            style={optionStyle(activeTab === TAB.PHONEPE)}
          >
            <label className="form-check-label" style={optionLabelStyle}>
              <PhonePeIcon size={42} />
              <span style={optionText}>Pay with PhonePe</span>
            </label>
          </div>

          {/* ── 2. Pay with Paytm ──────────────────────────────────── */}
          <div
            id="divpaytm"
            className={`form-check available-method ${activeTab === TAB.PAYTM ? "active" : ""}`}
            pay-type="paytm"
            onClick={() => setActiveTab(TAB.PAYTM)}
            style={optionStyle(activeTab === TAB.PAYTM)}
          >
            <label className="form-check-label" style={optionLabelStyle}>
              <img
                src={"/assets/payment-icons/Paytm-Logo.png"}
                alt="Paytm"
                style={{ width: 42, height: 42, objectFit: "contain" }}
              />
              <span style={optionText}>Pay with Paytm</span>
            </label>
          </div>

          {/* ── 3. Scan QR ──────────────────────────────────────────── */}
          <div
            id="divqr"
            className={`form-check available-method ${activeTab === TAB.QR ? "active" : ""}`}
            pay-type="qr"
            onClick={() => setActiveTab(TAB.QR)}
            style={optionStyle(activeTab === TAB.QR)}
          >
            <label className="form-check-label" style={optionLabelStyle}>
              <ScanQrIcon size={42} />
              <span style={optionText}>Scan QR</span>
            </label>
          </div>
        </div>
      </div>

      {/* ── Price details ──────────────────────────────────────── */}
      <div className="card px-3 py-4 mb-2" id="price-detail">
        <h3>Price Details</h3>
        <div className="price-detail-div mt-2">
          <div className="product-price-list my-3">
            <span className="title">Price ({quantity} {quantity === 1 ? "item" : "items"})</span>
            <span className="data selling_price me-0 td-none">₹ {mrp || sellingPrice}</span>
          </div>
          <div className="product-price-list my-3">
            <span className="title">Delivery Charges</span>
            <span className="data text-success">FREE </span>
          </div>
          <div className="product-price-list mt-3 pt-3 total">
            <span className="title">Amount Payable</span>
            <span className="data selling_price">₹ {sellingPrice}</span>
          </div>
        </div>
      </div>

      <img
        src="/assets/images/theme/safety-label-badge.jpg"
        className="w-100 pb-5 mb-3"
        alt="safety badge"
      />

      <div className="button-container flex p-3 bg-white">
        <div className="col-6 footer-price">
          {mrp > sellingPrice && (
            <span className="strike mrp ms-0 mb-1" id="mrp">
              - ₹ {mrp}
            </span>
          )}
          <span className="selling_price" id="selling_price">
            ₹ {sellingPrice}
          </span>
        </div>
        <button
          className="buynow-button product-page-buy col-6 btn-continue text-center"
          onClick={handleContinue}
          disabled={!initiated || !!initError}
        >
          <a className="text-dark">{initError ? "Error" : initiated ? "Continue" : "Loading…"}</a>
        </button>
      </div>

      {initError && (
        <div className="px-3 py-2 text-danger" style={{ fontSize: 12 }}>
          {initError}
        </div>
      )}

      {/* ── Waiting-for-payment modal (PhonePe / Paytm) ────────── */}
      {pendingApp && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1050,
            background: "rgba(0,0,0,0.7)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 16,
              padding: 24,
              maxWidth: 360,
              width: "100%",
              textAlign: "center",
              boxShadow: "0 20px 60px rgba(0,0,0,0.3)",
            }}
          >
            <div style={{ position: "relative", width: 76, height: 76, margin: "0 auto 12px" }}>
              <div
                style={{ position: "absolute", inset: 0, border: "4px solid #eee", borderRadius: "50%" }}
              />
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  border: "4px solid transparent",
                  borderTopColor: pendingApp === "phonepe" ? "#5f259f" : "#002970",
                  borderRadius: "50%",
                  animation: "kitchan-payment-spin 1s linear infinite",
                }}
              />

              <div
                style={{
                  position: "absolute",
                  inset: 8,
                  background: "#fff",
                  borderRadius: "50%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  border: "1px solid #eee",
                  overflow: "hidden",
                }}
              >
                {pendingApp === "phonepe" ? (
                  <PhonePeIcon size={44} />
                ) : (
                  <img
                    src="/assets/payment-icons/Paytm-Logo.png"
                    alt="Paytm"
                    style={{ width: 40, height: 40, objectFit: "contain" }}
                  />
                )}
              </div>
            </div>

            <h4 style={{ margin: "8px 0 4px", fontWeight: 700 }}>Verifying your payment</h4>
            <p style={{ margin: 0, color: "#666", fontSize: 13, lineHeight: 1.5 }}>
              Complete the ₹{sellingPrice} payment in{" "}
              <strong>{pendingApp === "phonepe" ? "PhonePe" : "Paytm"}</strong>. We&rsquo;ll
              auto-confirm in a few seconds.
            </p>

            {/* Sticky window: hide Cancel until canCancel flips. Retry stays
                available so users who returned without paying can re-open the
                app. */}
            <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
              <button
                onClick={retryIntent}
                className="btn"
                style={{
                  flex: 1,
                  background: pendingApp === "phonepe" ? "#5f259f" : "#002970",
                  color: "#fff",
                  fontWeight: 600,
                  padding: "12px 0",
                  borderRadius: 8,
                  border: "none",
                  cursor: "pointer",
                }}
              >
                Open {pendingApp === "phonepe" ? "PhonePe" : "Paytm"} again
              </button>
            </div>

            {canCancel ? (
              <button
                onClick={cancelIntent}
                style={{
                  marginTop: 14,
                  background: "none",
                  border: "none",
                  color: "#9f2089",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                  textDecoration: "underline",
                  padding: 4,
                }}
              >
                I didn&rsquo;t pay — choose another method
              </button>
            ) : (
              <p style={{ margin: "14px 0 0", fontSize: 12, color: "#666", lineHeight: 1.4 }}>
                Please keep this screen open while we verify with your bank.
                <br />
                <span style={{ color: "#aaa", fontSize: 11 }}>
                  Already paid? Confirmation arrives in a few seconds.
                </span>
              </p>
            )}
          </div>
        </div>
      )}

      {/* ── Scan QR popup ──────────────────────────────────────── */}
      {showQrPopup && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1050,
            background: "rgba(0,0,0,0.75)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            style={{
              background: "#fff",
              borderRadius: 16,
              padding: 20,
              maxWidth: 360,
              width: "100%",
              position: "relative",
              boxShadow: "0 20px 60px rgba(0,0,0,0.3)",
            }}
          >
            <button
              onClick={() => setShowQrPopup(false)}
              aria-label="Close"
              style={{
                position: "absolute",
                top: 8,
                right: 8,
                width: 32,
                height: 32,
                borderRadius: "50%",
                border: "none",
                background: "#f1f1f1",
                color: "#444",
                fontSize: 18,
                fontWeight: 700,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              ×
            </button>

            <h4 style={{ margin: "0 0 4px", fontWeight: 700, textAlign: "center" }}>
              Scan QR to Pay
            </h4>
            <p style={{ margin: 0, color: "#666", fontSize: 13, textAlign: "center" }}>
              Amount: <strong>₹ {sellingPrice}</strong>
            </p>

            <div
              style={{
                margin: "16px auto",
                background: "#fff",
                padding: 12,
                borderRadius: 12,
                border: "1px solid #eee",
                display: "flex",
                justifyContent: "center",
              }}
            >
              {qrCodeUrl ? (
                <img
                  src={qrCodeUrl}
                  alt="Payment QR"
                  style={{ width: 220, height: 220, display: "block" }}
                />
              ) : (
                <div
                  style={{
                    width: 220,
                    height: 220,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#999",
                  }}
                >
                  Preparing QR…
                </div>
              )}
            </div>

            <div style={{ textAlign: "center", margin: "0 0 12px" }}>
              <span style={{ display: "inline-block", color: "#666", fontSize: 12 }}>
                QR expires in{" "}
              </span>
              <span
                style={{
                  display: "inline-block",
                  fontFamily: "monospace",
                  fontWeight: 700,
                  fontSize: 16,
                  color: time < 60 ? "#d32f2f" : "#222",
                  marginLeft: 4,
                }}
              >
                {String(minutes).padStart(2, "0")}:{String(seconds).padStart(2, "0")}
              </span>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              <button
                onClick={downloadQr}
                style={{
                  flex: 1,
                  background: "#f5f5f5",
                  border: "1px solid #ddd",
                  color: "#333",
                  fontWeight: 600,
                  padding: "10px 0",
                  borderRadius: 8,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  fontSize: 13,
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                Download
              </button>
              <button
                onClick={shareQr}
                style={{
                  flex: 1,
                  background: "#f5f5f5",
                  border: "1px solid #ddd",
                  color: "#333",
                  fontWeight: 600,
                  padding: "10px 0",
                  borderRadius: 8,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  fontSize: 13,
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
                </svg>
                Share
              </button>
            </div>

            <p
              style={{
                margin: "12px 0 0",
                fontSize: 11,
                color: "#888",
                textAlign: "center",
                lineHeight: 1.4,
              }}
            >
              Scan with any UPI app — GPay, PhonePe, Paytm, BHIM. Auto-confirms after payment.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};

export default Payment;
