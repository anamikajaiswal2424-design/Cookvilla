import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { generateOrderId, buildUpiUrl, buildQrCodeUrl, buildPaytmIntent, buildPhonepeIntent, checkPaytmStatus } from '../lib/payment.js';
import { normalizeImportedTransaction } from '../lib/imported-transaction.js';
import { buildMetaPurchaseEvent, sendMetaPurchase } from '../lib/meta.js';
import initiate from '../api/initiate-payment.js';
import verify from '../api/verify-payment.js';

const originalFetch = globalThis.fetch;
const originalSetTimeout = globalThis.setTimeout;
const originalNow = Date.now;
let saved;
beforeEach(() => {
  saved = Object.fromEntries(['PAYTM_UPI_ID', 'PAYTM_MID', 'PAYTM_MERCHANT_NAME', 'PHONEPE_MERCHANT_NAME', 'PAYTM_ENV'].map((name) => [name, process.env[name]]));
  process.env.PAYTM_UPI_ID = 'test-only@paytm';
  process.env.PAYTM_MID = 'TEST_ONLY_MID';
  process.env.PAYTM_MERCHANT_NAME = 'Test Store';
  delete process.env.PHONEPE_MERCHANT_NAME;
  delete process.env.PAYTM_ENV;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.setTimeout = originalSetTimeout;
  Date.now = originalNow;
  for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
});
const response = () => ({ code: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
const orderId = 'TXN123456789012312345';
const upstream = (overrides = {}) => ({ STATUS: 'TXN_SUCCESS', MID: 'TEST_ONLY_MID', ORDERID: orderId, TXNAMOUNT: '279.50', BANKTXNID: 'TEST_UTR', GATEWAYNAME: 'UPI', TXNID: 'TEST_GATEWAY_TXN', ...overrides });
const mockFetch = (value) => { globalThis.fetch = async () => ({ json: async () => value }); };

test('order IDs use the original Kitchan TXN format', () => {
  assert.match(generateOrderId(), /^TXN\d{14,18}$/);
});
test('UPI, Paytm and QR preserve the reference amount, receiver and order', () => {
  const upi = buildUpiUrl(279.5, orderId, 'test-only@paytm', 'Test Store');
  const paytm = buildPaytmIntent(279.5, orderId, 'test-only@paytm', 'Test Store');
  for (const link of [upi, paytm]) {
    const params = new URL(link).searchParams;
    assert.equal(params.get('pa'), 'test-only@paytm');
    assert.equal(params.get('am'), '279.5');
    assert.equal(params.get('pn'), 'Test Store');
    assert.equal(params.get('tn'), orderId);
    assert.equal(params.get('tr'), orderId);
  }
  assert.equal(new URL(buildQrCodeUrl(upi)).searchParams.get('data'), upi);
  assert.match(paytm, /^paytmmp:\/\/cash_wallet\?/);
  assert.ok(new URL(paytm).searchParams.get('sign'));
});
test('PhonePe uses Kitchan native COLLECT payload, including Unicode merchant', () => {
  const link = buildPhonepeIntent(279.5, orderId, 'test-only@paytm', 'दुकान');
  const params = new URL(link).searchParams;
  const payload = JSON.parse(Buffer.from(params.get('data'), 'base64').toString());
  assert.equal(params.get('id'), 'p2ppayment');
  assert.equal(payload.p2pPaymentCheckoutParams.checkoutType, 'COLLECT');
  assert.equal(payload.p2pPaymentCheckoutParams.initialAmount, 27950);
  assert.equal(payload.p2pPaymentCheckoutParams.note.message, orderId);
  assert.equal(payload.contact.name, 'दुकान');
  assert.equal(payload.contact.vpa, 'test-only@paytm');
});
test('initiate accepts reference amount contract without merchant ID or signing secret', async () => {
  delete process.env.PAYTM_MID;
  const res = response();
  await initiate({ method: 'POST', body: { amount: 279.5, productinfo: 'Order' } }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.amount, 279.5);
  assert.equal(res.body.upiId, 'test-only@paytm');
  assert.equal(res.body.verificationToken, undefined);
  assert.equal(res.headers['Cache-Control'], 'no-store');
});
test('initiate keeps reference missing receiver failure instead of requiring new configuration', async () => {
  delete process.env.PAYTM_UPI_ID;
  const res = response();await initiate({ method: 'POST', body: { amount: 279 } }, res);
  assert.equal(res.code, 500);
  assert.equal(res.body.error, 'No UPI configured — set PAYMENT_UPI_ID');
});
test('initiate validates absent, zero, negative, nonfinite and malformed amounts', async () => {
  for (const amount of [undefined, 0, -1, 'NaN', 'Infinity', {}]) {
    const res = response();await initiate({ method: 'POST', body: { amount } }, res);
    assert.equal(res.code, 400);
  }
});
test('both APIs reject non-POST requests', async () => {
  for (const handler of [initiate, verify]) {
    const res = response();await handler({ method: 'GET' }, res);assert.equal(res.code, 405);
  }
});
test('verify requires only the original transaction ID input', async () => {
  const missing = response();await verify({ method: 'POST', body: {} }, missing);
  assert.equal(missing.code, 400);
  mockFetch(upstream());
  const res = response();await verify({ method: 'POST', body: { txnid: orderId } }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.status, 'success');
  assert.equal(res.body.amount, '279.50');
  assert.equal(res.body.utr, 'TEST_UTR');
});
test('missing MID stays pending without any external request', async () => {
  delete process.env.PAYTM_MID;
  let called = false;globalThis.fetch = async () => { called = true; throw new Error('must not call'); };
  assert.deepEqual(await checkPaytmStatus(orderId), { status: 'pending' });
  assert.equal(called, false);
});
test('successful Paytm result requires matching merchant and transaction', async () => {
  mockFetch(upstream());
  assert.deepEqual(await checkPaytmStatus(orderId), { status: 'success', utr: 'TEST_UTR', amount: '279.50', gateway: 'UPI' });
  for (const overrides of [{ MID: 'different' }, { ORDERID: 'different' }]) {
    mockFetch(upstream(overrides));assert.equal((await checkPaytmStatus(orderId)).status, 'pending');
  }
});
test('reference failure mapping keeps missing/new orders pending', async () => {
  for (const data of [{ STATUS: 'PENDING' }, {}, upstream({ STATUS: 'TXN_FAILURE', RESPMSG: 'Invalid Order Id' }), upstream({ STATUS: 'TXN_FAILURE', RESPMSG: 'No record found' }), upstream({ STATUS: 'FAILED', TXNID: '' })]) {
    mockFetch(data);assert.equal((await checkPaytmStatus(orderId)).status, 'pending');
  }
  mockFetch(upstream({ STATUS: 'TXN_FAILURE', RESPMSG: 'Declined' }));assert.equal((await checkPaytmStatus(orderId)).status, 'failure');
});
test('upstream exceptions remain pending as in Kitchan', async () => {
  globalThis.fetch = async () => { throw new Error('offline'); };
  assert.deepEqual(await checkPaytmStatus(orderId), { status: 'pending' });
});
test('Paytm environment chooses official staging or production endpoint', async () => {
  let requested;
  globalThis.fetch = async (url) => { requested = new URL(url);return { json: async () => ({ STATUS: 'PENDING' }) }; };
  await checkPaytmStatus(orderId);
  assert.equal(requested.hostname, 'securegw.paytm.in');
  assert.deepEqual(JSON.parse(requested.searchParams.get('JsonData')), { MID: 'TEST_ONLY_MID', ORDERID: orderId });
  process.env.PAYTM_ENV = 'test';await checkPaytmStatus(orderId);
  assert.equal(requested.hostname, 'securegw-stage.paytm.in');
});
test('trusted importer maps only terminal payment statuses', () => {
  assert.deepEqual(normalizeImportedTransaction(null), { status: 'pending' });
  assert.deepEqual(normalizeImportedTransaction({ status: 'PENDING', amount: 279 }), { status: 'pending', amount: 279 });
  assert.deepEqual(
    normalizeImportedTransaction({ status: 'SUCCESS', amount: '279.50', bizOrderId: 'BANK-1' }),
    { status: 'success', amount: 279.5, utr: 'BANK-1' },
  );
  assert.deepEqual(normalizeImportedTransaction({ status: 'FAILED' }), { status: 'failure' });
});
test('Meta Purchase uses the transaction ID for Pixel/CAPI deduplication', () => {
  const event = buildMetaPurchaseEvent({
    req: { headers: { host: 'shop.example', 'user-agent': 'test-agent', 'x-forwarded-for': '203.0.113.8' } },
    transactionId: orderId,
    amount: 279.5,
    email: ' Buyer@Example.com ',
    phone: '98765 43210',
    fbp: 'fb.1.123.456',
    fbc: 'fb.1.123.click',
    eventSourceUrl: 'https://shop.example/payment',
    eventTime: 123456,
  });
  assert.equal(event.event_name, 'Purchase');
  assert.equal(event.event_id, orderId);
  assert.equal(event.custom_data.value, 279.5);
  assert.equal(event.custom_data.currency, 'INR');
  assert.equal(event.user_data.client_user_agent, 'test-agent');
  assert.equal(event.user_data.fbp, 'fb.1.123.456');
  assert.match(event.user_data.em[0], /^[a-f0-9]{64}$/);
  assert.match(event.user_data.ph[0], /^[a-f0-9]{64}$/);
});
test('Meta CAPI sends one Purchase event to the configured Pixel', async () => {
  const previousPixel = process.env.META_PIXEL_ID;
  const previousToken = process.env.META_CAPI_ACCESS_TOKEN;
  process.env.META_PIXEL_ID = '123456789';
  process.env.META_CAPI_ACCESS_TOKEN = 'test-token';
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return { ok: true, status: 200, json: async () => ({ events_received: 1 }) };
  };
  try {
    const result = await sendMetaPurchase({
      req: { headers: { host: 'shop.example', 'user-agent': 'test-agent' } },
      transactionId: orderId,
      amount: 279.5,
      eventSourceUrl: 'https://shop.example/payment',
    });
    assert.deepEqual(result, { sent: true, eventsReceived: 1 });
    assert.match(request.url, /\/v25\.0\/123456789\/events\?/);
    const body = JSON.parse(request.options.body);
    assert.equal(body.data[0].event_id, orderId);
    assert.equal(body.data[0].custom_data.currency, 'INR');
  } finally {
    if (previousPixel === undefined) delete process.env.META_PIXEL_ID; else process.env.META_PIXEL_ID = previousPixel;
    if (previousToken === undefined) delete process.env.META_CAPI_ACCESS_TOKEN; else process.env.META_CAPI_ACCESS_TOKEN = previousToken;
  }
});
test('verify long-polls pending at the source interval then returns pending', async () => {
  let now = 100000;let calls = 0;const waits = [];
  Date.now = () => now;
  globalThis.setTimeout = (fn, delay) => { waits.push(delay);now += delay;queueMicrotask(fn);return 0; };
  globalThis.fetch = async () => { calls++;return { json: async () => ({ STATUS: 'PENDING' }) }; };
  const res = response();await verify({ method: 'POST', body: { txnid: orderId } }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.status, 'pending');
  assert.equal(calls, 4);
  assert.deepEqual(waits, [2500, 2500, 2500]);
});
