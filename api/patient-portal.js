const { MongoClient } = require("mongodb");

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = "talha_labs";

let cached = globalThis.__talhaLabsPatientMongo;
if (!cached) cached = globalThis.__talhaLabsPatientMongo = { client: null, promise: null };

async function mongoDb() {
  if (!MONGODB_URI) throw new Error("Patient portal storage is not configured.");
  if (!cached.promise) {
    cached.client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 10000, maxPoolSize: 5 });
    cached.promise = cached.client.connect().then(client => client.db(DB_NAME));
  }
  return cached.promise;
}

async function getUser(req) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY) {
    const e = new Error("Please sign in to your patient account."); e.status = 401; throw e;
  }
  const response = await fetch(SUPABASE_URL + "/auth/v1/user", {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + token }
  });
  if (!response.ok) { const e = new Error("Your session expired. Sign in again."); e.status = 401; throw e; }
  const user = await response.json();
  if (!user.email || !user.email_confirmed_at) {
    const e = new Error("Verify your email address before connecting your patient record."); e.status = 403; throw e;
  }
  return user;
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Vary", "Authorization");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  try {
    const user = await getUser(req);
    const db = await mongoDb();
    const patients = db.collection("patients");
    const email = String(user.email).trim().toLowerCase();

    if (req.method === "POST") {
      const code = String(req.body?.patientCode || "").trim().toUpperCase();
      const suppliedEmail = String(req.body?.email || "").trim().toLowerCase();
      if (!code || code.length > 100 || suppliedEmail !== email) {
        return res.status(400).json({ error: "Enter the patient reference and the same verified email registered by the laboratory." });
      }
      const workspace = await db.collection("workspace_state").findOne({ _id: "main" });
      const patient = workspace?.payload?.patients?.find(p =>
        String(p.code || "").trim().toUpperCase() === code &&
        String(p.email || "").trim().toLowerCase() === email
      );
      if (!patient) return res.status(404).json({ error: "We couldn't match this reference and verified email. Contact TALHA LABS to check your registration." });

      const linked = await patients.findOne({ _id: patient.id, workspaceId: "main" });
      if (!linked) return res.status(409).json({ error: "This patient record is not synced to the secure cloud yet. Ask the laboratory to save the record." });
      if (linked.portalUserId && linked.portalUserId !== user.id) {
        return res.status(409).json({ error: "This patient record is already connected to another account. Contact the laboratory for help." });
      }
      const anotherRecord = await patients.findOne({ workspaceId: "main", portalUserId: user.id, _id: { $ne: patient.id } });
      if (anotherRecord) return res.status(409).json({ error: "One patient portal account can be linked to one patient record. Please contact the laboratory." });
      const linkedResult = await patients.updateOne(
        { _id: patient.id, workspaceId: "main", $or: [{ portalUserId: { $exists: false } }, { portalUserId: null }, { portalUserId: user.id }] },
        { $set: { portalUserId: user.id, portalEmail: email, portalLinkedAt: new Date() } }
      );
      const confirmedLink = await patients.findOne({ _id: patient.id, workspaceId: "main", portalUserId: user.id });
      if (!confirmedLink) return res.status(409).json({ error: "This patient record was linked to another account at the same time. Please sign in and contact the laboratory if needed." });
      return res.status(200).json({ ok: true, patientName: patient.name, patientCode: patient.code });
    }

    const link = await patients.findOne({ workspaceId: "main", portalUserId: user.id });
    if (!link) return res.status(200).json({ linked: false, reports: [] });
    const workspace = await db.collection("workspace_state").findOne({ _id: "main" });
    const payload = workspace?.payload;
    if (!payload) return res.status(200).json({ linked: false, reports: [] });
    const patient = payload.patients?.find(p => p.id === link._id);
    if (!patient) return res.status(200).json({ linked: false, reports: [] });

    const reports = (payload.orders || [])
      .filter(o => o.patientId === patient.id && o.portalReleased === true && Array.isArray(o.items) && o.items.length && o.items.every(i => String(i.result ?? "").trim() !== ""))
      .map(o => ({
        id: String(o.id), orderCode: String(o.code || ""), date: String(o.date || ""),
        releasedAt: o.portalReleasedAt || null,
        patient: { name: patient.name || "", code: patient.code || "", age: patient.age || "", gender: patient.gender || "" },
        laboratory: { name: payload.lab?.name || "TALHA LABS Clinical Laboratory", address: payload.lab?.address || "", phone: payload.lab?.phone || "" },
        reportDesign: { title: payload.design?.title || "LABORATORY TEST REPORT", header: payload.design?.header || "", footer: payload.design?.footer || "", color: payload.design?.color || "#16834b" },
        items: o.items.map(i => ({
          name: String(i.name || ""), result: String(i.result || ""), unit: String(i.unit || ""),
          referenceRange: String(i.range || ""), flag: String(i.flag || ""), comment: String(i.comment || "")
        }))
      }));
    return res.status(200).json({ linked: true, patientName: patient.name || "", patientCode: patient.code || "", reports });
  } catch (error) {
    console.error("Patient portal API error:", error.message);
    return res.status(error.status || 500).json({ error: error.status ? error.message : "The patient portal could not load securely. Please try again." });
  }
};
