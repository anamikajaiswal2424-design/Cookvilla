const PAYMENT_KEY = "gunofknew_payment";
let memoryPayment = null;

async function post(path, body, { signal } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 15_000);
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("Payment service is unavailable. Please try again.");
    }
    if (!response.ok || result.success === false) {
      throw new Error(result.error || "Payment could not be processed. Please retry.");
    }
    return result;
  } catch (error) {
    if (timedOut) throw new Error("Payment service is taking longer than usual. Please retry.");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

function readCookie(name) {
  if (typeof document === "undefined") return "";
  const prefix = `${name}=`;
  const value = document.cookie.split("; ").find((entry) => entry.startsWith(prefix));
  return value ? decodeURIComponent(value.slice(prefix.length)) : "";
}

function trackingContext() {
  return {
    fbp: readCookie("_fbp"),
    fbc: readCookie("_fbc"),
    eventSourceUrl: typeof window === "undefined" ? "" : window.location.href,
  };
}

export const initiatePayment = (payment, options) =>
  post("/api/initiate-payment", { ...payment, ...trackingContext() }, options);

export const verifyPayment = (payment, options) =>
  post("/api/verify-payment", { ...payment, ...trackingContext() }, options);

export function readPayment() {
  try {
    const stored = JSON.parse(sessionStorage.getItem(PAYMENT_KEY) || "null");
    if (stored && typeof stored.txnid === "string") return stored;
  } catch {
    // Keep route navigation working when browser storage is unavailable.
  }
  return memoryPayment;
}

export function savePayment(payment) {
  memoryPayment = payment;
  try {
    sessionStorage.setItem(PAYMENT_KEY, JSON.stringify(payment));
  } catch {
    // The current tab can still retain its payment context in memory.
  }
  return payment;
}

export function clearPayment() {
  memoryPayment = null;
  try {
    sessionStorage.removeItem(PAYMENT_KEY);
  } catch {
    // No persisted context remains accessible to this tab.
  }
}

