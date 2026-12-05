(async function(){
'use strict';
if(document.body.dataset.portal!=='admin')return;
const supabase=window.supabase.createClient('https://krexofxtprmcqkdwlqxq.supabase.co','sb_publishable_zAkPfUsGfUQUK_1VmpW-FA_AJ4gmSpQ');
const session=(await supabase.auth.getSession()).data.session;
const token=session?.access_token;if(!token)return;
const msg=document.getElementById('reset-msg');
document.addEventListener('click',async event=>{
 const button=event.target.closest('.reset-action');if(!button)return;
 const action=button.dataset.action,label=button.dataset.label;
 if(!confirm('PERMANENT RESET\\n\\nThis will erase: '+label+'. This cannot be undone. Continue?'))return;
 const phrase='RESET '+label;
 const typed=prompt('To confirm, type exactly:\\n'+phrase);
 if(typed!==phrase){alert('Confirmation did not match. No data was erased.');return;}
 button.disabled=true;button.textContent='Resetting…';
 try{
  const response=await fetch('/api/portal?action='+encodeURIComponent(action),{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({confirmation:typed})});
  const data=await response.json();if(!response.ok)throw new Error(data.error||'Reset failed');
  msg.hidden=false;msg.className='notice';msg.textContent=data.message+' Category: '+data.category+'.';
  alert(data.message);
 }catch(error){alert(error.message);msg.hidden=false;msg.className='notice error';msg.textContent=error.message;}
 finally{button.disabled=false;button.textContent=button.dataset.original||'Reset';}
});
document.querySelectorAll('.reset-action').forEach(b=>b.dataset.original=b.textContent);
})();