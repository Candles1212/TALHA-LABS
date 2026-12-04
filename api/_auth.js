// Shared authentication helpers for TALHA LABS (MongoDB-based, no third-party auth service).
const crypto = require("crypto");
const { promisify } = require("util");
const { MongoClient } = require("mongodb");
const scrypt = promisify(crypto.scrypt);

const MONGODB_URI = process.env.MONGODB_URI;
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "ahmedcottage@gmail.com").trim().toLowerCase();
const DB_NAME = "talha_labs";
const COOKIE_NAME = "tl_session";
const PATIENT_SESSION_SEC = 7 * 24 * 3600;
const ADMIN_SESSION_SEC = 12 * 3600;

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

let cached = globalThis.__talhaLabsAuthMongo;
if (!cached) cached = globalThis.__talhaLabsAuthMongo = { promise: null, indexed: false };

async function getDb() {
  if (!MONGODB_URI) throw httpError(503, "Database is not configured on the server.");
  if (!cached.promise) {
    const client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 10000, maxPoolSize: 5 });
    cached.promise = client.connect().then(c => c.db(DB_NAME)).catch(err => { cached.promise = null; throw err; });
  }
  const db = await cached.promise;
  if (!cached.indexed) {
    try {
      await Promise.all([
        db.collection("users").createIndex({ email: 1 }, { unique: true }),
        db.collection("users").createIndex({ resetTokenHash: 1 }, { sparse: true }),
        db.collection("users").createIndex({ verifyTokenHash: 1 }, { sparse: true }),
        db.collection("rate_limits").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 })
      ]);
      cached.indexed = true;
    } catch (err) {
      console.error("Auth index setup failed:", err.message);
    }
  }
  return db;
}

/* ---------- passwords ---------- */
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return ["scrypt", 16384, salt.toString("base64"), key.toString("base64")].join("$");
}

async function verifyPassword(password, stored) {
  try {
    const [alg, n, salt, hash] = String(stored || "").split("$");
    if (alg !== "scrypt") return false;
    const expected = Buffer.from(hash, "base64");
    const key = await scrypt(password, Buffer.from(salt, "base64"), expected.length, { N: Number(n), r: 8, p: 1 });
    return crypto.timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

let dummyHashPromise = null;
function dummyHash() {
  if (!dummyHashPromise) dummyHashPromise = hashPassword(crypto.randomBytes(12).toString("hex"));
  return dummyHashPromise;
}

/* ---------- one-time tokens (verify email / reset password) ---------- */
function randomToken() { return crypto.randomBytes(32).toString("hex"); }
function sha256(value) { return crypto.createHash("sha256").update(String(value)).digest("hex"); }

/* ---------- signed session cookie ---------- */
function hmac(body) { return crypto.createHmac("sha256", SESSION_SECRET).update(body).digest(); }

function signSession(payload) {
  if (SESSION_SECRET.length < 32) throw httpError(503, "Sign-in is not configured yet (SESSION_SECRET missing on the server).");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return body + "." + hmac(body).toString("base64url");
}

function verifySession(token) {
  if (SESSION_SECRET.length < 32 || !token) return null;
  const [body, sig] = String(token).split(".");
  if (!body || !sig) return null;
  const expected = hmac(body);
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload.exp || payload.exp < Date.now() / 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

function readCookie(req, name) {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return ""; }
    }
  }
  return "";
}

function cookieString(value, maxAge) {
  return COOKIE_NAME + "=" + value + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=" + maxAge;
}

function issueSession(res, user) {
  const isAdmin = user.email === ADMIN_EMAIL;
  const ttl = isAdmin ? ADMIN_SESSION_SEC : PATIENT_SESSION_SEC;
  const now = Math.floor(Date.now() / 1000);
  const token = signSession({ sub: user._id, tv: user.tokenVersion || 0, iat: now, exp: now + ttl });
  res.setHeader("Set-Cookie", cookieString(token, ttl));
}

function clearSession(res) {
  res.setHeader("Set-Cookie", cookieString("", 0));
}

function publicUser(u) {
  return { id: u._id, email: u.email, role: u.email === ADMIN_EMAIL ? "admin" : "patient" };
}

async function requireUser(req) {
  const payload = verifySession(readCookie(req, COOKIE_NAME));
  if (!payload) throw httpError(401, "Please sign in first.");
  const db = await getDb();
  const user = await db.collection("users").findOne({ _id: payload.sub });
  if (!user || (user.tokenVersion || 0) !== payload.tv || !user.emailVerified) {
    throw httpError(401, "Your session has expired. Please sign in again.");
  }
  return publicUser(user);
}

async function requireAdmin(req) {
  const user = await requireUser(req);
  if (user.role !== "admin") throw httpError(403, "This account is not authorized for LabOS.");
  return user;
}

/* ---------- request safety ---------- */
function checkOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  let host = "";
  try { host = new URL(origin).host; } catch { throw httpError(403, "Blocked request."); }
  if (host !== req.headers.host) throw httpError(403, "Blocked request.");
}

function clientIp(req) {
  return String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || (req.socket && req.socket.remoteAddress) || "unknown";
}

// Fixed-window counter stored in MongoDB (TTL index cleans old rows).
async function rateLimit(db, key, max, windowSec, message) {
  const now = new Date();
  const live = { $gt: ["$expireAt", now] };
  const doc = await db.collection("rate_limits").findOneAndUpdate(
    { _id: key },
    [{ $set: {
      count: { $cond: [live, { $add: ["$count", 1] }, 1] },
      expireAt: { $cond: [live, "$expireAt", new Date(now.getTime() + windowSec * 1000)] }
    } }],
    { upsert: true, returnDocument: "after" }
  );
  if (doc && doc.count > max) throw httpError(429, message || "Too many attempts. Please wait a while and try again.");
}

module.exports = {
  ADMIN_EMAIL, httpError, getDb, hashPassword, verifyPassword, dummyHash, randomToken, sha256,
  issueSession, clearSession, publicUser, requireUser, requireAdmin, checkOrigin, clientIp, rateLimit
};
