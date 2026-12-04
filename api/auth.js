// Single authentication endpoint: /api/auth  (GET ?action=me, POST {action: register|login|logout|verify|forgot|reset})
const nodemailer = require("nodemailer");
const {
  ADMIN_EMAIL, httpError, getDb, hashPassword, verifyPassword, dummyHash, randomToken, sha256,
  issueSession, clearSession, publicUser, requireUser, checkOrigin, clientIp, rateLimit
} = require("./_auth");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TOKEN_RE = /^[a-f0-9]{64}$/;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

function siteUrl() {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, "");
  if (process.env.VERCEL_ENV === "production") return "https://" + (process.env.VERCEL_PROJECT_PRODUCTION_URL || "talhalabs.vercel.app");
  if (process.env.VERCEL_URL) return "https://" + process.env.VERCEL_URL;
  return "https://talhalabs.vercel.app";
}

async function sendMail(to, subject, text, link, buttonLabel) {
  const user = process.env.SMTP_USER, pass = process.env.SMTP_PASS;
  if (!user || !pass) throw httpError(503, "Email service is not configured yet. Please contact the laboratory.");
  const port = Number(process.env.SMTP_PORT || 465);
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.gmail.com", port, secure: port === 465, auth: { user, pass }
  });
  const html = '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#17372a">' +
    '<h2 style="color:#075b36">TALHA LABS</h2><p>' + text + '</p>' +
    '<p><a href="' + link + '" style="display:inline-block;background:#16834b;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:bold">' + buttonLabel + '</a></p>' +
    '<p style="font-size:12px;color:#6b7f75">If the button does not work, copy this link into your browser:<br>' + link + '</p>' +
    '<p style="font-size:12px;color:#6b7f75">If you did not request this, you can ignore this email.</p></div>';
  try {
    await transport.sendMail({
      from: process.env.MAIL_FROM || "TALHA LABS <" + user + ">", to, subject,
      text: text + "\n\n" + link + "\n\nIf you did not request this, ignore this email.", html
    });
  } catch (err) {
    console.error("Email send failed:", err.message);
    throw httpError(502, "We could not send the email right now. Please try again later.");
  }
}

function cleanEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) throw httpError(400, "Enter a valid email address.");
  return email;
}

function cleanPassword(value) {
  const password = String(value || "");
  if (password.length < 8 || password.length > 128) throw httpError(400, "Use a password between 8 and 128 characters.");
  return password;
}

async function register(db, req, body) {
  const email = cleanEmail(body.email), password = cleanPassword(body.password);
  if (email === ADMIN_EMAIL) throw httpError(400, "This address cannot be used for patient registration.");
  const ip = clientIp(req);
  await rateLimit(db, "reg:ip:" + ip, 10, 3600);
  await rateLimit(db, "reg:email:" + email, 3, 3600);
  const users = db.collection("users");
  const message = "Account created. Check your email to verify your address, then sign in.";
  let existing = await users.findOne({ email });
  if (existing && existing.emailVerified) return { ok: true, message };

  const token = randomToken();
  const verifyFields = { verifyTokenHash: sha256(token), verifyExpires: new Date(Date.now() + 24 * 3600 * 1000) };
  let created = false;
  if (existing) {
    // Unverified account: only re-send the link. The original password is kept so nobody can hijack a pending registration.
    await users.updateOne({ _id: existing._id }, { $set: verifyFields });
  } else {
    const doc = {
      _id: require("crypto").randomUUID(), email, passwordHash: await hashPassword(password),
      emailVerified: false, tokenVersion: 0, failedAttempts: 0, createdAt: new Date(), ...verifyFields
    };
    try {
      await users.insertOne(doc);
      created = doc._id;
    } catch (err) {
      if (err.code === 11000) return { ok: true, message };
      throw err;
    }
  }
  try {
    await sendMail(email, "Verify your TALHA LABS account",
      "Welcome to the TALHA LABS patient portal. Please confirm your email address to activate your account.",
      siteUrl() + "/login/?verify=" + token, "Verify my email");
  } catch (err) {
    if (created) await users.deleteOne({ _id: created });
    throw err;
  }
  return { ok: true, message };
}

async function login(db, req, res, body) {
  const email = String(body.email || "").trim().toLowerCase(), password = String(body.password || "");
  if (!email || !password || password.length > 128) throw httpError(400, "Enter your email and password.");
  await rateLimit(db, "login:ip:" + clientIp(req), 30, 900);
  await rateLimit(db, "login:email:" + email, 12, 900);
  const users = db.collection("users");
  const user = await users.findOne({ email });
  const matches = await verifyPassword(password, user && user.passwordHash ? user.passwordHash : await dummyHash());
  const now = Date.now();
  if (user && user.lockUntil && user.lockUntil.getTime() > now) {
    throw httpError(429, "Too many failed attempts. Please try again in a few minutes.");
  }
  if (!user || !user.passwordHash || !matches) {
    if (user) {
      const fails = (user.failedAttempts || 0) + 1;
      const update = fails >= MAX_FAILS
        ? { $set: { failedAttempts: 0, lockUntil: new Date(now + LOCK_MS) } }
        : { $set: { failedAttempts: fails } };
      await users.updateOne({ _id: user._id }, update);
    }
    throw httpError(401, "Incorrect email or password.");
  }
  if (!user.emailVerified) throw httpError(403, "Please verify your email first. Check your inbox and spam folder.");
  if (user.failedAttempts || user.lockUntil) {
    await users.updateOne({ _id: user._id }, { $set: { failedAttempts: 0 }, $unset: { lockUntil: "" } });
  }
  issueSession(res, user);
  return { ok: true, user: publicUser(user) };
}

async function verifyEmail(db, res, body) {
  const token = String(body.token || "");
  if (!TOKEN_RE.test(token)) throw httpError(400, "This verification link is not valid.");
  const now = new Date();
  const user = await db.collection("users").findOneAndUpdate(
    { verifyTokenHash: sha256(token), verifyExpires: { $gt: now } },
    { $set: { emailVerified: true, verifiedAt: now }, $unset: { verifyTokenHash: "", verifyExpires: "" } },
    { returnDocument: "after" }
  );
  if (!user) throw httpError(400, "This verification link is invalid or has expired. Register again to get a new link.");
  issueSession(res, user);
  return { ok: true, user: publicUser(user) };
}

async function forgot(db, req, body) {
  const email = cleanEmail(body.email);
  await rateLimit(db, "forgot:ip:" + clientIp(req), 8, 3600);
  await rateLimit(db, "forgot:email:" + email, 3, 3600);
  const users = db.collection("users");
  const message = "If the account exists, a password reset email has been sent.";
  let user = await users.findOne({ email });
  if (!user && email === ADMIN_EMAIL) {
    // First-time admin setup: the reset link proves mailbox ownership, then the admin chooses a password.
    user = { _id: require("crypto").randomUUID(), email, emailVerified: false, tokenVersion: 0, failedAttempts: 0, createdAt: new Date() };
    try { await users.insertOne(user); } catch (err) { if (err.code !== 11000) throw err; user = await users.findOne({ email }); }
  }
  if (!user) return { ok: true, message };
  const token = randomToken();
  await users.updateOne({ _id: user._id }, { $set: { resetTokenHash: sha256(token), resetExpires: new Date(Date.now() + 3600 * 1000) } });
  await sendMail(email, "Reset your TALHA LABS password",
    "We received a request to set a new password for your TALHA LABS account. This link is valid for 1 hour.",
    siteUrl() + "/login/?reset=" + token, "Choose a new password");
  return { ok: true, message };
}

async function reset(db, req, body) {
  const token = String(body.token || "");
  const password = cleanPassword(body.password);
  if (!TOKEN_RE.test(token)) throw httpError(400, "This reset link is not valid.");
  await rateLimit(db, "reset:ip:" + clientIp(req), 20, 3600);
  const users = db.collection("users");
  const hash = sha256(token), now = new Date();
  const user = await users.findOne({ resetTokenHash: hash, resetExpires: { $gt: now } });
  if (!user) throw httpError(400, "This reset link is invalid or has expired. Request a new one.");
  const result = await users.updateOne(
    { _id: user._id, resetTokenHash: hash },
    {
      $set: { passwordHash: await hashPassword(password), emailVerified: true, verifiedAt: user.verifiedAt || now, failedAttempts: 0 },
      $inc: { tokenVersion: 1 },
      $unset: { resetTokenHash: "", resetExpires: "", lockUntil: "", verifyTokenHash: "", verifyExpires: "" }
    }
  );
  if (!result.modifiedCount) throw httpError(400, "This reset link was already used. Request a new one.");
  return { ok: true, message: "Password updated. You can now sign in." };
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Vary", "Cookie");
  res.setHeader("X-Content-Type-Options", "nosniff");
  try {
    if (req.method === "GET") {
      if (String(req.query && req.query.action) !== "me") throw httpError(400, "Unknown request.");
      try {
        return res.status(200).json({ user: await requireUser(req) });
      } catch (err) {
        if (err.status === 401) return res.status(200).json({ user: null });
        throw err;
      }
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      throw httpError(405, "Method not allowed.");
    }
    checkOrigin(req);
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const action = String(body.action || "");
    if (action === "logout") { clearSession(res); return res.status(200).json({ ok: true }); }
    const db = await getDb();
    let result;
    if (action === "register") result = await register(db, req, body);
    else if (action === "login") result = await login(db, req, res, body);
    else if (action === "verify") result = await verifyEmail(db, res, body);
    else if (action === "forgot") result = await forgot(db, req, body);
    else if (action === "reset") result = await reset(db, req, body);
    else throw httpError(400, "Unknown request.");
    return res.status(200).json(result);
  } catch (error) {
    if (!error.status) console.error("Auth API error:", error);
    return res.status(error.status || 500).json({ error: error.status ? error.message : "Something went wrong. Please try again." });
  }
};
