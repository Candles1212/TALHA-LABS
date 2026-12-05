'use strict';

const { MongoClient, ObjectId } = require('mongodb');

const SUPABASE_URL = 'https://krexofxtprmcqkdwlqxq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_zAkPfUsGfUQUK_1VmpW-FA_AJ4gmSpQ';
const ADMIN_EMAIL = 'candles2101@gmail.com';
const DB_NAME = 'talha_labs';
let clientPromise;

function send(res, status, body) {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.end(JSON.stringify(body));
}
function clean(v, max = 250) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
function oid(v) {
  return ObjectId.isValid(String(v || '')) ? new ObjectId(String(v)) : null;
}
async function database() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not configured on the server.');
  if (!clientPromise) {
    const client = new MongoClient(process.env.MONGODB_URI, {
      maxPoolSize: 8, serverSelectionTimeoutMS: 8000
    });
    clientPromise = client.connect().then(async c => {
      const db = c.db(DB_NAME);
      await Promise.all([
        db.collection('patients').createIndex({ patientCode: 1 }, { unique: true }),
        db.collection('patients').createIndex({ emailNormalized: 1 }),
        db.collection('test_catalog').createIndex({ code: 1 }, { unique: true, sparse: true }),
        db.collection('orders').createIndex({ orderNumber: 1 }, { unique: true }),
        db.collection('orders').createIndex({ patientId: 1, createdAt: -1 }),
        db.collection('results').createIndex({ orderId: 1, testId: 1 }, { unique: true }),
        db.collection('results').createIndex({ patientId: 1, isVerified: 1, verifiedAt: -1 })
      ]);
      return db;
    }).catch(err => { clientPromise = null; throw err; });
  }
  return clientPromise;
}
async function identity(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return { error: 'Please sign in again.', status: 401 };
  const response = await fetch(SUPABASE_URL + '/auth/v1/user', {
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token }
  });
  if (!response.ok) return { error: 'Your session is invalid or expired.', status: 401 };
  const user = await response.json();
  const profileResponse = await fetch(
    SUPABASE_URL + '/rest/v1/profiles?user_id=eq.' + encodeURIComponent(user.id) + '&select=role,full_name,email',
    { headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token } }
  );
  if (!profileResponse.ok) return { error: 'Could not validate your portal role.', status: 403 };
  const profiles = await profileResponse.json();
  const profile = profiles[0];
  if (!profile) return { error: 'Your account profile is missing.', status: 403 };
  const email = clean(user.email, 254).toLowerCase();
  return { user, profile, email, admin: profile.role === 'admin' && email === ADMIN_EMAIL };
}
function requireAdmin(who) {
  if (!who.admin) {
    const e = new Error('Administrator permission required.');
    e.status = 403;
    throw e;
  }
}
function audit(db, who, action, extra = {}) {
  return db.collection('audit_logs').insertOne({
    action, actorId: who.user.id, at: new Date(), ...extra
  }).catch(() => {});
}
async function handler(req, res) {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { error: 'Method not allowed.' });
  const action = clean(req.query.action || req.body?.action, 60);
  try {
    if (action === 'health' && req.method === 'GET') {
      const db = await database();
      await db.command({ ping: 1 });
      return send(res, 200, { ok: true, service: 'portal-api', database: 'connected' });
    }
    const who = await identity(req);
    if (who.error) return send(res, who.status, { error: who.error });
    const db = await database();
    const patients = db.collection('patients');
    const tests = db.collection('test_catalog');
    const orders = db.collection('orders');
    const results = db.collection('results');
    const body = req.body || {};

    if (action.startsWith('reset') && req.method === 'POST') {
      requireAdmin(who);
      const labels = {
        resetAllPatientsData: 'ALL PATIENTS DATA',
        resetSelectedPatients: 'SELECTED PATIENTS',
        resetPatientEmails: 'PATIENT EMAILS',
        resetTestCatalog: 'TEST CATALOG',
        resetOrders: 'ORDERS AND BILLING',
        resetReports: 'REPORTS AND RESULTS',
        resetAuditLogs: 'AUDIT LOGS',
        resetAdminData: 'ALL ADMIN-ENTERED DATA'
      };
      if (!Object.prototype.hasOwnProperty.call(labels, action)) return send(res, 400, { error: 'Unknown reset category.' });
      if (clean(body.confirmation, 100) !== 'RESET ' + labels[action]) {
        return send(res, 400, { error: 'Confirmation phrase did not match. Nothing was erased.' });
      }
      let affected = 0;
      if (action === 'resetAllPatientsData') {
        const patientIds = await patients.find({}, { projection: { _id: 1 } }).toArray();
        const ids = patientIds.map(p => p._id);
        const [p, o, r] = await Promise.all([
          patients.deleteMany({}), orders.deleteMany({ patientId: { $in: ids } }),
          results.deleteMany({ patientId: { $in: ids } })
        ]);
        affected = p.deletedCount + o.deletedCount + r.deletedCount;
      } else if (action === 'resetSelectedPatients') {
        const rawIds = Array.isArray(body.patientIds) ? body.patientIds.slice(0, 100) : [];
        const ids = [...new Set(rawIds.map(oid).filter(Boolean).map(String))].map(oid).filter(Boolean);
        if (!ids.length) return send(res, 400, { error: 'Select at least one valid patient. Nothing was erased.' });
        const selected = await patients.find({ _id: { $in: ids } }, { projection: { _id: 1 } }).toArray();
        const validIds = selected.map(p => p._id);
        if (!validIds.length) return send(res, 404, { error: 'Selected patients were not found.' });
        const [p, o, r] = await Promise.all([
          patients.deleteMany({ _id: { $in: validIds } }),
          orders.deleteMany({ patientId: { $in: validIds } }),
          results.deleteMany({ patientId: { $in: validIds } })
        ]);
        affected = p.deletedCount + o.deletedCount + r.deletedCount;
      } else if (action === 'resetPatientEmails') {
        const result = await patients.updateMany({}, { $set: { email: null, emailNormalized: null, linkedUserId: null, updatedAt: new Date() } });
        affected = result.modifiedCount;
      } else if (action === 'resetAdminData') {
        for (const name of ['patients', 'test_catalog', 'orders', 'results']) {
          const result = await db.collection(name).deleteMany({});
          affected += result.deletedCount;
        }
      } else {
        const collection = ({
          resetTestCatalog: 'test_catalog', resetOrders: 'orders',
          resetReports: 'results', resetAuditLogs: 'audit_logs'
        })[action];
        const result = await db.collection(collection).deleteMany({});
        affected = result.deletedCount;
      }
      await audit(db, who, 'admin.reset', { category: labels[action], affected });
      return send(res, 200, { ok: true, category: labels[action], affected, message: 'Reset completed. ' + affected + ' record(s) affected.' });
    }
    if (action === 'adminSummary' && req.method === 'GET') {
      requireAdmin(who);
      const [patientCount, testCount, orderCount, resultCount, recentOrders, catalog] = await Promise.all([
        patients.countDocuments(), tests.countDocuments(), orders.countDocuments(), results.countDocuments(),
        orders.find({}, { projection: { orderNumber: 1, status: 1, total: 1, paymentStatus: 1, createdAt: 1, patientName: 1 } }).sort({ createdAt: -1 }).limit(15).toArray(),
        tests.find({ isActive: true }).sort({ name: 1 }).limit(250).toArray()
      ]);
      return send(res, 200, { counts: { patients: patientCount, tests: testCount, orders: orderCount, results: resultCount }, orders: recentOrders, tests: catalog });
    }
    async function syncSignedInPatient() {
      if (who.admin) return null;
      const userId = who.user.id;
      let patient = await patients.findOne({ linkedUserId: userId });
      if (patient) return patient;
      // Attach an existing admin-created record when its verified email matches.
      if (who.email) {
        patient = await patients.findOne({ emailNormalized: who.email, linkedUserId: null });
        if (patient) {
          const linked = await patients.updateOne({ _id: patient._id, linkedUserId: null }, { $set: { linkedUserId: userId, linkedAt: new Date(), accountCreatedAt: new Date() } });
          if (linked.matchedCount) return await patients.findOne({ _id: patient._id });
        }
      }
      const profileName = clean(who.profile.full_name || who.user.user_metadata?.full_name, 140);
      const fullName = profileName || (who.email ? who.email.split('@')[0] : 'Patient');
      const patientCode = 'TL-' + Date.now().toString().slice(-8) + '-' + Math.floor(100 + Math.random() * 900);
      const doc = {
        patientCode, fullName, email: who.email || null, emailNormalized: who.email || null,
        phone: null, ageYears: null, gender: null, address: null,
        linkedUserId: userId, accountCreatedAt: new Date(), accountSource: 'self-registration',
        createdBy: userId, createdAt: new Date()
      };
      try {
        await patients.insertOne(doc);
        await audit(db, who, 'patient.account_registered', { patientCode });
        return doc;
      } catch (error) {
        // Concurrent sign-in can race; recover by looking up the linked account.
        const existing = await patients.findOne({ linkedUserId: userId });
        if (existing) return existing;
        throw error;
      }
    }
    if (action === 'patients' && req.method === 'GET') {
      requireAdmin(who);
      const list = await patients.find({}, { projection: { patientCode: 1, fullName: 1, email: 1, phone: 1, ageYears: 1, gender: 1, createdAt: 1, accountCreatedAt: 1, accountSource: 1, linkedUserId: 1 } }).sort({ fullName: 1 }).limit(500).toArray();
      return send(res, 200, { patients: list });
    }
    if (action === 'orderOptions' && req.method === 'GET') {
      requireAdmin(who);
      const [patientList, testList, orderList, pending] = await Promise.all([
        patients.find({}, { projection: { patientCode: 1, fullName: 1, email: 1 } }).sort({ fullName: 1 }).limit(500).toArray(),
        tests.find({ isActive: true }).sort({ name: 1 }).limit(250).toArray(),
        orders.find({}, { projection: { orderNumber: 1, patientName: 1, patientCode: 1, status: 1 } }).sort({ createdAt: -1 }).limit(250).toArray(),
        results.find({ isVerified: false }).sort({ createdAt: 1 }).limit(250).toArray()
      ]);
      return send(res, 200, { patients: patientList, tests: testList, orders: orderList, pending });
    }
    if (action === 'registerPatient' && req.method === 'POST') {
      requireAdmin(who);
      const fullName = clean(body.fullName, 140);
      if (!fullName) return send(res, 400, { error: 'Patient name is required.' });
      const patientCode = 'TL-' + Date.now().toString().slice(-8) + '-' + Math.floor(100 + Math.random() * 900);
      const email = clean(body.email, 254).toLowerCase();
      const doc = {
        patientCode, fullName, email: email || null, emailNormalized: email || null,
        phone: clean(body.phone, 30) || null,
        ageYears: body.ageYears === '' || body.ageYears == null ? null : Math.max(0, Math.min(120, Number(body.ageYears))),
        gender: clean(body.gender, 30) || null, address: clean(body.address, 500) || null,
        linkedUserId: null, createdBy: who.user.id, createdAt: new Date()
      };
      await patients.insertOne(doc);
      await audit(db, who, 'patient.created', { patientCode });
      return send(res, 201, { patient: doc });
    }
    if (action === 'addTest' && req.method === 'POST') {
      requireAdmin(who);
      const name = clean(body.name, 160), code = clean(body.code, 40).toUpperCase();
      const price = Number(body.price);
      if (!name || !Number.isFinite(price) || price < 0) return send(res, 400, { error: 'Enter a test name and valid non-negative rate.' });
      const doc = { name, category: clean(body.category, 100) || null, price, isActive: true, createdBy: who.user.id, createdAt: new Date() };
      if (code) doc.code = code;
      await tests.insertOne(doc);
      await audit(db, who, 'test.created', { testName: name });
      return send(res, 201, { test: doc });
    }
    if (action === 'updatePatient' && req.method === 'POST') {
      requireAdmin(who);
      const id = oid(body.patientId), name = clean(body.fullName, 140);
      if (!id || !name) return send(res, 400, { error: 'Patient ID and name required.' });
      const email = clean(body.email, 254).toLowerCase();
      const result = await patients.updateOne({ _id: id }, { $set: { fullName: name, email: email || null, emailNormalized: email || null, phone: clean(body.phone, 30) || null, ageYears: body.ageYears === '' ? null : Math.max(0, Math.min(120, Number(body.ageYears))), gender: clean(body.gender, 30) || null, address: clean(body.address, 500) || null, updatedAt: new Date() } });
      if (!result.matchedCount) return send(res, 404, { error: 'Patient not found.' });
      await audit(db, who, 'patient.updated', { patientId: String(id) });
      return send(res, 200, { ok: true });
    }
    if (action === 'updateTest' && req.method === 'POST') {
      requireAdmin(who);
      const id=oid(body.testId), name=clean(body.name,160), price=Number(body.price);
      if(!id||!name||!Number.isFinite(price)||price<0)return send(res,400,{error:'Test name and valid rate are required.'});
      const code=clean(body.code,40).toUpperCase();
      const fields={name,category:clean(body.category,100)||null,price,updatedAt:new Date()};
      if(code)fields.code=code;
      const updateDoc={$set:fields};if(!code)updateDoc.$unset={code:''};
      const result=await tests.updateOne({_id:id},updateDoc);
      if(!result.matchedCount)return send(res,404,{error:'Test not found.'});
      await audit(db,who,'test.updated',{testId:String(id)});
      return send(res,200,{ok:true});
    }
    if (action === 'createOrder' && req.method === 'POST') {
      requireAdmin(who);
      const patientId = oid(body.patientId), testId = oid(body.testId);
      if (!patientId || !testId) return send(res, 400, { error: 'Choose a valid patient and test.' });
      const [patient, test] = await Promise.all([patients.findOne({ _id: patientId }), tests.findOne({ _id: testId, isActive: true })]);
      if (!patient || !test) return send(res, 404, { error: 'Patient or active test was not found.' });
      const discount = Math.max(0, Number(body.discount) || 0), paid = Math.max(0, Number(body.paid) || 0);
      const total = Math.max(0, Number(test.price) - discount);
      if (discount > Number(test.price) || paid > total) return send(res, 400, { error: 'Discount or payment exceeds the order total.' });
      const orderNumber = 'TL-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + Math.floor(1000 + Math.random() * 9000);
      const order = {
        orderNumber, patientId: patient._id, patientName: patient.fullName, patientCode: patient.patientCode,
        testId: test._id, testName: test.name, priceAtOrder: Number(test.price),
        subtotal: Number(test.price), discount, total, paidAmount: paid,
        paymentStatus: paid >= total ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
        status: 'registered', notes: clean(body.notes, 500) || null,
        createdBy: who.user.id, createdAt: new Date(), updatedAt: new Date()
      };
      await orders.insertOne(order);
      await audit(db, who, 'order.created', { orderNumber });
      return send(res, 201, { order });
    }
    if (action === 'enterResult' && req.method === 'POST') {
      requireAdmin(who);
      const orderId = oid(body.orderId);
      if (!orderId) return send(res, 400, { error: 'Select a valid order.' });
      const order = await orders.findOne({ _id: orderId });
      if (!order) return send(res, 404, { error: 'Order not found.' });
      const value = clean(body.value, 1000);
      if (!value) return send(res, 400, { error: 'Result value is required.' });
      const doc = {
        orderId: order._id, patientId: order.patientId, testId: order.testId, orderNumber: order.orderNumber,
        patientName: order.patientName, patientCode: order.patientCode, testName: order.testName,
        value, remarks: clean(body.remarks, 1000) || null, isVerified: false,
        enteredBy: who.user.id, createdAt: new Date(), verifiedBy: null, verifiedAt: null
      };
      await results.updateOne({ orderId: order._id, testId: order.testId }, { $set: doc }, { upsert: true });
      await audit(db, who, 'result.entered', { orderNumber: order.orderNumber });
      return send(res, 200, { result: doc, status: 'unverified' });
    }
    if (action === 'verifyResult' && req.method === 'POST') {
      requireAdmin(who);
      const resultId = oid(body.resultId);
      if (!resultId) return send(res, 400, { error: 'Choose a valid result.' });
      const result = await results.findOne({ _id: resultId, isVerified: false });
      if (!result) return send(res, 404, { error: 'Pending result not found; refresh the list.' });
      await results.updateOne({ _id: resultId, isVerified: false }, { $set: {
        isVerified: true, verifiedBy: who.user.id, verifiedAt: new Date(),
        reviewerNote: clean(body.note, 300) || null
      } });
      await audit(db, who, 'result.verified', { orderNumber: result.orderNumber });
      return send(res, 200, { ok: true });
    }
    if (action === 'adminRecords' && req.method === 'GET') {
      requireAdmin(who);
      const [orderRows, resultRows] = await Promise.all([
        orders.find({}, { projection: { orderNumber:1, patientName:1, patientCode:1, subtotal:1, discount:1, total:1, paidAmount:1, paymentStatus:1, notes:1, status:1, createdAt:1 } }).sort({createdAt:-1}).limit(300).toArray(),
        results.find({}, { projection: { orderNumber:1, patientName:1, patientCode:1, testName:1, value:1, remarks:1, isVerified:1, createdAt:1 } }).sort({createdAt:-1}).limit(300).toArray()
      ]);
      return send(res, 200, { orders: orderRows, results: resultRows });
    }
    if (action === 'updateOrderDetails' && req.method === 'POST') {
      requireAdmin(who);
      const id=oid(body.orderId), discount=Number(body.discount), paid=Number(body.paid);
      if(!id||!Number.isFinite(discount)||!Number.isFinite(paid)||discount<0||paid<0)return send(res,400,{error:'Enter valid discount and payment amounts.'});
      const order=await orders.findOne({_id:id});
      if(!order)return send(res,404,{error:'Order not found.'});
      const subtotal=Number(order.subtotal??order.priceAtOrder??order.total??0), total=Math.max(0,subtotal-discount);
      if(discount>subtotal||paid>total)return send(res,400,{error:'Discount or payment cannot exceed the order amount.'});
      const paymentStatus=paid>=total?'paid':paid>0?'partial':'unpaid';
      await orders.updateOne({_id:id},{$set:{discount,total,paidAmount:paid,paymentStatus,notes:clean(body.notes,500)||null,updatedAt:new Date(),updatedBy:who.user.id}});
      await audit(db,who,'order.details_updated',{orderNumber:order.orderNumber});
      return send(res,200,{ok:true});
    }
    if (action === 'updateResultDraft' && req.method === 'POST') {
      requireAdmin(who);
      const id=oid(body.resultId), value=clean(body.value,1000);
      if(!id||!value)return send(res,400,{error:'A valid result ID and result value are required.'});
      const existing=await results.findOne({_id:id,isVerified:false});
      if(!existing)return send(res,409,{error:'Only unverified results can be edited. Verified reports must not be altered here.'});
      await results.updateOne({_id:id,isVerified:false},{$set:{value,remarks:clean(body.remarks,1000)||null,updatedAt:new Date(),updatedBy:who.user.id}});
      await audit(db,who,'result.draft_updated',{orderNumber:existing.orderNumber});
      return send(res,200,{ok:true});
    }
    if (action === 'updateOrder' && req.method === 'POST') {
      requireAdmin(who);
      const orderId = oid(body.orderId), status = clean(body.status, 30);
      const allowed = ['registered', 'collected', 'processing', 'ready', 'delivered', 'cancelled'];
      if (!orderId || !allowed.includes(status)) return send(res, 400, { error: 'Invalid order or status.' });
      const update = await orders.updateOne({ _id: orderId }, { $set: { status, updatedAt: new Date(), updatedBy: who.user.id } });
      if (!update.matchedCount) return send(res, 404, { error: 'Order not found.' });
      await audit(db, who, 'order.status_changed', { status });
      return send(res, 200, { ok: true });
    }
    if (action === 'setPatientEmail' && req.method === 'POST') {
      requireAdmin(who);
      const patientId = oid(body.patientId), email = clean(body.email, 254).toLowerCase();
      if (!patientId || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return send(res, 400, { error: 'Enter a valid patient email.' });
      const update = await patients.updateOne({ _id: patientId }, { $set: { email: email || null, emailNormalized: email || null, linkedUserId: null, updatedAt: new Date() } });
      if (!update.matchedCount) return send(res, 404, { error: 'Patient record not found.' });
      return send(res, 200, { ok: true, message: 'Patient email saved. The verified matching account will link at sign-in.' });
    }
    if (action === 'patientPortal' && req.method === 'GET') {
      if (!who.user.email_confirmed_at && !who.user.confirmed_at) return send(res, 403, { error: 'Verify your account email before viewing patient records.' });
      const patient = await syncSignedInPatient();
      const [patientOrders, patientReports] = await Promise.all([
        orders.find({ patientId: patient._id }, { projection: { orderNumber: 1, status: 1, total: 1, paymentStatus: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(30).toArray(),
        results.find({ patientId: patient._id, isVerified: true }, { projection: { testName: 1, value: 1, verifiedAt: 1, orderNumber: 1, createdAt: 1 } }).sort({ verifiedAt: -1 }).limit(50).toArray()
      ]);
      return send(res, 200, { patient: { patientCode: patient.patientCode, fullName: patient.fullName }, orders: patientOrders, reports: patientReports });
    }
    return send(res, 404, { error: 'Unknown portal action.' });
  } catch (error) {
    console.error('Portal API error:', error.message);
    return send(res, error.status || 500, { error: error.status ? error.message : 'The portal request failed. Please retry or contact the administrator.' });
  }
}
module.exports = handler;
