(function(){'use strict';
const URL='https://krexofxtprmcqkdwlqxq.supabase.co',KEY='sb_publishable_zAkPfUsGfUQUK_1VmpW-FA_AJ4gmSpQ',auth=window.supabase.createClient(URL,KEY),admin=document.body.dataset.portal==='admin',$=id=>document.getElementById(id);
let session, pendingVerification=[];
/* Sign-out is wired before any auth/profile/API request so a failed dashboard load
   cannot leave the user trapped in the portal. */
function wireSignOut(){
 const button=$('signout');if(!button||button.dataset.signoutWired==='1')return;
 button.dataset.signoutWired='1';
 button.addEventListener('click',async function(event){
  event.preventDefault();
  if(button.dataset.signingOut==='1')return;
  button.dataset.signingOut='1';button.disabled=true;button.textContent='Signing out…';
  try{await Promise.race([auth.auth.signOut({scope:'local'}),new Promise(resolve=>setTimeout(resolve,1800))]);}
  catch(error){console.warn('Local sign-out cleanup:',error?.message||error);}
  finally{
   try{for(const storage of [localStorage,sessionStorage]){for(let i=storage.length-1;i>=0;i--){const key=storage.key(i);if(key&&/^sb-.+-auth-token$/.test(key))storage.removeItem(key);}}}catch(_){}
   session=null;location.href='/login.html?logged_out=1';
  }
 });
}
wireSignOut();
function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function date(v){return v?new Date(v).toLocaleDateString():'—';}
function table(rows,cols){if(!rows?.length)return '<div class="empty">No records found yet.</div>';return '<div class="table-wrap"><table><thead><tr>'+cols.map(c=>'<th>'+c[0]+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+cols.map(c=>'<td>'+esc(c[1](r))+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';}
function msg(id,text,err=false){const el=$(id);if(!el)return;el.hidden=false;el.textContent=text;el.classList.toggle('error',err);}
function opt(el,rows,label,value='_id'){el.innerHTML='<option value="">Choose…</option>'+rows.map(r=>'<option value="'+esc(r[value])+'">'+esc(label(r))+'</option>').join('');}
async function api(action,method='GET',data={}){const token=session?.access_token;if(!token)throw new Error('Session expired. Please sign in again.');const url='/api/portal?action='+encodeURIComponent(action);const response=await fetch(url,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify(data)}:{})});let result={};try{result=await response.json();}catch{}if(!response.ok)throw new Error(result.error||'Request failed ('+response.status+').');return result;}
async function init(){const {data,error}=await auth.auth.getSession();session=data?.session;if(error||!session){location.replace('/login.html');return;}const {data:profile,error:pe}=await auth.from('profiles').select('role,full_name,email').eq('user_id',session.user.id).maybeSingle();if(pe||!profile){$('notice').textContent='Profile lookup failed: '+(pe?.message||'profile missing');$('notice').classList.add('error');return;}if(admin&&(profile.role!=='admin'||session.user.email?.toLowerCase()!=='candles2101@gmail.com')){location.replace('/patient/');return;}if(!admin&&profile.role==='admin'){location.replace('/admin/');return;}$('person').textContent=profile.full_name||session.user.email;$('email').textContent=session.user.email;$('notice').textContent=admin?'Administrator access confirmed. Data is served through the secure MongoDB API.':'Signed in securely. Your records are restricted to your verified account.';if(admin)await adminInit();else await patientInit();}
function renderVerificationReports(){
 const patientSelect=$('verify-patient'),reportSelect=$('verify-result'),preview=$('verify-preview');if(!patientSelect||!reportSelect||!preview)return;
 const patientId=patientSelect.value;
 const reports=pendingVerification.filter(r=>String(r.patientId)===String(patientId));
 reportSelect.disabled=!reports.length;
 reportSelect.innerHTML=reports.length?'<option value="">Choose pending report…</option>'+reports.map(r=>'<option value="'+esc(r._id)+'">'+esc(r.orderNumber||'Order')+' · '+esc(r.testName||'Test')+'</option>').join(''):'<option value="">'+(patientId?'No pending report for this patient':'Select a patient first')+'</option>';
 preview.innerHTML='<div class="empty">'+(patientId?(reports.length?'Select a pending test to preview its report.':'This patient has no unverified reports waiting for review.'):'Choose a patient to view their pending report.')+'</div>';
}
function showVerificationPreview(){
 const id=$('verify-result')?.value,preview=$('verify-preview');if(!id||!preview)return;
 const r=pendingVerification.find(x=>String(x._id)===String(id));if(!r){preview.innerHTML='<div class="empty">Report preview is unavailable. Refresh the pending list.</div>';return;}
 const field=(label,value)=>'<div class="preview-field"><small>'+label+'</small><strong>'+esc(value||'—')+'</strong></div>';
 preview.innerHTML='<div class="preview-head"><div class="preview-brand">TALHA LABS · REPORT REVIEW</div><span class="preview-status">UNVERIFIED · DRAFT</span></div><div class="preview-grid">'+field('Patient name',r.patientName)+field('Patient reference',r.patientCode)+field('Order / invoice',r.orderNumber)+field('Investigation',r.testName)+field('Entered on',r.createdAt?new Date(r.createdAt).toLocaleString():'—')+field('Entered by',r.enteredByName||'Laboratory entry')+'</div><div class="preview-result"><small>Recorded result · Not yet released</small><strong>'+esc(r.value)+'</strong></div>'+ (r.remarks?'<div class="preview-field" style="margin-top:10px"><small>Remarks</small><strong>'+esc(r.remarks)+'</strong></div>':'')+'<p class="muted" style="font-size:12px;margin:12px 0 0">This is the saved draft data. Confirm it against the original laboratory record before verifying.</p>';
}
async function adminInit(){
async function refresh(){const d=await api('adminSummary');$('stat-patients').textContent=d.counts.patients;$('stat-tests').textContent=d.counts.tests;$('stat-orders').textContent=d.counts.orders;$('stat-results').textContent=d.counts.results;$('orders').innerHTML=table(d.orders,[['Invoice',r=>r.orderNumber],['Patient',r=>r.patientName],['Status',r=>r.status],['Total PKR',r=>r.total],['Payment',r=>r.paymentStatus],['Date',r=>date(r.createdAt)]]);$('tests').innerHTML=table(d.tests,[['Test',r=>r.name],['Department',r=>r.category||'—'],['Rate PKR',r=>r.price],['Active',r=>r.isActive?'Yes':'No']]);}
async function loadSelects(){const d=await api('orderOptions');opt($('order-patient'),d.patients,r=>(r.patientCode||'No code')+' · '+r.fullName);opt($('order-test'),d.tests,r=>r.name+' — PKR '+r.price);opt($('result-item'),d.orders,r=>(r.orderNumber||'Order')+' · '+r.patientName+' · '+r.testName);pendingVerification=d.pending||[];opt($('verify-patient'),d.patients,r=>(r.patientCode||'Patient')+' · '+r.fullName);renderVerificationReports();opt($('status-order'),d.orders,r=>(r.orderNumber||'Order')+' · '+r.patientName+' · '+r.status);opt($('link-patient'),d.patients,r=>(r.patientCode||'Uncoded')+' · '+r.fullName);}
$('patient-form').onsubmit=async e=>{e.preventDefault();try{const d=await api('registerPatient','POST',{fullName:$('pt-name').value.trim(),email:$('pt-email')?.value.trim()||'',phone:$('pt-phone').value.trim(),ageYears:$('pt-age').value,gender:$('pt-gender').value,address:$('pt-address').value.trim()});msg('patient-msg','Patient saved to MongoDB. Reference: '+d.patient.patientCode);e.target.reset();await loadSelects();await refresh();}catch(x){msg('patient-msg',x.message,true);}};
$('test-form').onsubmit=async e=>{e.preventDefault();try{await api('addTest','POST',{name:$('test-name').value.trim(),code:$('test-code').value.trim(),category:$('test-category').value.trim(),price:Number($('test-price').value)});msg('test-msg','Test saved to MongoDB catalog.');e.target.reset();await loadSelects();await refresh();}catch(x){msg('test-msg',x.message,true);}};
$('order-form').onsubmit=async e=>{e.preventDefault();try{const d=await api('createOrder','POST',{patientId:$('order-patient').value,testId:$('order-test').value,discount:$('order-discount').value,paid:$('order-paid').value,notes:$('order-notes').value.trim()});msg('order-msg','Order saved: '+d.order.orderNumber+' · Total PKR '+d.order.total);e.target.reset();$('order-discount').value='0';$('order-paid').value='0';await loadSelects();await refresh();}catch(x){msg('order-msg',x.message,true);}};
$('result-form').onsubmit=async e=>{e.preventDefault();try{await api('enterResult','POST',{orderId:$('result-item').value,value:$('result-value').value.trim(),remarks:$('result-remarks').value.trim()});msg('result-msg','Result stored in MongoDB as unverified.');e.target.reset();await loadSelects();await refresh();}catch(x){msg('result-msg',x.message,true);}};
$('link-form').onsubmit=async e=>{e.preventDefault();try{const d=await api('setPatientEmail','POST',{patientId:$('link-patient').value,email:$('link-email').value.trim()});msg('link-msg',d.message);e.target.reset();await loadSelects();}catch(x){msg('link-msg',x.message,true);}};
$('status-form').onsubmit=async e=>{e.preventDefault();try{await api('updateOrder','POST',{orderId:$('status-order').value,status:$('status-value').value});msg('status-msg','Order status updated in MongoDB.');await refresh();await loadSelects();}catch(x){msg('status-msg',x.message,true);}};
$('verify-patient').addEventListener('change',()=>{renderVerificationReports();});$('verify-result').addEventListener('change',showVerificationPreview);
$('verify-form').onsubmit=async e=>{e.preventDefault();try{await api('verifyResult','POST',{resultId:$('verify-result').value,note:$('verify-notes').value.trim()});msg('verify-msg','Report verified and released to the patient portal.');e.target.reset();await loadSelects();await refresh();}catch(x){msg('verify-msg',x.message,true);}};
const tasks=await Promise.allSettled([refresh(),loadSelects()]);
if(tasks.some(x=>x.status==='rejected')){
 const errors=tasks.filter(x=>x.status==='rejected').map(x=>x.reason?.message||'Data request failed');
 $('notice').textContent='Admin access is valid, but some data failed to load: '+errors.join(' · ')+' Use Refresh or sign in again.';
 $('notice').classList.add('error');
 if(tasks[0].status==='rejected'){
  $('orders').innerHTML='<div class="notice error">Could not load dashboard data: '+esc(errors[0])+'</div>';
  $('tests').innerHTML='<div class="notice error">Could not load test catalog.</div>';
  ['stat-patients','stat-tests','stat-orders','stat-results'].forEach(id=>$(id).textContent='—');
 }
 if(tasks[1].status==='rejected'){
  ['order-patient','order-test','result-item','verify-patient','status-order','link-patient'].forEach(id=>{const el=$(id);if(el)el.innerHTML='<option value="">Load failed — refresh portal</option>';});
  $('verify-preview').innerHTML='<div class="notice error">Could not load patient/report options: '+esc(errors[tasks[0].status==='rejected'?1:0])+'</div>';
 }
}
}
function printReport(report,patient){
const w=window.open('','_blank');if(!w){alert('Allow pop-ups to print your report.');return;}
w.opener=null;const safe=v=>esc(v);const verified=date(report.verifiedAt);
w.document.open();w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Lab report '+safe(report.orderNumber)+'</title><style>body{font:14px Arial,sans-serif;color:#182338;margin:36px}header{border-bottom:3px solid #0e7490;padding-bottom:16px;margin-bottom:24px}h1{margin:0;color:#164e63;font-size:25px}small{color:#64748b}.meta{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:22px 0}.meta div{padding:12px;background:#f1f5f9;border-radius:6px}table{width:100%;border-collapse:collapse;margin-top:24px}th,td{text-align:left;border:1px solid #cbd5e1;padding:12px}th{background:#eaf3f6}.note{margin-top:26px;padding:12px;border:1px solid #cbd5e1;font-size:12px;color:#475569}.sign{margin-top:40px;font-size:12px;color:#475569}@media print{body{margin:15mm}.no-print{display:none}}</style></head><body><header><h1>TALHA LABS</h1><div>Clinical Laboratory · Verified Report</div></header><div class="meta"><div><small>Patient</small><br><strong>'+safe(patient.fullName)+'</strong></div><div><small>Patient reference</small><br><strong>'+safe(patient.patientCode)+'</strong></div><div><small>Order number</small><br><strong>'+safe(report.orderNumber)+'</strong></div><div><small>Verified on</small><br><strong>'+safe(verified)+'</strong></div></div><table><thead><tr><th>Investigation</th><th>Result</th><th>Status</th></tr></thead><tbody><tr><td>'+safe(report.testName)+'</td><td>'+safe(report.value)+'</td><td>Verified</td></tr></tbody></table><div class="note">This report contains the result released by the laboratory. Reference ranges and clinical interpretation should be supplied and reviewed by qualified laboratory personnel where applicable. Please consult your healthcare professional for interpretation.</div><div class="sign">Electronically released through the secure patient portal.<br>For questions, contact TALHA LABS.</div><button class="no-print" onclick="window.print()">Print / Save as PDF</button><script>window.onload=function(){setTimeout(function(){window.print()},300)}<\/script></body></html>');
w.document.close();
}
async function patientInit(){try{const d=await api('patientPortal');if(!d.patient){$('orders').innerHTML='<div class="empty">Your patient record is not linked yet. Ask reception to add the same verified email address to your patient record.</div>';$('reports').innerHTML='<div class="empty">Verified reports will appear here after your record is linked.</div>';return;}$('patient-code').textContent=d.patient.patientCode||'—';$('orders').innerHTML=table(d.orders,[['Invoice',r=>r.orderNumber],['Status',r=>r.status],['Total PKR',r=>r.total],['Payment',r=>r.paymentStatus],['Date',r=>date(r.createdAt)]]);$('reports').innerHTML=d.reports.length?'<div class="table-wrap"><table><thead><tr><th>Test</th><th>Result</th><th>Order</th><th>Verified</th><th>Report</th></tr></thead><tbody>'+d.reports.map((r,i)=>'<tr><td>'+esc(r.testName)+'</td><td>'+esc(r.value)+'</td><td>'+esc(r.orderNumber)+'</td><td>'+esc(date(r.verifiedAt))+'</td><td><button class="btn light report-print" type="button" data-report="'+i+'">Print / Save PDF</button></td></tr>').join('')+'</tbody></table></div>':'<div class="empty">No verified reports available yet.</div>';Array.from(document.querySelectorAll('.report-print')).forEach(b=>b.addEventListener('click',()=>printReport(d.reports[Number(b.dataset.report)],d.patient)));}catch(x){$('notice').textContent=x.message;$('notice').classList.add('error');}}
init().catch(e=>{const n=$('notice');if(n){n.textContent='Portal error: '+e.message;n.classList.add('error');}});
})();
