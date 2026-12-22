import { checkPaytmStatus } from "../lib/payment.js";
import { checkImportedTransaction } from "../lib/imported-transaction.js";
import { confirmAndDeliverPurchase, recordPurchaseIntent } from "../lib/purchase-tracking.js";

const LONG_POLL_TIMEOUT_MS = 9_000;
const PAYTM_API_INTERVAL_MS = 2_500;

async function checkTrustedSources(txnid) {
  const results = await Promise.allSettled([
    checkImportedTransaction(txnid),
    checkPaytmStatus(txnid),
  ]);
  const statuses = results
    .filter((result) => result.status === "fulfilled")
    .map((result) => result.value);
  return statuses.find((result) => result.status === "success")
    || statuses.find((result) => result.status === "failure")
    || { status: "pending" };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed" });
  }

  try {
    const { txnid, amount, email, phone, fbp, fbc, eventSourceUrl } = req.body || {};
    if (!txnid) return res.status(400).json({ success: false, error: "Transaction ID required" });

    if (Number(amount) > 0) {
      await recordPurchaseIntent({
        req,
        transactionId: txnid,
        amount,
        email,
        phone,
        fbp,
        fbc,
        eventSourceUrl,
      }).catch((error) => console.error("Purchase context refresh failed:", error.message));
    }

    const start = Date.now();
    while (Date.now() - start < LONG_POLL_TIMEOUT_MS) {
      const result = await checkTrustedSources(txnid);
      if (result.status === "success" || result.status === "failure") {
        let meta = { sent: false, queued: false };
        if (result.status === "success") {
          const delivery = await confirmAndDeliverPurchase({
            req,
            transactionId: txnid,
            amount: result.amount || amount,
            utr: result.utr,
            eventTime: result.eventTime,
            email,
            phone,
            fbp,
            fbc,
            eventSourceUrl,
          }).catch((error) => {
            console.error("Meta Purchase persistence failed:", error.message);
            return { sent: false, reason: "queued" };
          });
          meta = { sent: delivery.sent === true, queued: delivery.sent !== true };
        }
        return res.status(200).json({
          success: true,
          status: result.status,
          utr: result.utr,
          amount: result.amount,
          meta,
        });
      }

      const elapsed = Date.now() - start;
      if (elapsed + PAYTM_API_INTERVAL_MS >= LONG_POLL_TIMEOUT_MS) break;
      await new Promise((resolve) => setTimeout(resolve, PAYTM_API_INTERVAL_MS));
    }

    return res.status(200).json({ success: true, status: "pending" });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, status: "pending" });
  }
}

