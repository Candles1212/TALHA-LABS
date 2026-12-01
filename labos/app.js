import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm";

const $ = (selector, root = document) => root.querySelector(selector);
const root = $("#view-root");
const config = window.TALHA_LABOS_CONFIG || {};
let supabase = null;
let signedInUser = null;
let currentView = "dashboard";
let cachedPatients = [];
let cachedTests = [];
let cachedDepartments = [];

const viewTitles = {
  dashboard:"Dashboard", patients:"Patients", tests:"Test catalogue", profiles:"Test profiles",
  orders:"Orders & invoices", samples:"Samples & barcodes", results:"Results entry",
  reports:"Reports", inventory:"Stock & reagents", referrals:"Referrals",
  expenses:"Expenses & cashbook", home:"Home sampling", notifications:"Notifications",
  activity:"Activity log", settings:"Lab settings"
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[char]);
}
function money(value) {
  return new Intl.NumberFormat("en-PK", { style:"currency", currency:"PKR", maximumFractionDigits:2 }).format(Number(value || 0));
}
function dateLabel(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("en-PK", { dateStyle:"medium" });
}
function pill(value) {
  const v = String(value || "pending").toLowerCase();
  let cls = "pill";
  if (["paid","collected","received","released","active","completed"].includes(v)) cls += " green";
  else if (["partial","processing","pending_review","pending","registered","ready"].includes(v)) cls += " amber";
  else if (["rejected","cancelled","failed","inactive"].includes(v)) cls += " red";
  return '<span class="' + cls + '">' + escapeHtml(String(value || "Pending").replaceAll("_"," ")) + "</span>";
}
function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.add("show");
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => node.classList.remove("show"), 3000);
}
function errorText(error) {
  return error && error.message ? error.message : "Something went wrong. Please try again.";
}
function sectionHead(kicker, title, description, action) {
  return '<div class="page-head"><div><div class="page-kicker">' + escapeHtml(kicker) + '</div><h1>' + escapeHtml(title) + '</h1><p>' + escapeHtml(description) + '</p></div>' + (action || "") + "</div>";
}
function panel(title, body, tools = "") {
  return '<section class="panel"><div class="panel-head"><h2>' + escapeHtml(title) + '</h2>' + tools + '</div><div class="panel-body">' + body + "</div></section>";
}
function tablePanel(title, headers, rows, emptyMessage, tools = "") {
  const head = headers.map((h) => "<th>" + escapeHtml(h) + "</th>").join("");
  const body = rows.length ? rows.join("") : '<tr><td colspan="' + headers.length + '"><div class="empty-state">' + escapeHtml(emptyMessage) + "</div></td></tr>";
  return '<section class="panel"><div class="panel-head"><h2>' + escapeHtml(title) + '</h2>' + tools + '</div><div class="table-wrap"><table><thead><tr>' + head + '</tr></thead><tbody>' + body + "</tbody></table></div></section>";
}
function field(label, name, type = "text", required = false, placeholder = "", extra = "") {
  return '<div class="field"><label for="' + escapeHtml(name) + '">' + escapeHtml(label) + (required ? " *" : "") + '</label><input id="' + escapeHtml(name) + '" name="' + escapeHtml(name) + '" type="' + escapeHtml(type) + '"' + (required ? " required" : "") + (placeholder ? ' placeholder="' + escapeHtml(placeholder) + '"' : "") + " " + extra + "></div>";
}
function selectField(label, name, options, required = false) {
  const opts = '<option value="">Select ' + escapeHtml(label.toLowerCase()) + '</option>' + options.map((o) => '<option value="' + escapeHtml(o.value) + '">' + escapeHtml(o.label) + "</option>").join("");
  return '<div class="field"><label for="' + escapeHtml(name) + '">' + escapeHtml(label) + (required ? " *" : "") + '</label><select id="' + escapeHtml(name) + '" name="' + escapeHtml(name) + '"' + (required ? " required" : "") + ">" + opts + "</select></div>";
}
function setLoginMessage(message) {
  $("#login-error").textContent = message || "";
}
function setSetupMessage(message) {
  const node = $("#setup-warning");
  node.hidden = !message;
  node.textContent = message || "";
}
function showLogin(message = "") {
  $("#app-shell").hidden = true;
  $("#login-screen").hidden = false;
  setLoginMessage(message);
}
function showApp() {
  $("#login-screen").hidden = true;
  $("#app-shell").hidden = false;
  $("#admin-email").textContent = signedInUser?.email || "Administrator";
}
function isConfigured() {
  return Boolean(config.supabaseUrl && config.supabasePublishableKey);
}

async function initialise() {
  if (!isConfigured()) {
    setSetupMessage("Connection not configured yet. Add the Supabase project URL and publishable key to /labos/config.js after the laboratory database has been safely prepared. No demo records are loaded.");
    $("#login-form button[type=submit]").disabled = true;
    return;
  }
  supabase = createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: { autoRefreshToken:true, persistSession:true, detectSessionInUrl:true }
  });
  $("#login-form button[type=submit]").disabled = false;
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user) {
    showLogin();
    return;
  }
  const allowed = await verifyAdministrator(data.user);
  if (!allowed) {
    await supabase.auth.signOut();
    showLogin("This account is not enabled for TALHA LABS LabOS.");
    return;
  }
  signedInUser = data.user;
  showApp();
  await openView("dashboard");
}
async function verifyAdministrator(user) {
  const { data, error } = await supabase
    .from("labos_admins")
    .select("display_name,is_active")
    .eq("user_id", user.id)
    .eq("is_active", true)
    .maybeSingle();
  if (error) {
    console.error(error);
    setLoginMessage("Could not verify administrator access. Check the database migration and administrator setup.");
    return false;
  }
  return Boolean(data);
}

$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!supabase) return;
  const form = new FormData(event.currentTarget);
  const email = String(form.get("email") || "").trim();
  const password = String(form.get("password") || "");
  const button = $("#login-form button[type=submit]");
  button.disabled = true;
  button.textContent = "Signing in…";
  setLoginMessage("");
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  button.disabled = false;
  button.textContent = "Sign in securely";
  if (error) {
    setLoginMessage(error.message);
    return;
  }
  const allowed = await verifyAdministrator(data.user);
  if (!allowed) {
    await supabase.auth.signOut();
    setLoginMessage("This account is not enabled as the laboratory administrator.");
    return;
  }
  signedInUser = data.user;
  showApp();
  await openView("dashboard");
});

$("#signout-btn").addEventListener("click", async () => {
  if (supabase) await supabase.auth.signOut();
  signedInUser = null;
  showLogin();
});
$("#mobile-menu").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
$("#main-nav").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-view]");
  if (!button) return;
  $("#sidebar").classList.remove("open");
  await openView(button.dataset.view);
});

async function openView(name) {
  if (!supabase || !signedInUser) return showLogin("Please sign in first.");
  currentView = viewTitles[name] ? name : "dashboard";
  $("#top-title").textContent = viewTitles[currentView];
  document.querySelectorAll(".nav-item[data-view]").forEach((node) => node.classList.toggle("active", node.dataset.view === currentView));
  root.innerHTML = '<div class="loading-state">Loading ' + escapeHtml(viewTitles[currentView]) + "…</div>";
  root.focus({ preventScroll:true });
  try {
    const renderer = renderers[currentView];
    await renderer();
  } catch (error) {
    console.error(error);
    root.innerHTML = '<div class="notice danger-note">Could not load this section: ' + escapeHtml(errorText(error)) + "</div>";
  }
}

async function countRows(table, filters) {
  let request = supabase.from(table).select("*", { count:"exact", head:true });
  if (filters) request = filters(request);
  const { count, error } = await request;
  if (error) throw error;
  return count || 0;
}
async function renderDashboard() {
  const results = await Promise.all([
    countRows("patients"),
    countRows("orders"),
    countRows("samples", (q) => q.in("sample_status", ["registered","collected","received","processing"])),
    countRows("results", (q) => q.eq("review_status","pending_review"))
  ]);
  const cards = [
    ["Registered patients",results[0],"Patient registry"],
    ["Orders created",results[1],"All laboratory orders"],
    ["Samples in workflow",results[2],"Not yet closed"],
    ["Results for review",results[3],"Awaiting authorized review"]
  ];
  const stats = '<div class="stats-grid">' + cards.map((c) => '<div class="stat-card"><div class="label">' + c[0] + '</div><div class="stat-value">' + c[1] + '</div><div class="stat-note">' + c[2] + "</div></div>").join("") + "</div>";
  const { data: recent, error } = await supabase.from("orders")
    .select("id,order_number,order_status,created_at,patients(full_name,patient_number)")
    .order("created_at", { ascending:false }).limit(8);
  if (error) throw error;
  const rows = (recent || []).map((o) => "<tr><td class=\"cell-strong\">TL-" + String(o.order_number).padStart(6,"0") + "</td><td>" + escapeHtml(o.patients?.full_name || "Patient") + "</td><td>" + escapeHtml(o.patients?.patient_number || "—") + "</td><td>" + dateLabel(o.created_at) + "</td><td>" + pill(o.order_status) + "</td></tr>");
  root.innerHTML = sectionHead("LAB OVERVIEW","Dashboard","Live totals from the TALHA LABS database. Counts stay empty until genuine records are entered.",'<button class="btn" data-action="go-patient">＋ Register patient</button>') +
    stats +
    '<div class="content-grid">' +
    tablePanel("Recent orders",["Order","Patient","MR number","Date","Status"],rows,"No orders yet. Create the first order after registering a patient.") +
    panel("Quick actions",'<div class="quick-links"><button data-action="go-patient">＋ Register patient</button><button data-action="go-order">＋ New order</button><button data-action="go-test">＋ Add test</button><button data-action="go-sample">◉ Track samples</button><button data-action="go-result">⌁ Enter results</button><button data-action="go-inventory">▥ Manage stock</button></div><p class="muted" style="margin-top:14px;font-size:11px">This dashboard does not use sample counters or pre-filled patient data.</p>') +
    "</div>";
}

async function renderPatients(search = "") {
  const { data, error } = await supabase.from("patients")
    .select("id,patient_number,full_name,phone,sex,date_of_birth,created_at")
    .order("created_at", { ascending:false }).limit(250);
  if (error) throw error;
  cachedPatients = data || [];
  const filtered = cachedPatients.filter((p) => {
    const haystack = [p.full_name,p.phone,p.patient_number].join(" ").toLowerCase();
    return haystack.includes(search.toLowerCase());
  });
  const rows = filtered.map((p) => "<tr><td class=\"cell-strong\">TL-P-" + String(p.patient_number).padStart(6,"0") + "</td><td>" + escapeHtml(p.full_name) + "</td><td>" + escapeHtml(p.phone || "—") + "</td><td>" + escapeHtml(p.sex || "—") + "</td><td>" + dateLabel(p.date_of_birth) + "</td><td>" + dateLabel(p.created_at) + "</td></tr>");
  root.innerHTML = sectionHead("PATIENT REGISTRY","Patients","Register and find real patient records stored in the private laboratory database.",'<button class="btn" data-action="toggle-patient-form">＋ New patient</button>') +
    '<div id="patient-form-wrap" hidden>' + panel("Register patient",'<form id="patient-form" class="form-grid">' +
      field("Full name","full_name","text",true) + field("Phone","phone","tel",false,"03XXXXXXXXX") +
      selectField("Sex","sex",[{value:"female",label:"Female"},{value:"male",label:"Male"},{value:"other",label:"Other / not specified"}]) +
      field("Date of birth","date_of_birth","date") +
      '<div class="field span-2"><label for="address">Address</label><textarea name="address" id="address" rows="2"></textarea></div>' +
      '<div class="field span-2"><label for="patient-notes">Administrative notes (no diagnosis)</label><textarea name="notes" id="patient-notes" rows="2"></textarea></div>' +
      '<div class="form-actions span-2"><button class="btn secondary" type="button" data-action="cancel-patient">Cancel</button><button class="btn primary" type="submit">Save patient</button></div></form>') + '</div>' +
    '<div class="toolbar" style="margin-bottom:14px"><input class="search-input" id="patient-search" type="search" placeholder="Search name, phone or MR number" value="' + escapeHtml(search) + '"><span class="muted">' + filtered.length + " records in current list</span></div>" +
    tablePanel("Patient records",["MR number","Patient name","Phone","Sex","Date of birth","Registered"],rows,"No patient records found. Register a real patient to begin.");
}
async function loadDepartments() {
  const { data, error } = await supabase.from("departments").select("id,name,code").eq("is_active",true).order("name");
  if (error) throw error;
  cachedDepartments = data || [];
  return cachedDepartments;
}
async function renderTests() {
  const [departments, result] = await Promise.all([
    loadDepartments(),
    supabase.from("tests").select("id,test_code,test_name,specimen_type,unit_text,fee,turnaround_minutes,is_active,departments(name)").order("test_name").limit(500)
  ]);
  if (result.error) throw result.error;
  cachedTests = result.data || [];
  const rows = cachedTests.map((t) => "<tr><td class=\"cell-strong\">" + escapeHtml(t.test_code) + "</td><td>" + escapeHtml(t.test_name) + "</td><td>" + escapeHtml(t.departments?.name || "—") + "</td><td>" + escapeHtml(t.specimen_type || "—") + "</td><td>" + escapeHtml(t.unit_text || "—") + "</td><td>" + money(t.fee) + "</td><td>" + pill(t.is_active ? "Active" : "Inactive") + '</td><td><button class="btn small secondary" data-action="toggle-test" data-id="' + escapeHtml(t.id) + '" data-active="' + String(t.is_active) + '">' + (t.is_active ? "Disable" : "Enable") + "</button></td></tr>");
  const deptOptions = departments.map((d) => ({ value:d.id, label:d.name }));
  root.innerHTML = sectionHead("TEST CONFIGURATION","Test catalogue","Maintain your laboratory's actual test names, departments, specimen requirements and approved rates.",'<button class="btn" data-action="toggle-test-form">＋ Add test</button>') +
    '<div class="section-note">The catalogue starts blank. Add only tests Talha Labs actually performs. Enter prices, specimen details and reference information only after laboratory management validates them.</div>' +
    '<div id="test-form-wrap" hidden>' + panel("Add a laboratory test",'<form id="test-form" class="form-grid">' +
      field("Test code","test_code","text",true) + field("Test name","test_name","text",true) +
      selectField("Department","department_id",deptOptions,true) + field("Specimen type","specimen_type","text",true,"e.g. Serum, EDTA blood") +
      field("Container / tube","container_type","text") + field("Result unit","unit_text","text") +
      field("Rate (PKR)","fee","number",true,"0",'min="0" step="0.01"') + field("Turnaround (minutes)","turnaround_minutes","number",false,"",'min="0" step="1"') +
      '<div class="field span-2"><label for="reference_text">Reference notes (laboratory-approved only)</label><textarea id="reference_text" name="reference_text" rows="2"></textarea></div>' +
      '<div class="form-actions span-2"><button class="btn secondary" type="button" data-action="cancel-test">Cancel</button><button class="btn" type="submit">Save test</button></div></form>') + '</div>' +
    tablePanel("Laboratory tests",["Code","Test","Department","Specimen","Unit","Rate","Status","Action"],rows,"No test catalogue entries yet.");
}
async function renderProfiles() {
  const { data, error } = await supabase.from("test_profiles").select("id,profile_code,profile_name,fee,is_active,created_at").order("profile_name");
  if (error) throw error;
  const rows = (data || []).map((p) => "<tr><td class=\"cell-strong\">" + escapeHtml(p.profile_code) + "</td><td>" + escapeHtml(p.profile_name) + "</td><td>" + money(p.fee) + "</td><td>" + pill(p.is_active ? "Active" : "Inactive") + "</td><td>" + dateLabel(p.created_at) + "</td></tr>");
  root.innerHTML = sectionHead("TEST GROUPS","Test profiles","Create selectable panels from the individual tests in your validated catalogue.",'<button class="btn" data-action="toggle-profile-form">＋ Add profile</button>') +
    '<div class="section-note">Profile contents must match the laboratory's approved test configuration. No example panels or test prices are preloaded.</div>' +
    '<div id="profile-form-wrap" hidden>' + panel("New profile",'<form id="profile-form" class="form-grid">' + field("Profile code","profile_code","text",true) + field("Profile name","profile_name","text",true) + field("Panel rate (PKR)","fee","number",true,"0",'min="0" step="0.01"') + '<div class="form-actions span-2"><button class="btn secondary" type="button" data-action="cancel-profile">Cancel</button><button class="btn" type="submit">Save profile</button></div></form>') + '</div>' +
    tablePanel("Configured profiles",["Code","Profile","Rate","Status","Created"],rows,"No test profiles have been configured.");
}
async function renderOrders() {
  const [patientResult,testResult,orderResult,doctorsResult] = await Promise.all([
    supabase.from("patients").select("id,patient_number,full_name").order("full_name").limit(500),
    supabase.from("tests").select("id,test_code,test_name,fee").eq("is_active",true).order("test_name").limit(500),
    supabase.from("orders").select("id,order_number,order_status,created_at,patients(full_name,patient_number),invoices(invoice_number,total_amount,paid_amount,payment_status)").order("created_at",{ascending:false}).limit(200),
    supabase.from("referring_doctors").select("id,doctor_name").eq("is_active",true).order("doctor_name")
  ]);
  for (const r of [patientResult,testResult,orderResult,doctorsResult]) if (r.error) throw r.error;
  cachedPatients = patientResult.data || [];
  cachedTests = testResult.data || [];
  const rows = (orderResult.data || []).map((o) => {
    const invoice = Array.isArray(o.invoices) ? o.invoices[0] : o.invoices;
    return "<tr><td class=\"cell-strong\">TL-" + String(o.order_number).padStart(6,"0") + "</td><td>" + escapeHtml(o.patients?.full_name || "—") + "</td><td>" + escapeHtml(o.patients?.patient_number || "—") + "</td><td>" + dateLabel(o.created_at) + "</td><td>" + pill(o.order_status) + "</td><td>" + (invoice ? money(invoice.total_amount) : "—") + "</td><td>" + (invoice ? pill(invoice.payment_status) : "—") + "</td></tr>";
  });
  const patientOptions = cachedPatients.map((p) => ({value:p.id,label:p.full_name + " · TL-P-" + String(p.patient_number).padStart(6,"0")}));
  const doctorOptions = [{value:"",label:"No referring doctor"},...(doctorsResult.data || []).map((d) => ({value:d.id,label:d.doctor_name}))];
  const checks = cachedTests.map((t) => '<label class="select-row"><input type="checkbox" name="test_ids" value="' + escapeHtml(t.id) + '"><span>' + escapeHtml(t.test_name) + " · " + money(t.fee) + "</span></label>").join("");
  root.innerHTML = sectionHead("PATIENT WORKFLOW","Orders & invoices","Create a test order from the live patient and test catalogues. Each order creates its own invoice and sample records.",'<button class="btn" data-action="toggle-order-form">＋ New order</button>') +
    '<div id="order-form-wrap" hidden>' + panel("Create laboratory order",'<form id="order-form" class="form-grid">' +
      selectField("Patient","patient_id",patientOptions,true) + selectField("Referring doctor","referring_doctor_id",doctorOptions) +
      '<div class="field span-2"><label>Requested tests *</label><div class="select-list">' + (checks || '<div class="empty-state">Add tests to the catalogue first.</div>') + "</div></div>" +
      field("Discount (PKR)","discount_amount","number",false,"0",'min="0" step="0.01"') +
      '<div class="field"><label>Order note (administrative)</label><input name="order_note" type="text" maxlength="240"></div>' +
      '<div class="form-actions span-2"><button class="btn secondary" type="button" data-action="cancel-order">Cancel</button><button class="btn" type="submit"' + (cachedPatients.length && cachedTests.length ? "" : " disabled") + ">Create order & invoice</button></div></form>') + '</div>' +
    tablePanel("Recent orders",["Order number","Patient","MR number","Date","Order status","Invoice total","Payment"],rows,"No orders have been created yet.");
}
async function renderSamples() {
  const { data, error } = await supabase.from("samples").select("id,sample_code,specimen_type,sample_status,collected_at,received_at,rejected_reason,order_items(test_name_snapshot,orders(order_number,patients(full_name)))").order("created_at",{ascending:false}).limit(250);
  if (error) throw error;
  const rows = (data || []).map((s) => "<tr><td class=\"cell-strong\">" + escapeHtml(s.sample_code) + "</td><td>" + escapeHtml(s.order_items?.orders?.patients?.full_name || "—") + "</td><td>" + escapeHtml(s.order_items?.test_name_snapshot || "—") + "</td><td>" + escapeHtml(s.specimen_type || "—") + "</td><td>" + pill(s.sample_status) + '</td><td><select aria-label="Update sample status" data-action="sample-status" data-id="' + escapeHtml(s.id) + '"><option value="">Update…</option><option value="collected">Collected</option><option value="received">Received</option><option value="processing">Processing</option><option value="rejected">Rejected</option></select></td></tr>');
  root.innerHTML = sectionHead("SPECIMEN CONTROL","Samples & barcodes","Each newly created order item receives a unique sample code for tracking and label printing.") +
    '<div class="section-note">Sample codes identify specimens without putting patient names or results inside the barcode. Use the browser print command for a simple label sheet after selecting a sample.</div>' +
    tablePanel("Sample register",["Sample code","Patient","Test","Specimen","Status","Change status"],rows,"No samples exist yet. Samples are created automatically with new orders.");
}
async function renderResults() {
  const { data, error } = await supabase.from("order_items")
    .select("id,test_name_snapshot,test_code_snapshot,unit_snapshot,orders(order_number,patients(full_name)),results(id,result_text,unit_text,reference_text,method_text,comments,review_status,entered_at)")
    .order("created_at",{ascending:false}).limit(250);
  if (error) throw error;
  const rows = (data || []).map((item) => {
    const r = Array.isArray(item.results) ? item.results[0] : item.results;
    return '<tr><td class="cell-strong">TL-' + String(item.orders?.order_number || "").padStart(6,"0") + "</td><td>" + escapeHtml(item.orders?.patients?.full_name || "—") + "</td><td>" + escapeHtml(item.test_name_snapshot) + "</td><td>" + (r ? escapeHtml(r.result_text) : "Not entered") + "</td><td>" + pill(r?.review_status || "not entered") + "</td><td><details><summary class=\"btn small secondary\">Enter / edit</summary><form class=\"result-form form-grid" + (r ? "" : "") + '" data-order-item="' + escapeHtml(item.id) + '">' +
      '<div class="field span-2"><label>Observed result value (as verified from the laboratory instrument/work sheet)</label><input name="result_text" required maxlength="500" value="' + escapeHtml(r?.result_text || "") + '"></div>' +
      '<div class="field"><label>Unit</label><input name="unit_text" value="' + escapeHtml(r?.unit_text || item.unit_snapshot || "") + '"></div>' +
      '<div class="field"><label>Reference text (approved by lab)</label><input name="reference_text" value="' + escapeHtml(r?.reference_text || "") + '"></div>' +
      '<div class="field"><label>Method</label><input name="method_text" value="' + escapeHtml(r?.method_text || "") + '"></div>' +
      '<div class="field"><label>Technical note</label><input name="comments" value="' + escapeHtml(r?.comments || "") + '"></div>' +
      '<div class="form-actions span-2"><button class="btn small" type="submit">Save for review</button></div></form></details></td></tr>';
  });
  root.innerHTML = sectionHead("RESULT CAPTURE","Results entry","Record source-verified laboratory observations and submit them for independent review.") +
    '<div class="section-note danger-note">This screen does not calculate, interpret or diagnose results, and it cannot approve or release a clinical report. A qualified laboratory professional must review results and the validated reference information before any report is issued.</div>' +
    tablePanel("Ordered tests",["Order","Patient","Test","Recorded value","Review stage","Action"],rows,"No ordered tests are waiting for result entry.");
}
async function renderReports() {
  const { data, error } = await supabase.from("reports").select("id,report_number,report_status,storage_path,created_at,released_at,orders(order_number,patients(full_name))").order("created_at",{ascending:false}).limit(200);
  if (error) throw error;
  const rows = (data || []).map((r) => "<tr><td class=\"cell-strong\">RPT-" + String(r.report_number).padStart(6,"0") + "</td><td>" + escapeHtml(r.orders?.patients?.full_name || "—") + "</td><td>TL-" + String(r.orders?.order_number || "").padStart(6,"0") + "</td><td>" + pill(r.report_status) + "</td><td>" + dateLabel(r.created_at) + "</td><td>" + (r.storage_path ? "Private file stored" : "No file attached") + "</td></tr>");
  root.innerHTML = sectionHead("REPORT CONTROL","Reports","View report records and their release status. No reports are fabricated or auto-approved.") +
    '<div class="section-note danger-note">PDF generation, e-signatures and patient delivery must be enabled only after the lab approves its report template, signatories, review rules and secure delivery process. This workspace does not release unverified results.</div>' +
    tablePanel("Report register",["Report number","Patient","Order","Status","Created","File"],rows,"No report records exist yet.");
}
async function renderInventory() {
  const [itemResult,batchResult] = await Promise.all([
    supabase.from("inventory_items").select("id,item_code,item_name,unit_text,reorder_level,is_active").order("item_name"),
    supabase.from("inventory_batches").select("item_id,qty_remaining,expiry_date").order("expiry_date")
  ]);
  if (itemResult.error) throw itemResult.error;
  if (batchResult.error) throw batchResult.error;
  const batchesByItem = {};
  (batchResult.data || []).forEach((b) => { batchesByItem[b.item_id] = (batchesByItem[b.item_id] || 0) + Number(b.qty_remaining || 0); });
  const rows = (itemResult.data || []).map((item) => {
    const balance = batchesByItem[item.id] || 0;
    return "<tr><td class=\"cell-strong\">" + escapeHtml(item.item_code || "—") + "</td><td>" + escapeHtml(item.item_name) + "</td><td>" + escapeHtml(item.unit_text) + "</td><td>" + balance.toFixed(2) + "</td><td>" + Number(item.reorder_level || 0).toFixed(2) + "</td><td>" + pill(balance <= Number(item.reorder_level || 0) ? "Low stock" : "In stock") + "</td></tr>";
  });
  root.innerHTML = sectionHead("STORE MANAGEMENT","Stock & reagents","Track consumables, supplier batches, expiry dates and stock levels.") +
    '<div class="section-note">Create catalogue items first, then record each received batch with its supplier lot, expiry and quantity. Automatic per-test reagent deduction can be switched on only after the lab validates each test's consumption recipe.</div>' +
    '<div class="content-grid"><div>' + tablePanel("Inventory items",["Code","Item","Unit","Balance","Reorder level","Status"],rows,"No stock items configured yet.") + '</div>' +
    '<div>' + panel("Add stock item",'<form id="stock-item-form" class="form-grid">' + field("Item code","item_code") + field("Item name","item_name","text",true) + field("Unit","unit_text","text",true) + field("Reorder level","reorder_level","number",false,"0",'min="0" step="0.01"') + '<div class="form-actions span-2"><button class="btn" type="submit">Save stock item</button></div></form>') +
    panel("Receive a batch",'<form id="stock-batch-form" class="form-grid">' + selectField("Stock item","item_id",(itemResult.data || []).map((i) => ({value:i.id,label:i.item_name})),true) + field("Supplier batch / lot","batch_number") + field("Expiry date","expiry_date","date") + field("Quantity received","qty_received","number",true,"",'min="0.001" step="0.001"') + field("Unit cost (PKR)","unit_cost","number",false,"0",'min="0" step="0.01"') + '<div class="form-actions span-2"><button class="btn" type="submit">Record received stock</button></div></form>') + '</div></div>';
}
async function renderReferrals() {
  const { data, error } = await supabase.from("referring_doctors").select("id,doctor_name,specialty,phone,commission_type,commission_value,is_active").order("doctor_name");
  if (error) throw error;
  const rows = (data || []).map((d) => "<tr><td class=\"cell-strong\">" + escapeHtml(d.doctor_name) + "</td><td>" + escapeHtml(d.specialty || "—") + "</td><td>" + escapeHtml(d.phone || "—") + "</td><td>" + escapeHtml(d.commission_type || "none") + "</td><td>" + Number(d.commission_value || 0) + "</td><td>" + pill(d.is_active ? "Active" : "Inactive") + "</td></tr>");
  root.innerHTML = sectionHead("REFERRAL NETWORK","Referring doctors","Maintain approved referral contacts and the rate/settlement terms agreed by the laboratory.") +
    '<div class="content-grid"><div>' + tablePanel("Doctor register",["Doctor","Specialty","Phone","Commission type","Value","Status"],rows,"No referring doctors have been added.") + '</div>' +
    '<div>' + panel("Add referring doctor",'<form id="doctor-form" class="form-grid">' + field("Doctor name","doctor_name","text",true) + field("Specialty","specialty") + field("Phone","phone","tel") + selectField("Commission type","commission_type",[{value:"none",label:"None"},{value:"fixed",label:"Fixed PKR"},{value:"percent",label:"Percentage"}]) + field("Commission value","commission_value","number",false,"0",'min="0" step="0.01"') + '<div class="form-actions span-2"><button class="btn" type="submit">Save doctor</button></div></form>') + '</div></div>';
}
async function renderExpenses() {
  const { data, error } = await supabase.from("expenses").select("id,expense_date,category,vendor,description,amount,payment_method").order("expense_date",{ascending:false}).limit(250);
  if (error) throw error;
  const total = (data || []).reduce((sum,e) => sum + Number(e.amount || 0),0);
  const rows = (data || []).map((e) => "<tr><td>" + dateLabel(e.expense_date) + "</td><td>" + escapeHtml(e.category) + "</td><td>" + escapeHtml(e.vendor || "—") + "</td><td>" + escapeHtml(e.description || "—") + "</td><td>" + money(e.amount) + "</td><td>" + escapeHtml(e.payment_method || "—") + "</td></tr>");
  root.innerHTML = sectionHead("FINANCE","Expenses & cashbook","Record actual laboratory operating expenses and maintain an auditable cash ledger.") +
    '<div class="stats-grid"><div class="stat-card"><div class="label">Recorded expenses</div><div class="stat-value">' + (data || []).length + '</div><div class="stat-note">Current list</div></div><div class="stat-card"><div class="label">Expense total</div><div class="stat-value" style="font-size:23px">' + money(total) + '</div><div class="stat-note">Current list only</div></div></div>' +
    '<div class="content-grid"><div>' + tablePanel("Expense register",["Date","Category","Vendor","Description","Amount","Method"],rows,"No expenses recorded.") + '</div>' +
    '<div>' + panel("Record expense",'<form id="expense-form" class="form-grid">' + field("Date","expense_date","date",true) + field("Category","category","text",true) + field("Vendor","vendor") + field("Amount (PKR)","amount","number",true,"",'min="0.01" step="0.01"') + selectField("Payment method","payment_method",[{value:"cash",label:"Cash"},{value:"bank",label:"Bank transfer"},{value:"card",label:"Card"},{value:"other",label:"Other"}]) + '<div class="field span-2"><label>Description</label><input name="description" maxlength="240"></div><div class="form-actions span-2"><button class="btn" type="submit">Save expense</button></div></form>') + '</div></div>';
}
async function renderHomeSampling() {
  const { data, error } = await supabase.from("home_sampling_requests").select("id,customer_name,phone,requested_address,requested_for,status,created_at").order("created_at",{ascending:false}).limit(250);
  if (error) throw error;
  const rows = (data || []).map((r) => "<tr><td>" + escapeHtml(r.customer_name) + "</td><td>" + escapeHtml(r.phone) + "</td><td>" + escapeHtml(r.requested_address) + "</td><td>" + dateLabel(r.requested_for) + "</td><td>" + pill(r.status) + '</td><td><select data-action="home-status" data-id="' + escapeHtml(r.id) + '"><option value="">Update…</option><option value="confirmed">Confirmed</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></td></tr>');
  root.innerHTML = sectionHead("COLLECTION SERVICE","Home sampling","Manage home collection requests received through the laboratory's approved booking channel.") +
    '<div class="section-note">This page stores requests entered by the lab team. It does not publish a public booking form or promise area coverage; confirm each address and appointment with the laboratory.</div>' +
    tablePanel("Home collection requests",["Name","Phone","Address","Requested date","Status","Update"],rows,"No home sampling requests recorded.");
}
async function renderNotifications() {
  const { data, error } = await supabase.from("notification_logs").select("id,channel,recipient,status,message_type,sent_at,error_text,created_at").order("created_at",{ascending:false}).limit(200);
  if (error) throw error;
  const rows = (data || []).map((n) => "<tr><td>" + escapeHtml(n.channel) + "</td><td>" + escapeHtml(n.recipient) + "</td><td>" + escapeHtml(n.message_type) + "</td><td>" + pill(n.status) + "</td><td>" + dateLabel(n.sent_at || n.created_at) + "</td><td>" + escapeHtml(n.error_text || "—") + "</td></tr>");
  root.innerHTML = sectionHead("MESSAGING","Notifications","Review delivery attempts for approved SMS, WhatsApp and email providers.") +
    '<div class="section-note">No messages are sent from this screen. Provider credentials, patient consent, message templates and delivery callbacks must be configured before any automated report or reminder delivery is enabled.</div>' +
    tablePanel("Notification history",["Channel","Recipient","Type","Status","Time","Provider response"],rows,"No notification attempts recorded.");
}
async function renderActivity() {
  const { data, error } = await supabase.from("audit_logs").select("id,actor_id,action,table_name,record_id,created_at").order("created_at",{ascending:false}).limit(300);
  if (error) throw error;
  const rows = (data || []).map((a) => "<tr><td>" + dateLabel(a.created_at) + "</td><td>" + escapeHtml(a.actor_id || "System") + "</td><td>" + pill(a.action) + "</td><td>" + escapeHtml(a.table_name) + "</td><td>" + escapeHtml(a.record_id || "—") + "</td></tr>");
  root.innerHTML = sectionHead("ACCOUNTABILITY","Activity log","Database-generated record of important changes made inside LabOS.") +
    tablePanel("Audit trail",["Time","Actor","Action","Area","Record ID"],rows,"No audit events have been recorded.");
}
async function renderSettings() {
  const { data, error } = await supabase.from("lab_settings").select("*").eq("singleton",true).maybeSingle();
  if (error) throw error;
  const settings = data || {};
  root.innerHTML = sectionHead("LAB CONFIGURATION","Lab settings","Configure the laboratory identity used on internal invoices and report templates.") +
    '<div class="section-note">Verify every field with the laboratory before using it on official invoices or patient reports. Changes save to the private database.</div>' +
    panel("Laboratory profile",'<form id="settings-form" class="form-grid">' +
      field("Laboratory name","lab_name","text",true,"TALHA LABS") + field("Phone","phone","tel") +
      field("Email","email","email") + field("Address line","address_line") +
      field("City","city") + field("Country","country") +
      '<div class="field span-2"><label for="report-footer">Report footer (administrative text only)</label><textarea name="report_footer" id="report-footer" rows="2"></textarea></div>' +
      '<div class="form-actions span-2"><button class="btn" type="submit">Save lab settings</button></div></form>');
  const form = $("#settings-form");
  ["lab_name","phone","email","address_line","city","country","report_footer"].forEach((key) => { if (form.elements[key]) form.elements[key].value = settings[key] || ""; });
}

const renderers = {
  dashboard:renderDashboard, patients:() => renderPatients(), tests:renderTests, profiles:renderProfiles,
  orders:renderOrders, samples:renderSamples, results:renderResults, reports:renderReports,
  inventory:renderInventory, referrals:renderReferrals, expenses:renderExpenses, home:renderHomeSampling,
  notifications:renderNotifications, activity:renderActivity, settings:renderSettings
};

root.addEventListener("click", async (event) => {
  const action = event.target.closest("[data-action]");
  if (!action) return;
  const name = action.dataset.action;
  try {
    if (name === "go-patient") return openView("patients");
    if (name === "go-order") return openView("orders");
    if (name === "go-test") return openView("tests");
    if (name === "go-sample") return openView("samples");
    if (name === "go-result") return openView("results");
    if (name === "go-inventory") return openView("inventory");
    const pairs = {
      "toggle-patient-form":"patient-form-wrap","toggle-test-form":"test-form-wrap",
      "toggle-profile-form":"profile-form-wrap","toggle-order-form":"order-form-wrap"
    };
    if (pairs[name]) { const node = $("#"+pairs[name]); node.hidden = !node.hidden; return; }
    if (["cancel-patient","cancel-test","cancel-profile","cancel-order"].includes(name)) {
      const node = action.closest(".panel")?.parentElement; if (node) node.hidden = true; return;
    }
    if (name === "toggle-test") {
      const next = action.dataset.active !== "true";
      const { error } = await supabase.from("tests").update({is_active:next}).eq("id",action.dataset.id);
      if (error) throw error;
      toast("Test status updated.");
      return renderTests();
    }
  } catch (error) { toast(errorText(error)); }
});
root.addEventListener("input", (event) => {
  if (event.target.id === "patient-search") {
    const cursor = event.target.selectionStart;
    renderPatients(event.target.value).then(() => {
      const input = $("#patient-search");
      input?.focus();
      input?.setSelectionRange(cursor,cursor);
    }).catch((error) => toast(errorText(error)));
  }
});
root.addEventListener("change", async (event) => {
  const el = event.target;
  try {
    if (el.dataset.action === "sample-status") {
      if (!el.value) return;
      const patch = {sample_status:el.value};
      if (el.value === "collected") patch.collected_at = new Date().toISOString();
      if (el.value === "received") patch.received_at = new Date().toISOString();
      if (el.value === "rejected") patch.rejected_reason = window.prompt("Enter the documented rejection reason:") || "Reason not entered";
      const { error } = await supabase.from("samples").update(patch).eq("id",el.dataset.id);
      if (error) throw error;
      toast("Sample status saved.");
      return renderSamples();
    }
    if (el.dataset.action === "home-status") {
      if (!el.value) return;
      const { error } = await supabase.from("home_sampling_requests").update({status:el.value}).eq("id",el.dataset.id);
      if (error) throw error;
      toast("Home sampling status saved.");
      return renderHomeSampling();
    }
  } catch (error) { toast(errorText(error)); }
});
root.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const values = new FormData(form);
  const val = (name) => String(values.get(name) || "").trim();
  const submit = form.querySelector('button[type="submit"]') || form.querySelector('button:not([type])');
  if (submit) { submit.disabled = true; submit.dataset.oldText = submit.textContent; submit.textContent = "Saving…"; }
  try {
    if (form.id === "patient-form") {
      const payload = {full_name:val("full_name"),phone:val("phone") || null,sex:val("sex") || null,date_of_birth:val("date_of_birth") || null,address:val("address") || null,administrative_notes:val("notes") || null};
      const { error } = await supabase.from("patients").insert(payload);
      if (error) throw error;
      toast("Patient record saved.");
      return await renderPatients();
    }
    if (form.id === "test-form") {
      const payload = {test_code:val("test_code"),test_name:val("test_name"),department_id:val("department_id"),specimen_type:val("specimen_type"),container_type:val("container_type") || null,unit_text:val("unit_text") || null,fee:Number(val("fee")),turnaround_minutes:val("turnaround_minutes") ? Number(val("turnaround_minutes")) : null,approved_reference_notes:val("reference_text") || null};
      const { error } = await supabase.from("tests").insert(payload);
      if (error) throw error;
      toast("Test added to the catalogue.");
      return await renderTests();
    }
    if (form.id === "profile-form") {
      const { error } = await supabase.from("test_profiles").insert({profile_code:val("profile_code"),profile_name:val("profile_name"),fee:Number(val("fee"))});
      if (error) throw error;
      toast("Test profile saved.");
      return await renderProfiles();
    }
    if (form.id === "order-form") {
      const ids = values.getAll("test_ids");
      if (!ids.length) throw new Error("Select at least one test.");
      const { data, error } = await supabase.rpc("create_lab_order", {
        p_patient_id:val("patient_id"),
        p_test_ids:ids,
        p_discount_amount:Number(val("discount_amount") || 0),
        p_referring_doctor_id:val("referring_doctor_id") || null,
        p_order_note:val("order_note") || null
      });
      if (error) throw error;
      toast("Order and invoice created. Reference: " + String(data).slice(0,8));
      return await renderOrders();
    }
    if (form.matches(".result-form")) {
      const payload = {order_item_id:form.dataset.orderItem,result_text:val("result_text"),unit_text:val("unit_text") || null,reference_text:val("reference_text") || null,method_text:val("method_text") || null,comments:val("comments") || null,review_status:"pending_review",entered_by:signedInUser.id};
      const { error } = await supabase.from("results").upsert(payload,{onConflict:"order_item_id"});
      if (error) throw error;
      toast("Result saved and marked pending review.");
      return await renderResults();
    }
    if (form.id === "stock-item-form") {
      const { error } = await supabase.from("inventory_items").insert({item_code:val("item_code") || null,item_name:val("item_name"),unit_text:val("unit_text"),reorder_level:Number(val("reorder_level") || 0)});
      if (error) throw error;
      toast("Stock item created.");
      return await renderInventory();
    }
    if (form.id === "stock-batch-form") {
      const { error } = await supabase.from("inventory_batches").insert({item_id:val("item_id"),batch_number:val("batch_number") || null,expiry_date:val("expiry_date") || null,qty_received:Number(val("qty_received")),qty_remaining:Number(val("qty_received")),unit_cost:Number(val("unit_cost") || 0)});
      if (error) throw error;
      toast("Stock batch recorded.");
      return await renderInventory();
    }
    if (form.id === "doctor-form") {
      const { error } = await supabase.from("referring_doctors").insert({doctor_name:val("doctor_name"),specialty:val("specialty") || null,phone:val("phone") || null,commission_type:val("commission_type") || "none",commission_value:Number(val("commission_value") || 0)});
      if (error) throw error;
      toast("Referring doctor saved.");
      return await renderReferrals();
    }
    if (form.id === "expense-form") {
      const payload = {expense_date:val("expense_date"),category:val("category"),vendor:val("vendor") || null,description:val("description") || null,amount:Number(val("amount")),payment_method:val("payment_method") || "cash",created_by:signedInUser.id};
      const { error } = await supabase.from("expenses").insert(payload);
      if (error) throw error;
      toast("Expense recorded.");
      return await renderExpenses();
    }
    if (form.id === "settings-form") {
      const payload = {singleton:true,lab_name:val("lab_name"),phone:val("phone") || null,email:val("email") || null,address_line:val("address_line") || null,city:val("city") || null,country:val("country") || null,report_footer:val("report_footer") || null,updated_at:new Date().toISOString(),updated_by:signedInUser.id};
      const { error } = await supabase.from("lab_settings").upsert(payload,{onConflict:"singleton"});
      if (error) throw error;
      toast("Laboratory settings saved.");
      return await renderSettings();
    }
  } catch (error) {
    console.error(error);
    toast(errorText(error));
  } finally {
    if (submit && submit.isConnected) { submit.disabled = false; submit.textContent = submit.dataset.oldText || "Save"; }
  }
});

initialise().catch((error) => {
  console.error(error);
  showLogin("LabOS could not start: " + errorText(error));
});