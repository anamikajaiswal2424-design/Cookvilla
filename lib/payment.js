// Payment helpers — used by /api/initiate-payment to build deep links and by
// /api/verify-payment for the Paytm Order Status check.
//
// Everything is driven by env vars. The UPI VPA, merchant names and MID all
// come from the environment; trusted importer lookup lives in its own module.
//
// ESM adaptation of the supplied Kitchan payment helpers.

const PAYTM_SIGN =
  "AAuN7izDWN5cb8A5scnUiNME+LkZqI2DWgkXlN1McoP6WZABa/KkFTiLvuPRP6/nWK8BPg/rPhb+u4QMrUEX10UsANTDbJaALcSM9b8Wk218X+55T/zOzb7xoiB+BcX8yYuYayELImXJHIgL/c7nkAnHrwUCmbM97nRbCVVRvU0ku3Tr";

function generateOrderId() {
  return "TXN" + Date.now() + Math.floor(Math.random() * 99999);
}

function buildUpiUrl(amount, orderId, upiId, merchantName) {
  return `upi://pay?pa=${upiId}&am=${amount}&pn=${encodeURIComponent(merchantName)}&tn=${orderId}&tr=${orderId}&cu=INR`;
}

function buildQrCodeUrl(upiUrl, size = 220) {
  return `https://api.qrserver.com/v1/create-qr-code/?data=${encodeURIComponent(upiUrl)}&size=${size}x${size}`;
}

function buildPaytmIntent(amount, orderId, upiId, merchantName) {
  return `paytmmp://cash_wallet?pa=${upiId}&pn=${encodeURIComponent(merchantName)}&am=${amount}&cu=INR&tn=${orderId}&tr=${orderId}&mc=4722&&sign=${PAYTM_SIGN}&featuretype=money_transfer`;
}

// PhonePe native P2P COLLECT deep link.
// Opens PhonePe with a collect request prefilled for VPA + amount + note.
//
// PhonePe success is confirmed separately through the trusted importer. The
// order ID in the note is the correlation key used by that server-side flow.

function buildPhonepeIntent(amount, orderId, upiId, merchantName) {
  const ppPayload = {
     contact: { type: "EXTERNAL_MERCHANT", name: merchantName, vpa: upiId },
  
   p2pPaymentCheckoutParams: {
          checkoutType: "COLLECT",
          initialAmount: Math.round(Number(amount) * 100),
          note: { type: "text", message: orderId },
          supportedInstruments: -1
        },
  };
  const base64Payload = Buffer.from(JSON.stringify(ppPayload), "utf8").toString("base64");
  return `phonepe://native?data=${encodeURIComponent(base64Payload)}&id=p2ppayment`;
}

// Paytm Order Status API — the ONLY payment tracking left in the app.
// Works when the customer paid via the Paytm app or scanned the UPI QR, where
// tr=ORDERID is preserved end-to-end so MID+ORDERID resolves.
//
// MID comes from the PAYTM_MID env var. Without it, every check stays pending.
async function checkPaytmStatus(orderId) {
  const mid = process.env.PAYTM_MID;
  if (!mid) return { status: "pending" };

  const endpoint =
    process.env.PAYTM_ENV === "test"
      ? "https://securegw-stage.paytm.in/order/status"
      : "https://securegw.paytm.in/order/status";

  const jsonData = JSON.stringify({ MID: mid, ORDERID: orderId });
  const url = `${endpoint}?JsonData=${encodeURIComponent(jsonData)}`;

  try {
    const res = await fetch(url);
    const data = await res.json();

    if (data.STATUS === "TXN_SUCCESS" && data.MID === mid && data.ORDERID === orderId) {
      return {
        status: "success",
        utr: data.BANKTXNID || "",
        amount: data.TXNAMOUNT || "",
        gateway: data.GATEWAYNAME || "",
      };
    }

    const pendingMessages = ["Invalid Order Id", "No record found", "PENDING"];
    if (data.STATUS === "TXN_FAILURE" || data.STATUS === "FAILED") {
      const msg = data.RESPMSG || "";
      const isNotYetPaid = pendingMessages.some((m) => msg.includes(m)) || !data.TXNID;
      if (isNotYetPaid) return { status: "pending" };
      return { status: "failure" };
    }
    return { status: "pending" };
  } catch (err) {
    return { status: "pending" };
  }
}

export {
  generateOrderId,
  buildUpiUrl,
  buildQrCodeUrl,
  buildPaytmIntent,
  buildPhonepeIntent,
  checkPaytmStatus,
};
