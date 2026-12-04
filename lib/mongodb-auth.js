"use strict";
const crypto = require("crypto");
const { MongoClient } = require("mongodb");
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "ahmedcottage@gmail.com").trim().toLowerCase();
const DB_NAME = process.env.MONGODB_DB || "talha_labs";
let state = globalThis.__talhaLabsAuthMongo;
if (!state) state = globalThis.__talhaLabsAuthMongo = { client: null, promise: null };
async function db() {
  if (!process.env.MONGODB_URI) throw new Error("MongoDB is not configured.");
  if (!state.promise) {
    state.client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000, maxPoolSize: 10 });
    state.promise = state.client.connect().then(async client => {
      const database=client.db(DB_NAME);
      await Promise.all([
        database.collection("auth_users").createIndex({email:1},{unique:true}),
        database.collection("auth_sessions").createIndex({tokenHash:1},{unique:true}),
        database.collection("auth_sessions").createIndex({expiresAt:1},{expireAfterSeconds:0}),
        database.collection("auth_sessions").createIndex({userId:1}),
        database.collection("auth_tokens").createIndex({tokenHash:1},{unique:true}),
        database.collection("auth_tokens").createIndex({expiresAt:1},{expireAfterSeconds:0})
      ]);
      return database;
    });
  }
  return state.promise;
}
const sha = value => crypto.createHash("sha256").update(String(value)).digest("hex");
function token(bytes=32) { return crypto.randomBytes(bytes).toString("base64url"); }
function cookie(req,name) {
  const raw = req.headers.cookie || "";
  const pair = raw.split(";").map(s=>s.trim()).find(s=>s.startsWith(name+"="));
  return pair ? decodeURIComponent(pair.slice(name.length+1)) : "";
}
function setCookie(res,name,value,opts={}) {
  const parts=[name+"="+encodeURIComponent(value),"Path=/","HttpOnly","Secure","SameSite=Lax"];
  if(opts.maxAge!==undefined) parts.push("Max-Age="+opts.maxAge);
  res.setHeader("Set-Cookie",parts.join("; "));
}
function clearCookie(res,name) { res.setHeader("Set-Cookie",name+"=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0"); }
async function requireUser(req, role) {
  const raw=cookie(req,"tl_session");
  if(!raw) { const e=new Error("Sign in to continue."); e.status=401; throw e; }
  const d=await db(), s=await d.collection("auth_sessions").findOne({tokenHash:sha(raw),expiresAt:{$gt:new Date()}});
  if(!s) { const e=new Error("Your session expired. Sign in again."); e.status=401; throw e; }
  const u=await d.collection("auth_users").findOne({_id:s.userId,disabled:{$ne:true}});
  if(!u||!u.emailVerifiedAt) { const e=new Error("Verify your email before using the portal."); e.status=403; throw e; }
  if(role==="admin" && (u.role!=="admin" || u.email!==ADMIN_EMAIL)) { const e=new Error("Administrator access required."); e.status=403; throw e; }
  if(role==="patient" && u.role!=="patient") { const e=new Error("Patient account required."); e.status=403; throw e; }
  if(["POST","PUT","PATCH","DELETE"].includes(req.method)) {
    const origin=req.headers.origin;
    if(origin) {
      const requestHost=String(req.headers.host||"").toLowerCase();
      const allowedHost=requestHost==="talhalabs.vercel.app"||(requestHost.endsWith(".vercel.app")&&requestHost.includes("talhalabs"));
      if(!allowedHost||origin!=="https://"+requestHost) { const e=new Error("Invalid request origin."); e.status=403; throw e; }
    }
    const csrf=cookie(req,"tl_csrf"), supplied=req.headers["x-csrf-token"]||"";
    if(!csrf||csrf!==supplied||sha(csrf)!==s.csrfHash) { const e=new Error("Security check failed. Reload and try again."); e.status=403; throw e; }
  }
  return {id:String(u._id),email:u.email,role:u.role,name:u.name||"",department:u.department||"",position:u.position||"",csrf:s.csrfHash?cookie(req,"tl_csrf"):""};
}
async function createSession(user,res) {
  const d=await db(), raw=token(), csrf=token(24), now=new Date(), expiresAt=new Date(now.getTime()+7*86400000);
  await d.collection("auth_sessions").insertOne({tokenHash:sha(raw),csrfHash:sha(csrf),userId:String(user._id),createdAt:now,expiresAt});
  setCookie(res,"tl_session",raw,{maxAge:604800});
  res.setHeader("Set-Cookie",[ "tl_session="+encodeURIComponent(raw)+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800", "tl_csrf="+encodeURIComponent(csrf)+"; Path=/; Secure; SameSite=Lax; Max-Age=604800" ]);
  return {id:String(user._id),email:user.email,role:user.role,name:user.name||"",department:user.department||"",position:user.position||"",csrf};
}
module.exports={db,sha,token,cookie,setCookie,clearCookie,requireUser,createSession,ADMIN_EMAIL};
