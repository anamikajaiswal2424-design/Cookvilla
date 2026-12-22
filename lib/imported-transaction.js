import { MongoClient } from "mongodb";

const SUCCESS_STATUSES = new Set(["SUCCESS", "TXN_SUCCESS", "COMPLETED", "PAID"]);
const FAILURE_STATUSES = new Set(["FAILURE", "FAILED", "TXN_FAILURE", "DECLINED"]);

let clientPromise;

function getClient() {
  const uri = process.env.MONGODB_URI;
  if (!uri) return null;

  if (!clientPromise) {
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 4_000,
      maxPoolSize: 10,
    });
    clientPromise = client.connect().catch((error) => {
      clientPromise = undefined;
      throw error;
    });
  }
  return clientPromise;
}

function unixTime(value) {
  if (value === undefined || value === null || value === "") return undefined;
  const numeric = Number(value);
  const date = Number.isFinite(numeric)
    ? new Date(numeric < 10_000_000_000 ? numeric * 1_000 : numeric)
    : new Date(value);
  const time = date.getTime();
  return Number.isFinite(time) ? Math.floor(time / 1_000) : undefined;
}

export async function getMongoDatabase() {
  const client = getClient();
  if (!client) return null;
  return (await client).db(process.env.MONGODB_DB || "paytm_db");
}

export async function pingMongoDatabase() {
  const database = await getMongoDatabase();
  if (!database) return { connected: false, reason: "not_configured" };
  await database.command({ ping: 1 });
  return { connected: true };
}

export function normalizeImportedTransaction(document) {
  if (!document) return { status: "pending" };

  const upstreamStatus = String(document.status || "").trim().toUpperCase();
  const amount = Number(document.amount);
  const result = {
    status: SUCCESS_STATUSES.has(upstreamStatus)
      ? "success"
      : FAILURE_STATUSES.has(upstreamStatus)
        ? "failure"
        : "pending",
  };

  if (Number.isFinite(amount) && amount > 0) result.amount = amount;
  const utr = document.utr || document.bankTxnId || document.bankTransactionId || document.bizOrderId;
  if (utr) result.utr = String(utr);
  const eventTime = unixTime(
    document.successAt
      || document.updatedAt
      || document.createdAt
      || document.txnDate
      || document.timestamp,
  );
  if (eventTime) result.eventTime = eventTime;
  return result;
}

export async function checkImportedTransaction(transactionId) {
  const database = await getMongoDatabase();
  if (!database || typeof transactionId !== "string" || !transactionId || transactionId.length > 128) {
    return { status: "pending" };
  }

  const collectionName = process.env.MONGODB_TRANSACTIONS_COLLECTION || "transactions";
  const document = await database.collection(collectionName).findOne(
    {
      $or: [
        { orderId: transactionId },
        { merchantTransId: transactionId },
        { comment: transactionId },
        { bizOrderId: transactionId },
      ],
    },
    {
      projection: {
        status: 1,
        amount: 1,
        utr: 1,
        bankTxnId: 1,
        bankTransactionId: 1,
        bizOrderId: 1,
        successAt: 1,
        updatedAt: 1,
        createdAt: 1,
        txnDate: 1,
        timestamp: 1,
      },
      sort: { updatedAt: -1, createdAt: -1 },
    },
  );

  return normalizeImportedTransaction(document);
}

