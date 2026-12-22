import { retryOutstandingPurchases } from "../lib/purchase-tracking.js";
import { pingMongoDatabase } from "../lib/imported-transaction.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed" });
  }

  const secret = String(process.env.CRON_SECRET || "");
  if (!secret || req.headers?.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }

  try {
    const database = await pingMongoDatabase();
    const summary = await retryOutstandingPurchases({ limit: 20 });
    console.log("Meta purchase retry completed", summary);
    return res.status(200).json({ success: true, database, summary });
  } catch (error) {
    console.error("Meta purchase retry failed:", error.message);
    return res.status(500).json({ success: false, error: "Retry job failed" });
  }
}

