import { createHash } from "node:crypto";

const META_GRAPH_VERSION = "v25.0";

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function normalizedEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function normalizedPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

function firstHeader(value) {
  return Array.isArray(value) ? value[0] : value;
}

function clientIp(req) {
  const forwarded = firstHeader(req?.headers?.["x-forwarded-for"]);
  return String(forwarded || req?.socket?.remoteAddress || "").split(",")[0].trim();
}

function safeStoredUserData(value) {
  if (!value || typeof value !== "object") return {};
  const output = {};
  if (Array.isArray(value.em) && /^[a-f0-9]{64}$/.test(value.em[0] || "")) output.em = [value.em[0]];
  if (Array.isArray(value.ph) && /^[a-f0-9]{64}$/.test(value.ph[0] || "")) output.ph = [value.ph[0]];
  if (typeof value.fbp === "string" && value.fbp.startsWith("fb.")) output.fbp = value.fbp.slice(0, 255);
  if (typeof value.fbc === "string" && value.fbc.startsWith("fb.")) output.fbc = value.fbc.slice(0, 255);
  if (typeof value.client_ip_address === "string") output.client_ip_address = value.client_ip_address.slice(0, 64);
  if (typeof value.client_user_agent === "string") output.client_user_agent = value.client_user_agent.slice(0, 512);
  return output;
}

function sourceUrl(req, requestedUrl) {
  const requestHost = String(
    firstHeader(req?.headers?.["x-forwarded-host"]) || firstHeader(req?.headers?.host) || "",
  ).split(":")[0].toLowerCase();
  try {
    const url = new URL(String(requestedUrl || ""));
    if ((url.protocol === "https:" || url.protocol === "http:")
      && (!requestHost || url.hostname.toLowerCase() === requestHost)) return url.href;
  } catch {
    // Fall back to the configured storefront origin below.
  }
  const configuredHost = String(
    process.env.SITE_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL || requestHost,
  ).replace(/^https?:\/\//, "").replace(/\/$/, "");
  return configuredHost ? `https://${configuredHost}/payment` : "https://newsitedemo.vercel.app/payment";
}

export function buildStoredMetaUserData({ req, email, phone, fbp, fbc }) {
  const userData = {};
  const ip = clientIp(req);
  const userAgent = firstHeader(req?.headers?.["user-agent"]);
  const cleanEmail = normalizedEmail(email);
  const cleanPhone = normalizedPhone(phone);

  if (ip) userData.client_ip_address = ip;
  if (userAgent) userData.client_user_agent = String(userAgent).slice(0, 512);
  if (cleanEmail) userData.em = [sha256(cleanEmail)];
  if (cleanPhone) userData.ph = [sha256(cleanPhone)];
  if (typeof fbp === "string" && fbp.startsWith("fb.")) userData.fbp = fbp.slice(0, 255);
  if (typeof fbc === "string" && fbc.startsWith("fb.")) userData.fbc = fbc.slice(0, 255);
  return userData;
}

export function buildMetaPurchaseEvent({
  req,
  transactionId,
  amount,
  email,
  phone,
  fbp,
  fbc,
  storedUserData,
  eventSourceUrl,
  eventTime = Math.floor(Date.now() / 1000),
}) {
  const userData = {
    ...buildStoredMetaUserData({ req, email, phone, fbp, fbc }),
    ...safeStoredUserData(storedUserData),
  };

  return {
    event_name: "Purchase",
    event_time: eventTime,
    event_id: transactionId,
    action_source: "website",
    event_source_url: sourceUrl(req, eventSourceUrl),
    user_data: userData,
    custom_data: {
      currency: "INR",
      value: Number(amount),
      order_id: transactionId,
    },
  };
}

export async function sendMetaPurchase(input) {
  const pixelId = String(process.env.META_PIXEL_ID || "").trim();
  const accessToken = String(process.env.META_CAPI_ACCESS_TOKEN || "").trim();
  if (!/^\d+$/.test(pixelId) || !accessToken) return { sent: false, reason: "not_configured" };
  if (typeof input.transactionId !== "string" || !input.transactionId || input.transactionId.length > 128) {
    return { sent: false, reason: "invalid_transaction" };
  }
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) return { sent: false, reason: "invalid_amount" };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  try {
    const payload = { data: [buildMetaPurchaseEvent({ ...input, amount })] };
    if (process.env.META_TEST_EVENT_CODE) payload.test_event_code = process.env.META_TEST_EVENT_CODE;

    const response = await fetch(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(accessToken)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      },
    );
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.error) {
      throw new Error(result.error?.message || `Meta CAPI returned ${response.status}`);
    }
    return { sent: true, eventsReceived: result.events_received };
  } finally {
    clearTimeout(timeout);
  }
}

