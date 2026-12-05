/* Patient portal UI helpers: presentation-only, no API/database access. */
(function(){
  'use strict';
  const $=id=>document.getElementById(id);
  function enhance(targetId,countId,toolSelector,label){
    const target=$(targetId),count=$(countId),tool=document.querySelector(toolSelector);
    if(!target||!count||!tool)return;
    const table=target.querySelector('table');
    if(!table){count.textContent='0';return;}
    const rows=Array.from(table.querySelectorAll('tbody tr'));
    count.textContent=String(rows.length);
    const status=tool.querySelector('.table-record-count');
    if(status)status.textContent=rows.length+' '+label+(rows.length===1?'':'s');
    const input=tool.querySelector('input[type="search"]');
    if(!input||input.dataset.ready==='true')return;
    input.dataset.ready='true';
    const empty=document.createElement('div');empty.className='patient-search-empty';empty.hidden=true;empty.textContent='No matching '+label+' found.';
    target.appendChild(empty);
    input.addEventListener('input',function(){
      const term=input.value.trim().toLocaleLowerCase();let shown=0;
      rows.forEach(row=>{const match=!term||row.textContent.toLocaleLowerCase().includes(term);row.hidden=!match;if(match)shown++;});
      empty.hidden=shown!==0;
      if(status)status.textContent=term?shown+' matching '+label+(shown===1?'':'s'):rows.length+' '+label+(rows.length===1?'':'s');
    });
  }
  function update(){
    enhance('orders','patient-order-count','[data-search-target="orders"]','order');
    enhance('reports','patient-report-count','[data-search-target="reports"]','report');
  }
  update();
  const observer=new MutationObserver(update);
  ['orders','reports'].forEach(id=>{const el=$(id);if(el)observer.observe(el,{childList:true,subtree:true});});
  document.querySelectorAll('.patient-shortcuts a').forEach(link=>{
    link.addEventListener('click',()=>{
      document.querySelectorAll('.patient-shortcuts a').forEach(item=>item.classList.remove('active'));
      link.classList.add('active');
    });
  });
})();
