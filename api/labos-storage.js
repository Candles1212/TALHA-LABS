const { MongoClient } = require("mongodb");

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
const MONGODB_URI = process.env.MONGODB_URI;
const ADMIN_EMAIL = "ahmedcottage@gmail.com";
const DB_NAME = "talha_labs";

let cached = globalThis.__talhaLabsMongo;
if (!cached) {
  cached = globalThis.__talhaLabsMongo = { client: null, promise: null };
}

async function mongoDb() {
  if (!MONGODB_URI) throw new Error("MongoDB is not configured on the server.");
  if (!cached.promise) {
    cached.client = new MongoClient(MONGODB_URI, {
      serverSelectionTimeoutMS: 10000,
      maxPoolSize: 5
    });
    cached.promise = cached.client.connect().then(client => client.db(DB_NAME));
  }
  return cached.promise;
}

async function authenticate(req) {
  const authorization = req.headers.authorization || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY) {
    const error = new Error("Sign in to LabOS first.");
    error.status = 401;
    throw error;
  }

  const response = await fetch(SUPABASE_URL + "/auth/v1/user", {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + token }
  });
  if (!response.ok) {
    const error = new Error("Your session is invalid or expired. Please sign in again.");
    error.status = 401;
    throw error;
  }
  const user = await response.json();
  if ((user.email || "").toLowerCase() !== ADMIN_EMAIL) {
    const error = new Error("This account is not authorized for LabOS.");
    error.status = 403;
    throw error;
  }
  return user;
}

function validWorkspace(value) {
  return value && typeof value === "object" &&
    Array.isArray(value.patients) && Array.isArray(value.orders) &&
    Array.isArray(value.tests) && Array.isArray(value.rates);
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Vary", "Authorization");

  if (req.method !== "GET" && req.method !== "PUT" && req.method !== "DELETE") {
    res.setHeader("Allow", "GET, PUT, DELETE");
    return res.status(405).json({ error: "Method not allowed." });
  }

  try {
    const user = await authenticate(req);
    const db = await mongoDb();
    const workspace = db.collection("workspace_state");

    if (req.method === "GET") {
      const saved = await workspace.findOne({ _id: "main" });
      return res.status(200).json({
        exists: Boolean(saved),
        payload: saved ? saved.payload : null,
        updatedAt: saved ? saved.updatedAt : null
      });
    }

    if (req.method === "DELETE") {
      if (req.body?.action === "clear_audit_logs") {
        if (req.body.confirmAuditClear !== "TALHA_LABS_CLEAR_AUDIT_LOGS") {
          return res.status(400).json({ error: "Audit-log cleanup confirmation is missing." });
        }
        const cleared = await db.collection("audit_logs").deleteMany({});
        return res.status(200).json({ ok: true, auditLogsRemoved: cleared.deletedCount });
      }
      if (!req.body || req.body.confirmCloudClean !== "TALHA_LABS_CLOUD_CLEAN") {
        return res.status(400).json({ error: "Cloud cleanup confirmation is missing." });
      }
      const now = new Date();
      const workspaceRemoved = await workspace.deleteOne({ _id: "main" });
      const patientsRemoved = await db.collection("patients").deleteMany({ workspaceId: "main" });
      const resultsRemoved = await db.collection("results").deleteMany({ workspaceId: "main" });
      const visitsRemoved = await db.collection("visits").deleteMany({ workspaceId: "main" });
      await db.collection("audit_logs").insertOne({
        action: "cloud_workspace_cleaned",
        actorId: user.id,
        workspaceRemoved: workspaceRemoved.deletedCount,
        patientsRemoved: patientsRemoved.deletedCount,
        resultsRemoved: resultsRemoved.deletedCount,
        visitsRemoved: visitsRemoved.deletedCount,
        at: now
      });
      return res.status(200).json({
        ok: true,
        workspaceRemoved: workspaceRemoved.deletedCount,
        patientsRemoved: patientsRemoved.deletedCount,
        resultsRemoved: resultsRemoved.deletedCount,
        visitsRemoved: visitsRemoved.deletedCount
      });
    }

    const payload = req.body;
    if (!validWorkspace(payload)) {
      return res.status(400).json({ error: "The LabOS workspace payload is invalid." });
    }
    const bytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
    if (bytes > 900000) {
      return res.status(413).json({ error: "Workspace is too large for one safe save." });
    }

    const now = new Date();
    await workspace.updateOne(
      { _id: "main" },
      { $set: { payload, updatedAt: now, updatedBy: user.id } },
      { upsert: true }
    );

    const patients = db.collection("patients");
    // Read portal links BEFORE replacing the mirror, then restore only links whose registered email is unchanged.
    const validPatients = payload.patients.filter(p => p && typeof p.id === "string" && p.id.length < 160);
    const existingLinks = validPatients.length ? await patients.find(
      { workspaceId: "main", _id: { $in: validPatients.map(p => p.id) } },
      { projection: { portalUserId: 1, portalEmail: 1 } }
    ).toArray() : [];
    const linkedUsers = new Map(existingLinks.map(p => [p._id, { userId: p.portalUserId, email: p.portalEmail }]));
    // Keep the collection an exact mirror, so admin removals also revoke portal access.
    await patients.deleteMany({ workspaceId: "main" });
    if (validPatients.length) {
      await patients.bulkWrite(validPatients.map(p => ({
        replaceOne: {
          filter: { _id: p.id },
          replacement: {
            ...p, _id: p.id, workspaceId: "main", updatedAt: now,
            ...(linkedUsers.get(p.id)?.userId && String(p.email || "").trim().toLowerCase() === String(linkedUsers.get(p.id).email || "").trim().toLowerCase()
              ? { portalUserId: linkedUsers.get(p.id).userId, portalEmail: linkedUsers.get(p.id).email }
              : {})
          },
          upsert: true
        }
      })), { ordered: false });
    }

    const resultRows = [];
    for (const order of payload.orders) {
      if (!order || typeof order.id !== "string" || !Array.isArray(order.items)) continue;
      order.items.forEach((item, index) => {
        if (item && item.result !== undefined && item.result !== "") {
          const resultId = order.id + "_" + index;
          resultRows.push({
            replaceOne: {
              filter: { _id: resultId },
              replacement: {
                _id: resultId, orderId: order.id, patientId: order.patientId,
                testId: item.testId || null, testName: item.name || "",
                result: item.result, flag: item.flag || "", unit: item.unit || "",
                referenceRange: item.range || "", workspaceId: "main", updatedAt: now
              },
              upsert: true
            }
          });
        }
      });
    }
    const resultsCollection = db.collection("results");
    await resultsCollection.deleteMany({ workspaceId: "main" });
    if (resultRows.length) await resultsCollection.bulkWrite(resultRows, { ordered: false });

    await db.collection("audit_logs").insertOne({
      action: "workspace_saved",
      actorId: user.id,
      patientsSaved: payload.patients.length,
      resultRowsSaved: resultRows.length,
      at: now
    });

    return res.status(200).json({
      ok: true, savedAt: now.toISOString(),
      patientsSaved: payload.patients.length,
      resultRowsSaved: resultRows.length
    });
  } catch (error) {
    console.error("LabOS storage API error:", error.message);
    return res.status(error.status || 500).json({
      error: error.status ? error.message : "Cloud save failed. Your browser copy is kept; retry after checking the connection."
    });
  }
};
