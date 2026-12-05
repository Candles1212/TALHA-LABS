(async function(){
'use strict';
if(document.body.dataset.portal!=='admin')return;
const supabase=window.supabase.createClient('https://krexofxtprmcqkdwlqxq.supabase.co','sb_publishable_zAkPfUsGfUQUK_1VmpW-FA_AJ4gmSpQ');
const session=(await supabase.auth.getSession()).data.session;
const token=session?.access_token;if(!token)return;
const msg=document.getElementById('reset-msg');
const select=document.getElementById('reset-patient-select');
const count=document.getElementById('reset-selected-count');
async function loadPatients(){
 if(!select)return;
 try{
  const response=await fetch('/api/portal?action=patients',{headers:{Authorization:'Bearer '+token}});
  const data=await response.json();if(!response.ok)throw new Error(data.error||'Could not load patients');
  select.replaceChildren();
  (data.patients||[]).forEach(patient=>{
   const option=document.createElement('option');option.value=patient._id;
   option.textContent=(patient.fullName||'Unnamed')+' · '+(patient.patientCode||'No code')+(patient.email?' · '+patient.email:'');
   select.appendChild(option);
  });
  updateCount();
 }catch(error){select.innerHTML='<option disabled>Unable to load patient list</option>';count.textContent=error.message;}
}
function updateCount(){const n=[...select.selectedOptions].length;count.textContent=n?n+' patient(s) selected.':'No patients selected.';}
select?.addEventListener('change',updateCount);
document.getElementById('reset-selected-patients')?.addEventListener('click',async()=>{
 const patientIds=[...select.selectedOptions].map(o=>o.value);
 if(!patientIds.length){alert('Please select at least one patient.');return;}
 await runReset({action:'resetSelectedPatients',label:'SELECTED PATIENTS',patientIds},document.getElementById('reset-selected-patients'));
});
async function runReset(config,button){
 const {action,label,patientIds}=config;
 const names=patientIds?.length?' '+patientIds.length+' selected patient(s), plus their linked orders and results':' '+label;
 if(!confirm('PERMANENT RESET\\n\\nThis will erase:'+names+'. This cannot be undone. Continue?'))return;
 const phrase='RESET '+label;
 const typed=prompt('To confirm, type exactly:\\n'+phrase);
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