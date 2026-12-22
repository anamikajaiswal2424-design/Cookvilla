import {
  generateOrderId,
  buildUpiUrl,
  buildQrCodeUrl,
  buildPaytmIntent,
  buildPhonepeIntent,
} from "../lib/payment.js";
import { recordPurchaseIntent } from "../lib/purchase-tracking.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed" });
  }

  try {
    const upiId = process.env.PAYMENT_UPI_ID || process.env.PAYTM_UPI_ID;
    const merchantName = process.env.PAYMENT_PAYEE_NAME || process.env.PAYTM_MERCHANT_NAME || "Store";
    const phonepeMerchantName = process.env.PHONEPE_MERCHANT_NAME || merchantName;

    if (!upiId) {
      return res.status(500).json({ success: false, error: "No UPI configured — set PAYMENT_UPI_ID" });
    }

    const body = req.body || {};
    const numAmount = Number(body.amount);
    if (!body.amount || !Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({ success: false, error: body.amount ? "Invalid amount" : "amount is required" });
    }

    const txnid = generateOrderId();
    const upiUrl = buildUpiUrl(numAmount, txnid, upiId, merchantName);
    const qrCodeUrl = buildQrCodeUrl(upiUrl);
    const paytmIntent = buildPaytmIntent(numAmount, txnid, upiId, merchantName);
    const phonepeIntent = buildPhonepeIntent(numAmount, txnid, upiId, phonepeMerchantName);

    let trackingReady = false;
    try {
      const tracking = await recordPurchaseIntent({
        req,
        transactionId: txnid,
        amount: numAmount,
        email: body.email,
        phone: body.phone,
        fbp: body.fbp,
        fbc: body.fbc,
        eventSourceUrl: body.eventSourceUrl,
      });
      trackingReady = tracking.stored === true;
    } catch (error) {
      console.error("Purchase intent persistence failed:", error.message);
    }

    return res.status(200).json({
      success: true,
      txnid,
      amount: numAmount,
      upiUrl,
      qrCodeUrl,
      paytmIntent,
      phonepeIntent,
      merchantName,
      upiId,
      trackingReady,
    });
  } catch (err) {
    console.error("initiate-payment error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
}

