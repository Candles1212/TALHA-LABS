(async function(){
'use strict';
if(document.body.dataset.portal!=='admin')return;
const supabase=window.supabase.createClient('https://krexofxtprmcqkdwlqxq.supabase.co','sb_publishable_zAkPfUsGfUQUK_1VmpW-FA_AJ4gmSpQ');
const session=(await supabase.auth.getSession()).data.session;
const token=session?.access_token;if(!token)return;
const msg=document.getElementById('reset-msg');
const list=document.getElementById('reset-patient-list');
const search=document.getElementById('reset-patient-search');
const selectAll=document.getElementById('reset-patient-select-all');
const count=document.getElementById('reset-selected-count');
let patients=[];
function selectedIds(){return [...list.querySelectorAll('input[data-patient-id]:checked')].map(x=>x.dataset.patientId);}
function updateCount(){
 const checked=selectedIds().length;
 count.textContent=checked+' of '+patients.length+' patient(s) selected.';
 selectAll.checked=patients.length>0&&checked===patients.length;
 selectAll.indeterminate=checked>0&&checked<patients.length;
}
function renderPatients(){
 const term=(search.value||'').trim().toLowerCase();list.replaceChildren();
 const visible=patients.filter(p=>[p.fullName,p.patientCode,p.email].some(v=>String(v||'').toLowerCase().includes(term)));
 if(!visible.length){const empty=document.createElement('p');empty.className='muted';empty.textContent=patients.length?'No matching patients.':'No patient records found.';list.appendChild(empty);updateCount();return;}
 visible.forEach(patient=>{
  const row=document.createElement('label');row.className='reset-patient-row';
  const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.dataset.patientId=patient._id;checkbox.checked=patient._selected===true;
  checkbox.addEventListener('change',()=>{patient._selected=checkbox.checked;updateCount();});
  const info=document.createElement('span');info.className='reset-patient-info';
  const name=document.createElement('strong');name.textContent=patient.fullName||'Unnamed patient';
  const details=document.createElement('small');details.textContent=(patient.patientCode||'No patient code')+(patient.email?' · '+patient.email:' · No email');
  info.append(name,details);row.append(checkbox,info);list.appendChild(row);
 });
 updateCount();
}
async function loadPatients(){
 try{
  const response=await fetch('/api/portal?action=patients',{headers:{Authorization:'Bearer '+token}});
  const data=await response.json();if(!response.ok)throw new Error(data.error||'Could not load patients');
  patients=(data.patients||[]).map(p=>({...p,_selected:false}));renderPatients();
 }catch(error){list.textContent=error.message;count.textContent='Patient list could not load.';}
}
search?.addEventListener('input',renderPatients);
selectAll?.addEventListener('change',()=>{patients.forEach(p=>p._selected=selectAll.checked);renderPatients();});
document.getElementById('reset-selected-patients')?.addEventListener('click',async()=>{
 const patientIds=selectedIds();
 if(!patientIds.length){alert('Tick at least one patient in the list first.');return;}
 await runReset({action:'resetSelectedPatients',label:'SELECTED PATIENTS',patientIds},document.getElementById('reset-selected-patients'));
});
async function runReset(config,button){
 const {action,label,patientIds}=config;
 const scope=patientIds?.length?patientIds.length+' selected patient(s) and their linked orders/results':label;
 if(!confirm('PERMANENT RESET\n\nThis will erase '+scope+'. This cannot be undone. Continue?'))return;
 const phrase='RESET '+label;
 const typed=prompt('To confirm, type exactly:\n'+phrase);
 if(typed!==phrase){alert('Confirmation did not match. No data was erased.');return;}
 button.disabled=true;const original=button.textContent;button.textContent='Resetting…';
 try{
  const response=await fetch('/api/portal?action='+encodeURIComponent(action),{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({confirmation:typed,patientIds})});
  const data=await response.json();if(!response.ok)throw new Error(data.error||'Reset failed');
  msg.hidden=false;msg.className='notice';msg.textContent=data.message+' Category: '+data.category+'.';
  alert(data.message);if(action==='resetSelectedPatients'||action==='resetAllPatientsData')await loadPatients();
 }catch(error){alert(error.message);msg.hidden=false;msg.className='notice error';msg.textContent=error.message;}
 finally{button.disabled=false;button.textContent=original;}
}
document.addEventListener('click',event=>{
 const button=event.target.closest('.reset-action');if(!button)return;
 runReset({action:button.dataset.action,label:button.dataset.label},button);
});
document.querySelectorAll('.reset-action').forEach(b=>b.dataset.original=b.textContent);
await loadPatients();
})();