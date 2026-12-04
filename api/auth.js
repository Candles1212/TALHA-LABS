"use strict";
const crypto=require("crypto");
const {db,sha,token,requireUser,createSession,clearCookie,ADMIN_EMAIL,cookie}=require("../lib/mongodb-auth");
const hashPassword=(password,salt=crypto.randomBytes(16).toString("hex"))=>new Promise((resolve,reject)=>crypto.scrypt(password,salt,64,(e,key)=>e?reject(e):resolve({salt,hash:key.toString("hex")})));
const verifyPassword=async(p,u)=>{const h=await hashPassword(p,u.passwordSalt);return crypto.timingSafeEqual(Buffer.from(h.hash,"hex"),Buffer.from(u.passwordHash,"hex"));};
async function mail(to,subject,html){
 if(!process.env.RESEND_API_KEY||!process.env.RESEND_FROM)throw new Error("Email sending is not configured. Add RESEND_API_KEY and RESEND_FROM in Vercel.");
 const r=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+process.env.RESEND_API_KEY,"Content-Type":"application/json"},body:JSON.stringify({from:process.env.RESEND_FROM,to,subject,html})});
 if(!r.ok)throw new Error("Email provider rejected the message. Check sender-domain settings.");
}
async function issueLink(d,user,purpose){
 await d.collection("auth_tokens").deleteMany({userId:String(user._id),purpose});
 const raw=token(32),expiresAt=new Date(Date.now()+(purpose==="verify"?24:1)*3600000);
 await d.collection("auth_tokens").insertOne({tokenHash:sha(raw),userId:String(user._id),purpose,expiresAt,createdAt:new Date()});
 const deploymentHost=String(process.env.VERCEL_URL||"").replace(/^https?:\/\//,"").replace(/\/$/,"");
 const safeHost=deploymentHost&&/^[a-z0-9.-]+\\.vercel\\.app$/i.test(deploymentHost)&&deploymentHost.includes("talhalabs")?deploymentHost:"talhalabs.vercel.app";
 const url="https://"+safeHost+"/login/?"+(purpose==="verify"?"verify=":"reset=")+encodeURIComponent(raw);
 const html=purpose==="verify" ? '<p>Confirm your email for TALHA LABS Patient Portal.</p><p><a href="'+url+'">Verify email address</a></p><p>This link expires in 24 hours and can be used once.</p>' : '<p>A password reset was requested for your TALHA LABS account.</p><p><a href="'+url+'">Set a new password</a></p><p>This link expires in 1 hour and can be used once.</p>';
 await mail(user.email,purpose==="verify"?"Verify your TALHA LABS account":"Reset your TALHA LABS password",html);
}
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
 const action=String(req.query?.action||"");
 try{
  const d=await db(),users=d.collection("auth_users");
  if(req.method==="GET"&&action==="session"){
   try{return res.status(200).json({user:await requireUser(req)});}
   catch(e){if(e.status===401||e.status===403)return res.status(200).json({user:null});throw e;}
  }
  if(req.method!=="POST"){res.setHeader("Allow","GET, POST");return res.status(405).json({error:"Method not allowed"});}
  const body=req.body||{},email=String(body.email||"").trim().toLowerCase(),password=String(body.password||"");
  if(action==="register"){
   if(!email||email.length>254||password.length<10)return res.status(400).json({error:"Enter a valid email and a password of at least 10 characters."});
   if(email===ADMIN_EMAIL)return res.status(403).json({error:"This address is reserved for the administrator."});
   if(!process.env.RESEND_API_KEY||!process.env.RESEND_FROM)return res.status(503).json({error:"Patient registration email is not configured. Please contact the laboratory administrator."});
   if(await users.findOne({email}))return res.status(409).json({error:"Account already exists. Sign in or request a reset link."});
   const p=await hashPassword(password),u={_id:crypto.randomUUID(),email,role:"patient",passwordSalt:p.salt,passwordHash:p.hash,createdAt:new Date(),emailVerifiedAt:null};
   await users.insertOne(u);
   try{await issueLink(d,u,"verify");}
   catch(mailError){
    await users.deleteOne({_id:u._id});
    await d.collection("auth_tokens").deleteMany({userId:String(u._id),purpose:"verify"});
    console.error("Patient verification email failed:",mailError.message);
    return res.status(503).json({error:"Verification email could not be sent. No account was saved; please try again later or contact the laboratory."});
   }
   return res.status(201).json({ok:true,message:"Account created. Check your email to verify before signing in."});
  }
  if(action==="bootstrap-admin"){
   if(email!==ADMIN_EMAIL||!process.env.ADMIN_BOOTSTRAP_TOKEN||req.headers["x-bootstrap-token"]!==process.env.ADMIN_BOOTSTRAP_TOKEN)return res.status(403).json({error:"Admin bootstrap is not authorized."});
   if(password.length<12)return res.status(400).json({error:"Set a password of at least 12 characters."});
   const existing=await users.findOne({email:ADMIN_EMAIL});if(existing)return res.status(409).json({error:"Admin setup has already been completed. Remove ADMIN_BOOTSTRAP_TOKEN from Vercel."});
   const p=await hashPassword(password),u={_id:crypto.randomUUID(),email:ADMIN_EMAIL,role:"admin",passwordSalt:p.salt,passwordHash:p.hash,createdAt:new Date(),emailVerifiedAt:new Date()};
   await users.insertOne(u);
   return res.status(200).json({ok:true,user:await createSession(u,res)});
  }
  if(action==="login"){
   const u=await users.findOne({email});
   if(!u||!await verifyPassword(password,u))return res.status(401).json({error:"Email or password is incorrect."});
   if(!u.emailVerifiedAt)return res.status(403).json({error:"Please verify your email using the link sent to your inbox."});
   return res.status(200).json({user:await createSession(u,res)});
  }
  if(action==="logout"){
   const raw=cookie(req,"tl_session");if(raw)await d.collection("auth_sessions").deleteOne({tokenHash:sha(raw)});
   clearCookie(res,"tl_session");res.setHeader("Set-Cookie","tl_csrf=; Path=/; Secure; SameSite=Lax; Max-Age=0");return res.status(200).json({ok:true});
  }
  if(action==="verify"||action==="reset"){
   const raw=String(body.token||""),record=await d.collection("auth_tokens").findOne({tokenHash:sha(raw),purpose:action,expiresAt:{$gt:new Date()}});
   if(!record)return res.status(400).json({error:"This link is invalid or expired. Request a fresh link."});
   if(action==="verify")await users.updateOne({_id:record.userId,role:"patient"},{$set:{emailVerifiedAt:new Date()}});
   else{if(password.length<10)return res.status(400).json({error:"Password must be at least 10 characters."});const p=await hashPassword(password);await users.updateOne({_id:record.userId},{$set:{passwordSalt:p.salt,passwordHash:p.hash,passwordUpdatedAt:new Date()}});await d.collection("auth_sessions").deleteMany({userId:record.userId});}
   await d.collection("auth_tokens").deleteMany({userId:record.userId,purpose:action});
   return res.status(200).json({ok:true,message:action==="verify"?"Email verified. You can now sign in.":"Password changed. Sign in with your new password."});
  }
  if(action==="forgot"){
   const u=await users.findOne({email});if(u)try{await issueLink(d,u,"reset");}catch(mailError){console.error("Reset email failed:",mailError.message);}
   return res.status(200).json({ok:true,message:"If the account exists, a password-reset email has been sent."});
  }
  if(action==="staff-list"){
   const admin=await requireUser(req,"admin");
   const staff=await users.find({role:"staff"},{projection:{passwordHash:0,passwordSalt:0}}).sort({createdAt:-1}).toArray();
   return res.status(200).json({staff:staff.map(u=>({id:String(u._id),name:u.name,email:u.email,position:u.position,department:u.department,createdAt:u.createdAt}))});
  }
  if(action==="staff-create"){
   const admin=await requireUser(req,"admin");
   const name=String(body.name||"").trim(),position=String(body.position||"").trim(),department=String(body.department||"").trim();
   if(!name||name.length>100||!email||email.length>254||!position||position.length>120||!department||department.length>80)return res.status(400).json({error:"Complete all staff fields with valid lengths."});
   if(email===ADMIN_EMAIL)return res.status(400).json({error:"Administrator email cannot be used for staff."});
   if(await users.findOne({email}))return res.status(409).json({error:"An account with this email already exists."});
   const temporaryPassword=token(12),p=await hashPassword(temporaryPassword),u={_id:crypto.randomUUID(),email,role:"staff",name,position,department,passwordSalt:p.salt,passwordHash:p.hash,createdAt:new Date(),emailVerifiedAt:new Date(),createdBy:admin.id};
   await users.insertOne(u);await d.collection("audit_logs").insertOne({action:"staff_account_created",actorId:admin.id,targetEmail:email,at:new Date()});
   return res.status(201).json({ok:true,temporaryPassword});
  }
  if(action==="staff-reset"){
   const admin=await requireUser(req,"admin"),target=String(body.id||"");
   const u=await users.findOne({_id:target,role:"staff"});if(!u)return res.status(404).json({error:"Staff account not found."});
   const temporaryPassword=token(12),p=await hashPassword(temporaryPassword);
   await users.updateOne({_id:target,role:"staff"},{$set:{passwordSalt:p.salt,passwordHash:p.hash,passwordUpdatedAt:new Date()}});
   await d.collection("auth_sessions").deleteMany({userId:target});
   await d.collection("audit_logs").insertOne({action:"staff_password_reset",actorId:admin.id,targetEmail:u.email,at:new Date()});
   return res.status(200).json({ok:true,temporaryPassword});
  }
  if(action==="staff-delete"){
   const admin=await requireUser(req,"admin"),target=String(body.id||"");
   const u=await users.findOne({_id:target,role:"staff"});if(!u)return res.status(404).json({error:"Staff account not found."});
   await users.deleteOne({_id:target,role:"staff"});await d.collection("auth_sessions").deleteMany({userId:target});await d.collection("auth_tokens").deleteMany({userId:target});
   await d.collection("audit_logs").insertOne({action:"staff_account_deleted",actorId:admin.id,targetEmail:u.email,at:new Date()});
   return res.status(200).json({ok:true});
  }
  if(action==="admin-invite"){
   const admin=await requireUser(req,"admin");
   if(!email||email===ADMIN_EMAIL)return res.status(400).json({error:"Enter a patient email address."});
   let u=await users.findOne({email});
   if(!u){const p=await hashPassword(token(24));u={_id:crypto.randomUUID(),email,role:"patient",passwordSalt:p.salt,passwordHash:p.hash,createdAt:new Date(),emailVerifiedAt:null};await users.insertOne(u);}
   if(u.role!=="patient")return res.status(403).json({error:"Only patient accounts can receive patient verification."});
   try{await issueLink(d,u,u.emailVerifiedAt?"reset":"verify");}
   catch(mailError){console.error("Admin patient auth email failed:",mailError.message);return res.status(503).json({error:"Email delivery failed. Check RESEND_API_KEY, RESEND_FROM, and sender-domain verification in Vercel, then retry."});}
   await d.collection("audit_logs").insertOne({action:"patient_auth_link_sent",actorId:admin.id,targetEmail:email,at:new Date()});
   return res.status(200).json({ok:true,message:u.emailVerifiedAt?"Password-reset email queued. Check inbox and spam.":"Verification email queued. Check inbox and spam."});
  }
  return res.status(404).json({error:"Unknown authentication action."});
 }catch(e){console.error("Mongo auth error:",e.message);return res.status(e.status||500).json({error:e.status?e.message:"Authentication service failed. Check server configuration."});}
};
