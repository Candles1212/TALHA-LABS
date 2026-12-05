/* Lightweight motion and polish: visual only; no auth, API, or data changes. */
(()=>{const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const init=()=>{document.body.classList.add('tl-motion-ready');
const selectors=['main>section','main article','.card','.service-card','.feature-card','.team-card','.rate-card','.contact-card','.info-card','.test-card','.report-card','.order-card','.admin-card','.dashboard-card','.stat-card','.metric-card'];
const nodes=[...new Set(selectors.flatMap(s=>{try{return [...document.querySelectorAll(s)]}catch{return []}}))].filter(el=>!el.closest('[hidden]')&&!el.matches('[hidden]')&&el.offsetHeight>0);
nodes.forEach((el,i)=>{el.classList.add('tl-reveal');el.dataset.tlDelay=String(i%4)});
if(reduce||!('IntersectionObserver'in window)){nodes.forEach(el=>el.classList.add('tl-visible'));return}
const io=new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting){e.target.classList.add('tl-visible');io.unobserve(e.target)}}),{threshold:.08,rootMargin:'0px 0px -35px 0px'});
nodes.forEach(el=>io.observe(el));
};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();