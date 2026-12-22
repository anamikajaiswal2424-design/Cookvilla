# Kitchan payment flow

The payment page, app modals, QR popup and confirmation/failure screens are
ported from the uploaded Kitchan project. The main store's cart, products,
prices, address, order summary and existing Pixel IDs are unchanged.

The payment page creates a transaction when its cart amount is ready. Continue
opens PhonePe, Paytm or the QR popup. PhonePe uses the reference native COLLECT
link and waiting modal; it deliberately does not poll. Paytm and QR poll the
trusted MongoDB importer and the Paytm status API, then navigate to
`/PaymentConfirmation` or `/PaymentFailed` on a terminal status. App
cancellation appears after 60 seconds. The five-minute
countdown is display-only, as in the supplied source. QR close leaves tracking
active; explicit app cancellation stops it. Failure shows the source five-second
loading spinner before the red-cross screen.

## Configuration

Set `PAYMENT_UPI_ID` in Vercel (or local `.env.local`) to the actual receiver.
`PAYMENT_PAYEE_NAME` and `PHONEPE_MERCHANT_NAME` are optional display names.
The legacy `PAYTM_UPI_ID` and `PAYTM_MERCHANT_NAME` names remain supported.
`PAYTM_MID` enables the supplied Paytm status lookup; without it the status stays
pending unless the trusted importer finds a matching terminal transaction.
`PAYTM_ENV=test` selects staging; omit it for production.

`MONGODB_URI`, `MONGODB_DB` and `MONGODB_TRANSACTIONS_COLLECTION` configure the
server-only importer database. A success is accepted only when the generated
transaction ID matches an imported `orderId`, `merchantTransId`, `comment` or
`bizOrderId` whose status is terminal.

`META_PIXEL_ID` and `META_CAPI_ACCESS_TOKEN` enable a server-side Meta Purchase
event after trusted success. The receipt also fires the browser Pixel Purchase
with the same transaction ID as `eventID`, allowing Meta to deduplicate Pixel
and Conversions API copies.

The uploaded `.env.txt` contains an example receiver and an empty merchant ID;
it is not production configuration. Configure real values securely in Vercel,
then redeploy. Do not commit credentials or send them in chat. PhonePe never
auto-confirms in this reference. A real Paytm merchant test is still needed to
establish that the listener records the direct UPI reference in a supported
transaction field.

Receipt display follows the source query details. Main-store cart clearing and
Purchase analytics are only applied once to the matching successful payment
retained by the browser, so viewing a receipt cannot delete a later shopping
cart. There is no additional verification screen or required secret on the
success page.

## Validation and preview

Use the existing isolated checkout; no Git worktree is needed.

```sh
npm ci
npm run test:payment
npm run build
npm run dev -- --host 127.0.0.1
```

Vite serves the same payment APIs locally; Vercel serves them ahead of the SPA
fallback. Tests use mocked gateway responses. Screenshots are preview renders
with test-only payment data; no real payment is made. Real receiver configuration
is required for production. Existing `/thank-you`, `/success.html`,
`/payment-failed` and `/failed.html` aliases remain supported.
