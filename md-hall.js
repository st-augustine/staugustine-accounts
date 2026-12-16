// Read-only MD screen. Leave all other roles on the existing renderer.
(()=>{
 const original=renderExamHallPass;
 renderExamHallPass=function(...args){
  if(session.role!=='md')return original.apply(this,args);
  if(!hasPermission('examHallPass'))return unauthorized();
  const owner=session.authUserId;
  const host=document.querySelector('#content');
  host.innerHTML=`<section id="mdHall" class="section">
  <style>
  #mdHall{padding:clamp(10px,3vw,22px);color:#163150;min-width:0}
  #mdHall *{box-sizing:border-box}
  #mdHall h3{margin:0 0 5px;font-size:20px}
  #mdHall small{color:#526782;font-size:12px}
  #mdHall .mhgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:14px 0}
  #mdHall label{font-size:12px;font-weight:600;min-width:0;display:block}
  #mdHall :is(input,select,button){width:100%;min-width:0;border:1px solid #ccd9e5;border-radius:10px;padding:8px;min-height:44px;font-size:16px;background:white;color:#163150;margin:4px 0}
  #mdHall button{align-self:end;background:#12528c;color:white;cursor:pointer;font-weight:600}
  #mdHall button:disabled{opacity:.6}
  #mdHall .mhstats{display:flex;gap:5px;margin:8px 0}
  #mdHall .mhstats span{flex:1;text-align:center;font-size:12px;padding:10px 2px;background:#eef4fb;border-radius:9px}
  #mdHall .mhstats b{display:block;font-size:20px}
  #mdHall .mhlist{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,255px),1fr));gap:9px;margin-top:10px}
  #mdHall article{border:1px solid #dbe4ed;border-radius:12px;padding:13px;overflow-wrap:anywhere;background:white}
  #mdHall article div{display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;align-items:center;margin-top:12px;font-size:14px}
  #mdHall strong{display:block;margin-bottom:3px}
  #mdHall em{font:600 12px sans-serif;padding:6px 8px;border-radius:8px}
  #mdHall .yes{color:#066643!important;background:#dcf8ed!important}
  #mdHall .no{color:#9d3030!important;background:#fff0ec!important}
  @media print{#mdHall{display:none!important}}
  </style>
  <h3>Exam Hall Pass</h3><small>MD · Read only</small>
  <form class="mhgrid">
   <label>Academic Year<select required>${yearsOptions(getYear())}</select></label>
   <label>Class<select required>${classesOptions()}</select></label>
   <label>Cutoff Month<select>${NP_MONTHS.map((m,i)=>'<option value="'+(i+1)+'" '+(i===2?'selected':'')+'>'+esc(m)+'</option>').join('')}</select></label>
   <button>View Status</button>
  </form>
  <div role="status">Select a class and tap View Status.</div>
  <div hidden data-results>
   <div class="mhstats"></div>
   <label>Search<input type="search" placeholder="Name or registration no."></label>
   <label>Status<select><option>All</option><option>Eligible</option><option>Not Eligible</option></select></label>
   <small aria-live="polite"></small><div class="mhlist"></div>
  </div></section>`;
  const root=host.querySelector('#mdHall'), q=s=>root.querySelector(s);
  const [year,cls,month,filter]=root.querySelectorAll('select');
  const form=q('form'), button=q('button'), msg=q('[role=status]'), box=q('[data-results]'), search=q('input');
  let rows=[],seq=0;
  function clear(){
   seq++;rows=[];box.hidden=true;q('.mhlist').replaceChildren();search.value='';filter.selectedIndex=0;
   button.disabled=false;msg.textContent='Tap View Status to load this selection.';
  }
  function draw(){
   const term=search.value.trim().toLowerCase();
   const list=rows.filter(r=>(!filter.selectedIndex||filter.selectedIndex===(r.ok?1:2))&&
    (r.name+' '+r.reg).toLowerCase().includes(term));
   q('[aria-live]').textContent='Showing '+list.length+' of '+rows.length;
   q('.mhlist').innerHTML=list.map(r=>`<article><strong>${esc(r.name)}</strong><small>Reg. ${esc(r.reg)} · ${esc(cls.value)}</small>
    <div><b>${money(r.due)}</b><em class="${r.ok?'yes':'no'}">${r.ok?'Eligible':'Not Eligible'}</em></div></article>`).join('')||'No matches.';
  }
  form.onchange=clear;search.oninput=filter.onchange=draw;
  form.onsubmit=async e=>{
   e.preventDefault();clear();const n=seq;
   const current=()=>root.isConnected&&seq===n&&session?.authUserId===owner&&session.role==='md'&&hasPermission('examHallPass');
   if(!current())return;
   button.disabled=true;msg.textContent='Loading…';
   try{
    const {data,error}=await sb.rpc('sa_md_hall_v1',{p_year:year.value,p_class:cls.value,p_month:Number(month.value)});
    if(!current())return;
    if(error)throw error;
    if(data?.review){msg.textContent='Overlapping plans or duplicate records. Please check with the Accountant.';return}
    if(!Array.isArray(data)||data.some(r=>!Number.isFinite(r.due)))throw Error();
    if(!data.length){msg.textContent='No active students for this class and year.';return}
    rows=data.map(r=>({...r,reg:String(r.reg??''),name:String(r.name??''),ok:r.due<=0.0001}));
    const count=rows.filter(r=>r.ok).length;
    msg.textContent=cls.value+' · Pending through '+NP_MONTHS[month.value-1]+' '+year.value;
    q('.mhstats').innerHTML=`<span>Total<b>${rows.length}</b></span><span class="yes">Eligible<b>${count}</b></span><span class="no">Not Eligible<b>${rows.length-count}</b></span>`;
    draw();box.hidden=false;
   }catch(err){if(current())msg.textContent=err?.code==='42501'?'Access denied. Check MD permission.':'Could not load Hall Pass. Please retry.'}
   finally{if(current())button.disabled=false}
  };
 };
})();
