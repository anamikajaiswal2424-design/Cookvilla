import { buildStoredMetaUserData, sendMetaPurchase } from "./meta.js";
import { checkImportedTransaction, getMongoDatabase } from "./imported-transaction.js";

const HOUR_MS = 60 * 60 * 1_000;
const DAY_MS = 24 * HOUR_MS;
const RETENTION_MS = 7 * DAY_MS;
const LEASE_MS = 2 * 60 * 1_000;
let indexPromise;

function validTransactionId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 128;
}

function safeText(value, max = 500) {
  return String(value || "").trim().slice(0, max);
}

function validAmount(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : undefined;
}

async function purchasesCollection() {
  const database = await getMongoDatabase();
  if (!database) return null;
  const collection = database.collection(process.env.META_PURCHASES_COLLECTION || "meta_purchase_events");
  if (!indexPromise) {
    indexPromise = Promise.all([
      collection.createIndex({ transactionId: 1 }, { unique: true }),
      collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      collection.createIndex({ metaStatus: 1, retryUntil: 1, nextRetryAt: 1 }),
    ]).catch((error) => {
      indexPromise = undefined;
      throw error;
    });
  }
  await indexPromise;
  return collection;
}

export async function recordPurchaseIntent(input) {
  if (!validTransactionId(input.transactionId)) return { stored: false, reason: "invalid_transaction" };
  const amount = validAmount(input.amount);
  if (!amount) return { stored: false, reason: "invalid_amount" };
  const collection = await purchasesCollection();
  if (!collection) return { stored: false, reason: "not_configured" };

  const now = new Date();
  const userData = buildStoredMetaUserData(input);
  const set = {
    amount,
    updatedAt: now,
  };
  if (Object.keys(userData).length) set.userData = userData;
  const eventSourceUrl = safeText(input.eventSourceUrl, 1_000);
  if (eventSourceUrl) set.eventSourceUrl = eventSourceUrl;

  await collection.updateOne(
    { transactionId: input.transactionId },
    {
      $setOnInsert: {
        transactionId: input.transactionId,
        paymentStatus: "pending",
        metaStatus: "pending",
        attempts: 0,
        createdAt: now,
        retryUntil: new Date(now.getTime() + DAY_MS),
        expiresAt: new Date(now.getTime() + RETENTION_MS),
      },
      $set: set,
    },
    { upsert: true },
  );
  return { stored: true };
}

async function markPaymentSuccess(input) {
  const collection = await purchasesCollection();
  if (!collection) return null;
  const now = new Date();
  const amount = validAmount(input.amount);
  const successAt = Number.isFinite(Number(input.eventTime))
    ? new Date(Number(input.eventTime) * 1_000)
    : now;
  const set = {
    paymentStatus: "success",
    successAt,
    updatedAt: now,
  };
  if (amount) set.amount = amount;
  if (input.utr) set.utr = safeText(input.utr, 128);

  await collection.updateOne(
    { transactionId: input.transactionId },
    {
      $setOnInsert: {
        transactionId: input.transactionId,
        metaStatus: "pending",
        attempts: 0,
        createdAt: now,
        expiresAt: new Date(now.getTime() + RETENTION_MS),
      },
      $set: set,
      $max: { retryUntil: new Date(now.getTime() + DAY_MS) },
    },
    { upsert: true },
  );
  return collection;
}

async function releaseFailure(collection, transactionId, reason) {
  const now = new Date();
  await collection.updateOne(
    { transactionId, metaStatus: { $ne: "sent" } },
    {
      $set: {
        metaStatus: "failed",
        metaLastError: safeText(reason || "delivery_failed"),
        nextRetryAt: new Date(now.getTime() + 15 * 60 * 1_000),
        updatedAt: now,
      },
      $unset: { leaseUntil: "" },
    },
  );
}

export async function deliverMetaPurchase(transactionId, req) {
  if (!validTransactionId(transactionId)) return { sent: false, reason: "invalid_transaction" };
  const collection = await purchasesCollection();
  if (!collection) return { sent: false, reason: "not_configured" };
  const now = new Date();
  const claimedResult = await collection.findOneAndUpdate(
    {
      transactionId,
      paymentStatus: "success",
      metaStatus: { $ne: "sent" },
      retryUntil: { $gte: now },
      $and: [
        { $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }] },
        { $or: [{ nextRetryAt: { $exists: false } }, { nextRetryAt: { $lte: now } }] },
      ],
    },
    {
      $set: {
        metaStatus: "processing",
        leaseUntil: new Date(now.getTime() + LEASE_MS),
        lastAttemptAt: now,
        updatedAt: now,
      },
      $inc: { attempts: 1 },
    },
    { returnDocument: "after" },
  );
  const claimed = claimedResult?.value || claimedResult;
  if (!claimed?.transactionId) {
    const existing = await collection.findOne({ transactionId }, { projection: { metaStatus: 1 } });
    return existing?.metaStatus === "sent"
      ? { sent: true, reason: "already_sent" }
      : { sent: false, reason: "not_due" };
  }

  try {
    const result = await sendMetaPurchase({
      req,
      transactionId,
      amount: claimed.amount,
      storedUserData: claimed.userData,
      eventSourceUrl: claimed.eventSourceUrl,
      eventTime: claimed.successAt instanceof Date
        ? Math.floor(claimed.successAt.getTime() / 1_000)
        : Math.floor(Date.now() / 1_000),
    });
    if (!result.sent) {
      await releaseFailure(collection, transactionId, result.reason);
      return result;
    }
    await collection.updateOne(
      { transactionId },
      {
        $set: {
          metaStatus: "sent",
          metaSentAt: new Date(),
          eventsReceived: Number(result.eventsReceived || 0),
          updatedAt: new Date(),
        },
        $unset: { leaseUntil: "", nextRetryAt: "", metaLastError: "" },
      },
    );
    return result;
  } catch (error) {
    await releaseFailure(collection, transactionId, error.message);
    return { sent: false, reason: "delivery_failed" };
  }
}

export async function confirmAndDeliverPurchase(input) {
  await recordPurchaseIntent(input).catch((error) => {
    console.error("Purchase tracking context update failed:", error.message);
  });
  await markPaymentSuccess(input);
  return deliverMetaPurchase(input.transactionId, input.req);
}

export async function retryOutstandingPurchases({ limit = 20 } = {}) {
  const collection = await purchasesCollection();
  if (!collection) throw new Error("MONGODB_URI is not configured");
  const now = new Date();
  const rows = await collection.find(
    {
      metaStatus: { $ne: "sent" },
      retryUntil: { $gte: now },
      $or: [{ nextRetryAt: { $exists: false } }, { nextRetryAt: { $lte: now } }],
    },
    { projection: { transactionId: 1, paymentStatus: 1 } },
  ).sort({ lastAttemptAt: 1, createdAt: 1 }).limit(Math.min(Math.max(limit, 1), 50)).toArray();

  const summary = { checked: rows.length, pending: 0, failed: 0, sent: 0, alreadySent: 0 };
  for (const row of rows) {
    let paymentStatus = row.paymentStatus;
    if (paymentStatus !== "success") {
      const imported = await checkImportedTransaction(row.transactionId);
      paymentStatus = imported.status;
      if (paymentStatus === "success") {
        await markPaymentSuccess({ transactionId: row.transactionId, ...imported });
      } else if (paymentStatus === "failure") {
        await collection.updateOne(
          { transactionId: row.transactionId },
          { $set: { paymentStatus: "failure", retryUntil: now, updatedAt: now } },
        );
        summary.failed += 1;
        continue;
      } else {
        summary.pending += 1;
        continue;
      }
    }

    const delivery = await deliverMetaPurchase(row.transactionId);
    if (delivery.sent && delivery.reason === "already_sent") summary.alreadySent += 1;
    else if (delivery.sent) summary.sent += 1;
    else summary.failed += 1;
  }
  return summary;
}

