/* SA Financial Reports V1.7 — Bulk mapping, Monthly salary TDS, Automatic Ledger (draft), Payroll tax calculation and resilient loading. Read-only legacy Accounts and Payroll data. */
(() => {
'use strict';
const DEMO=!!window.SA_FINANCE_DEMO;
const $f=id=>document.getElementById(id);
const E=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const N=x=>Number.isFinite(Number(x))?Number(x):0;
const C=x=>Math.round(N(x)*100)/100;
const S=(a,f=x=>x)=>C(a.reduce((r,x)=>r+N(f(x)),0));
const M=x=>x==null?'Not available':'Rs. '+C(x).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const date=x=>/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[0-2])$/.test(x);
const period=x=>/^\d{4}-(0[1-9]|1[0-2])$/.test(x);
const pan=x=>/^\d{9}$/.test(String(x||'').trim());
// Mirror Payroll calcRecord exactly for valid numeric data. Do not overwrite the historical stored tax.
const payrollGross=r=>N(r.basic)+(Array.isArray(r.allowances)?r.allowances:[]).reduce((sum,x)=>sum+N(x.amount),0);
const roundPayrollTax=v=>Math.round(Math.max(0,N(v)));
const payrollTax=r=>r.taxMode==='manual'?roundPayrollTax(r.taxAmount):roundPayrollTax(Math.max(0,payrollGross(r)-N(r.absentDed)-N(r.ssf))*N(r.taxPct)/100);
const AC=[
 ['100','Cash','asset'],['110','Bank balances','asset'],['120','Student fee receivable','asset'],['130','Staff advance','asset'],['140','Other receivable','asset'],['150','Fixed assets','asset'],['160','Accumulated depreciation','asset'],['170','Other assets','asset'],
 ['200','Salary payable','liability'],['210','TDS payable','liability'],['220','SSF and other deductions payable','liability'],['230','Trade creditors','liability'],['240','Student fee advance','liability'],['250','Loans and other liabilities','liability'],
 ['300','Capital / equity','equity'],['310','Retained earnings','equity'],['400','Student fee income','income'],['410','Other income','income'],['420','Interest / investment income','income'],
 ['500','Salary expense','expense'],['510','Rent','expense'],['520','Utilities','expense'],['530','Teaching materials','expense'],['540','Transport','expense'],['550','Administrative expense','expense'],['560','Depreciation','expense'],['570','Finance costs','expense'],['580','Other operating expenses','expense']
];
const OPENING='2083-04-01';
const AUTO_AC=[...AC,['190','Unclassified payments (clearing)','asset'],['290','Unclassified collections (clearing)','liability']];
const A=Object.fromEntries(AUTO_AC.map(([id,name,type])=>[id,{name,type}]));
const MAP_AC=AC.filter(([id])=>id!=='100'&&id!=='110');
const mapAllowed=id=>MAP_AC.some(x=>x[0]===id);
const groupName=x=>String(x||'').trim().toLowerCase().replace(/\s+/g,' ')||'(no heading)';
let selectedTx='';

let model, root, opened=false, busy=false, tab='overview', from='',to='',payMonth='', selectedReport='on', user=null, demoStore={rules:[],deposits:[],journal:[],maps:[]};
const allowed=()=>DEMO||(typeof isAccountant==='function'&&isAccountant()&&session?.authUserId);
const now=()=>DEMO?'2083-09-07':workingDate();
const fyStart=d=>{const y=Number(d.slice(0,4))-(Number(d.slice(5,7))<4?1:0);return y+'-04-01'};
const FY=d=>fyStart(d).slice(0,4)+'/'+String(Number(fyStart(d).slice(0,4))+1).slice(-2);
const inRange=d=>date(d)&&d>=from&&d<=to;
function fmtTable(head,rows){return '<div class="sf-scroll"><table><thead><tr>'+head.map(x=>'<th>'+E(x)+'</th>').join('')+'</tr></thead><tbody>'+ (rows.length?rows.map(r=>'<tr>'+r.map(x=>'<td>'+E(x)+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="'+head.length+'">No records.</td></tr>')+'</tbody></table></div>'}
function card(label,value,note='',cls=''){return '<div class="sf-card '+cls+'"><span>'+E(label)+'</span><strong>'+E(M(value))+'</strong><small>'+E(note)+'</small></div>'}
function csv(title,head,rows){if(window.XLSX?.utils&&window.XLSX?.writeFile){const wb=XLSX.utils.book_new();const ws=XLSX.utils.aoa_to_sheet([head,...rows]);XLSX.utils.book_append_sheet(wb,ws,'Report');XLSX.writeFile(wb,title+'.xlsx');return;}const safe=v=>{let s=String(v??'');if(typeof v==='string'&&/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};const blob=new Blob(['\ufeff'+[head,...rows].map(r=>r.map(safe).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=title+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
async function readAll(table,columns='*',id='id',query=x=>x){
 const result=[]; for(let start=0;;start+=500){let q=query(sb.from(table).select(columns)).order(id);if(table.includes('rules'))q=q.order('effective_period');if(table.includes('auto_map'))q=q.order('scope').order('source_key');const {data,error}=await q.range(start,start+499);if(error)throw error;result.push(...(data||[]));if(!data||data.length<500)break;} return result;
}
async function auth(){if(!allowed())throw Error('Accountant login required.');if(DEMO)return;const {data:{user:u},error}=await sb.auth.getUser();if(error||!u)throw Error('Sign in again.');const p=await sb.from('app_users').select('role,active').eq('auth_user_id',u.id).single();if(p.error||p.data?.role!=='accountant'||!p.data.active)throw Error('Accountant access required.');user=u.id;}
async function getOptional(table){try{return {rows:await readAll(table,'*',table.includes('rules')?'staff_id':table.includes('auto_map')?'source_kind':'id'),error:''}}catch(e){return {rows:[],error:String(e.message||e)}}}
let loadEpoch=0, accountRefresh=null, dataReady=false, loading=false;
function timeLimit(p,ms,message){
 let timer;
 return Promise.race([Promise.resolve(p),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(message)),ms)})]).finally(()=>clearTimeout(timer));
}
function accountRead(){
 // Reuse an in-flight Accounts read so Retry never launches a duplicate full refresh.
 const uid=session?.authUserId;
 if(accountRefresh?.uid===uid)return accountRefresh.promise;
 const promise=Promise.resolve().then(()=>v18RefreshAll());
 accountRefresh={uid,promise};
 const clear=()=>{if(accountRefresh?.promise===promise)accountRefresh=null;};
 promise.then(clear,clear);
 return promise;
}
async function load(){
 const epoch=++loadEpoch, activeRoot=root, uid=DEMO?'demo':session?.authUserId;
 const current=()=>opened&&root===activeRoot&&epoch===loadEpoch&&allowed()&&(DEMO||session?.authUserId===uid);
 const status=msg=>{if(current())flash(msg);};
 dataReady=false;loading=true;
 try{
  status('Checking Accountant session…');
  const next=await timeLimit(loadModel(status),35000,'Loading timed out. Check internet connection, then Retry / Refresh. If the connection is still busy, reload the Accounts page.');
  if(!current())return false;
  model=next;dataReady=true;return true;
 }finally{if(epoch===loadEpoch)loading=false;}
}
async function loadModel(status){
 await auth();
 if(DEMO){
  const p=[{id:'s1',name:'Sample Teacher A',code:'STF001',pan:'123456789'},{id:'s2',name:'Sample Teacher B',code:'STF002',pan:''},{id:'s3',name:'Sample Teacher C',code:'STF003',pan:'987654321'}];
  const payroll=['2083-04','2083-05','2083-06','2083-07','2083-08'].flatMap(m=>p.map((x,i)=>({id:m+x.id,staffId:x.id,staffName:x.name,period:m,basic:20000+i*2000,allowances:[],taxAmount:200+i*20,taxPct:1,taxMode:'auto',ssf:0,absentDed:0,otherDed:0,advance:0,provided:true,paymentDate:m+'-28'})));
  return {fees:[{date:'2083-04-15',amount:450000},{date:'2083-08-15',amount:300000}],other:[{date:'2083-08-20',amount:50000,head:'Other Income'}],expenses:[{date:'2083-08-12',amount:120000,head:'Salary'},{date:'2083-05-09',amount:80000,head:'Rent'}],payroll,staff:p,advances:[],balances:d=>{const x=demoSources();const v=automaticEntries({...x,maps:[]},d);return {cash:S(v.rows,r=>(r.debit_account==='100'?r.amount:0)-(r.credit_account==='100'?r.amount:0)),banks:[['Sample Bank',S(v.rows,r=>(r.debit_account==='110'?r.amount:0)-(r.credit_account==='110'?r.amount:0))]],due:95000}},rules:demoStore.rules,deposits:demoStore.deposits,journal:demoStore.journal,maps:demoStore.maps,autoError:'',...demoSources(),sqlError:'',payError:''};
 }
 // Existing Accounts data is refreshed via its existing authorized read path.
 // No existing accounting or payroll row is modified.
 status('Loading Accounts, Payroll and tax records…');
 const supplemental=Promise.all([sb.from('payroll_app_state').select('state_json').limit(2),getOptional('sa_fin_etds_rules_v1'),getOptional('sa_fin_tax_deposits_v1'),getOptional('sa_fin_journal_v1'),getOptional('sa_fin_auto_map_v1'),...['fee_receipts','quick_receipts','expenses','bank_transactions'].map(t=>sb.from(t).select('*',{count:'exact',head:true}).eq('status','active'))]);
 const [,results]=await Promise.all([accountRead(),supplemental]);
 if(!allowed())throw Error('Session changed.');
 status('Checking transaction counts and calculating reports…');
 const active=r=>!['void','voided','deleted','cancelled'].includes(String(r.status||'active').toLowerCase());
 const fees=(db.receipts||[]).filter(active).map(r=>({date:r.date,amount:typeof f10ReceiptTotal==='function'?f10ReceiptTotal(r):N(r.paid)}));
 const other=(db.quickReceipts||[]).filter(active).map(r=>({date:r.date,amount:N(r.amount),head:r.title}));
 const expenses=(db.expenses||[]).filter(active).map(r=>({date:r.date,amount:N(r.amount),head:r.head}));
 const [pay,rule,dep,journal,mapping,...counts]=results;
 const loaded=[fees.length,other.length,expenses.length,(db.bankTransactions||[]).filter(active).length];
 if(counts.some((x,i)=>x.error||x.count!==loaded[i])) throw Error('Existing Accounts data count does not match the active online transactions. Refresh/reconcile before generating financial reports.');
 const p=pay.data?.length===1?pay.data[0].state_json:null;
 const payError=pay.error?.message||(!p||!Array.isArray(p.payroll)||!Array.isArray(p.staff)?'Payroll state unavailable or ambiguous.':'');
 return {fees,other,expenses,payroll:!payError?p.payroll:[],staff:!payError?p.staff:[],advances:!payError?(p.advances||[]):[],payError,rules:rule.rows,deposits:dep.rows,journal:journal.rows,maps:mapping.rows,autoError:mapping.error,...makeSource(db,active),sqlError:[rule.error,dep.error,journal.error].filter(Boolean).join(' | '),balances:d=>{
   let banks=(db.banks||[]).filter(b=>!String(b.remarks||'').startsWith('__DELETED__')).map(b=>[b.name,bankBalanceThrough(b.id,d)]);
   // Current student account balance plus unpaid charges through selected month. Not a historical snapshot.
   let y=d.slice(0,4),m=Number(d.slice(5,7))-1;
   let students=(db.students||[]).filter(s=>String(s.year)===y&&s.active!==false);
   let due=students.length?S(students,s=>studentOpenDueThrough(s,y,m,0)):null;
   return {cash:cashBalanceThrough(d),banks,due};
 }};
}
function classify(r){const staff=model.staff.find(s=>String(s.id)===String(r.staffId));const rule=model.rules.filter(x=>String(x.staff_id)===String(r.staffId)&&x.effective_period<=r.period).sort((a,b)=>b.effective_period.localeCompare(a.effective_period))[0];return {rule,group:rule?(rule.enabled?'on':'off'):'pending',name:r.staffName||staff?.name||'Employee',pan:rule?.pan_number||staff?.pan||'',staff};}
function net(r){const gross=payrollGross(r);const tax=payrollTax(r);const advance=S(model.advances.filter(x=>x.staffId===r.staffId&&x.period===r.period),x=>x.amount)+N(r.advance);return C(gross-tax-N(r.ssf)-N(r.absentDed)-N(r.otherDed)-advance);}
const payRows=()=>model.payroll.filter(r=>period(r.period)&&r.period>=from.slice(0,7)&&r.period<=to.slice(0,7));
const postedRows=()=>model.journal.filter(r=>r.nepali_date<=to);
function withholdingDate(r){
 // Payroll stores BS payment dates. Missing or non-BS dates are unresolved, not silently allocated.
 return date(r.paymentDate)&&Number(r.paymentDate.slice(0,4))>=2070&&Number(r.paymentDate.slice(0,4))<=2100?r.paymentDate:'';
}
function balanceAt(d){if(!model.balanceCache)model.balanceCache=new Map();if(!model.balanceCache.has(d))model.balanceCache.set(d,model.balances(d));return model.balanceCache.get(d);}
function totals(){
 const fee=S(model.fees.filter(x=>inRange(x.date)),x=>x.amount),other=S(model.other.filter(x=>inRange(x.date)),x=>x.amount),expense=S(model.expenses.filter(x=>inRange(x.date)),x=>x.amount),bal=balanceAt(to);
 const p=payRows(),provided=p.filter(r=>r.provided&&(!withholdingDate(r)||withholdingDate(r)<=to)),tax=S(provided,payrollTax);
 const deposited=S(model.deposits.filter(x=>x.salary_period>=from.slice(0,7)&&x.salary_period<=to.slice(0,7)&&x.deposit_date<=to),x=>x.amount);
 return {fee,other,expense,bal,provided,tax,deposited,unpaid:S(p.filter(r=>!r.provided||withholdingDate(r)>to),r=>Math.max(0,net(r)))};
}
function demoSources(){
 const bank='b1';
 return makeSource({settings:{cashOpeningBalance:0},banks:[{id:bank,name:'Sample Bank',openingBalance:126294}],receipts:[{id:'f1',receiptNo:'DEMO-F1',date:'2083-04-15',studentName:'Sample Student A',cashReceived:0,bankReceived:450000,bankId:bank,paid:450000},{id:'f2',receiptNo:'DEMO-F2',date:'2083-08-15',studentName:'Sample Student B',cashReceived:250000,bankReceived:50000,bankId:bank,paid:300000,oldDues:12000,advance:0}],quickReceipts:[{id:'i1',receiptNo:'DEMO-I1',date:'2083-08-20',title:'Other Income',amount:50000,mode:'Bank',bankId:bank}],expenses:[{id:'e1',voucherNo:'DEMO-E1',date:'2083-08-12',head:'Salary',amount:120000,mode:'Cash'},{id:'e2',voucherNo:'DEMO-E2',date:'2083-05-09',head:'Rent',amount:80000,mode:'Bank',bankId:bank}],bankTransactions:[{id:'t1',ref:'DEMO-T1',type:'cash_deposit',date:'2083-08-20',amount:10000,bankId:bank}]},()=>true);
}
function makeSource(d,active){
 const banks=(d.banks||[]).filter(b=>!String(b.remarks||'').startsWith('__DELETED__'));
 const name=id=>banks.find(b=>b.id===id)?.name||'Unknown bank';
 const opening=[{code:'100',name:'Cash',amount:N(d.settings.cashOpeningBalance)},...banks.map(b=>({code:'110',name:b.name,amount:N(b.openingBalance)}))];
 const sources=[], transfers=[], issues=[];
 const funds=(r,amount)=>r.mode==='Cash'?[{code:'100',amount,label:'Cash'}]:r.mode==='Bank'?[{code:'110',amount,label:name(r.bankId),bankId:r.bankId}]:[];
 function add(kind,r,head,ref,f,detail){
  const amount=S(f,x=>x.amount), reported=kind==='fee'?C(r.paid):C(r.amount);
  const problems=[];
  if(!r.id||!date(r.date)||!f.length||amount!==reported||f.some(x=>x.amount<0||x.code==='110'&&!banks.some(b=>b.id===x.bankId)))problems.push('Invalid date, amount, ID, payment mode, or bank reference');
  if(kind==='fee'&&reported===0&&amount===0&&r.id&&date(r.date))return;
  if(amount<=0)problems.push('Non-positive amount');
  if(problems.length){issues.push({date:r.date,ref:ref||r.id||'(missing ID)',message:problems.join('; ')});return;}
  const group=groupName(head),key=String(r.id),signature=JSON.stringify([r.date,group,amount,f.map(x=>[x.code,x.bankId||'',x.amount]),kind==='fee'?[N(r.oldDues),N(r.advance)]:[],String(ref||''),String(detail||'')]);
  sources.push({kind,key,group,head,date:r.date,ref:ref||key,amount,funds:f,detail,signature});
 }
 for(const r of (d.receipts||[]).filter(active)){
  const cash=C(DEMO?r.cashReceived:f10ReceiptCash(r)),bank=C(DEMO?r.bankReceived:f10ReceiptDirectBank(r));
  const head=N(r.oldDues)>0||N(r.advance)>0?'Fee receipt — dues / advance present':'Fee receipt — regular';
  add('fee',r,head,r.receiptNo,[...(cash>0?[{code:'100',amount:cash,label:'Cash'}]:[]),...(bank>0?[{code:'110',amount:bank,label:name(r.bankId),bankId:r.bankId}]:[])],r.studentName||'');
 }
 for(const r of (d.quickReceipts||[]).filter(active))add('income',r,r.title,r.receiptNo,funds(r,C(r.amount)),[r.receivedFrom,r.remarks].filter(Boolean).join(' · '));
 for(const r of (d.expenses||[]).filter(active))add('expense',r,r.head,r.voucherNo,funds(r,C(r.amount)),[r.paidTo,r.remarks].filter(Boolean).join(' · '));
 for(const r of (d.bankTransactions||[]).filter(active)){
  if(!r.id||!date(r.date)||C(r.amount)<=0||!banks.some(b=>b.id===r.bankId)||!['cash_deposit','withdrawal','bank_transfer'].includes(r.type)||r.type==='bank_transfer'&&(!banks.some(b=>b.id===r.toBankId)||r.bankId===r.toBankId)){
   issues.push({date:r.date,ref:r.ref||r.id||'(missing ID)',message:'Invalid transfer; review original Banking record'});continue;
  }
  transfers.push({id:r.id,date:r.date,ref:r.ref||r.id,amount:C(r.amount),type:r.type,from:name(r.bankId),destination:name(r.toBankId)});
 }
 return {opening,sources,transfers,sourceIssues:issues};
}
function validAllocation(x,amount,group){
 if(!Array.isArray(x)||!x.length||x.length>10||x.some(a=>!a||!mapAllowed(a.account_code)))return null;
 if(group)return x.length===1?[{account_code:x[0].account_code,amount}]:null;
 if(x.some(a=>!Number.isFinite(Number(a.amount))||C(a.amount)<=0)||S(x,a=>C(a.amount))!==amount)return null;
 return x.map(a=>({account_code:a.account_code,amount:C(a.amount)}));
}
function followsHeading(rule,x){
 return rule?.source_signature===x.signature&&Array.isArray(rule.allocation)&&rule.allocation.length===1&&rule.allocation[0]?.follow_group===true;
}
function sourceAllocation(s,maps){
 const tx=maps.find(r=>r.source_kind===s.kind&&r.scope==='transaction'&&r.source_key===s.key);
 const group=maps.find(r=>r.source_kind===s.kind&&r.scope==='group'&&r.source_key===s.group);
 if(tx&&!followsHeading(tx,s)){const a=tx.source_signature===s.signature?validAllocation(tx.allocation,s.amount,false):null;return {alloc:a,scope:a?'Split / override':tx.source_signature!==s.signature?'Changed — review':'Unclassified override'};}
 const a=validAllocation(group?.allocation,s.amount,true);
 return {alloc:a,scope:a?'Group mapping':'Unclassified'};
}
function automaticEntries(m,cutoff){
 const rows=[],unclassified=[],issues=[...(m.sourceIssues||[]).filter(x=>!date(x.date)||x.date<=cutoff)];
 function post(d,ref,dr,cr,amount,memo,origin){
  if(amount===0)return;
  rows.push({nepali_date:d,reference_no:String(ref||''),debit_account:amount>0?dr:cr,credit_account:amount>0?cr:dr,amount:C(Math.abs(amount)),memo,origin});
 }
 if(cutoff<OPENING)return {rows,unclassified,issues:[...issues,{message:'Cutoff before confirmed opening date'}]};
 for(const o of m.opening||[])post(OPENING,'OPENING',o.code,'300',C(o.amount),o.name+' — provisional opening equity','Opening');
 const seen=new Set();
 for(const x of m.sources||[]){
  if(x.date>cutoff)continue;
  if(x.date<OPENING){issues.push({date:x.date,ref:x.ref,message:'Before confirmed opening date — excluded to avoid duplication'});continue;}
  const unique=x.kind+':'+x.key;
  if(seen.has(unique)){issues.push({date:x.date,ref:x.ref,message:'Duplicate source ID — excluded'});continue;}seen.add(unique);
  const resolved=sourceAllocation(x,m.maps||[]);
  if(!resolved.alloc)unclassified.push({...x,reason:resolved.scope});
  const alloc=resolved.alloc||[{account_code:x.kind==='expense'?'190':'290',amount:x.amount}];
  // Allocate exact cents over all original funding legs, without duplicating split receipts.
  let ai=0,left=Math.round(alloc[0].amount*100);
  for(const f of x.funds){
   let remain=Math.round(f.amount*100);
   while(remain>0&&ai<alloc.length){
    const used=Math.min(remain,left),a=alloc[ai].account_code;
    post(x.date,x.ref,x.kind==='expense'?a:f.code,x.kind==='expense'?f.code:a,used/100,[x.head,f.label,x.detail].filter(Boolean).join(' · '),x.kind==='fee'?'Fee receipt':x.kind==='income'?'Other receipt':'Expense');
    remain-=used;left-=used;if(left===0){ai++;left=ai<alloc.length?Math.round(alloc[ai].amount*100):0;}
   }
  }
 }
 for(const t of m.transfers||[]){
  if(t.date>cutoff)continue;
  if(t.date<OPENING){issues.push({date:t.date,ref:t.ref,message:'Transfer before opening — excluded'});continue;}
  if(seen.has('transfer:'+t.id)){issues.push({date:t.date,ref:t.ref,message:'Duplicate transfer ID — excluded'});continue;}seen.add('transfer:'+t.id);
  const dr=t.type==='withdrawal'?'100':'110',cr=t.type==='cash_deposit'?'100':'110';
  post(t.date,t.ref,dr,cr,t.amount,t.type==='cash_deposit'?'Cash → '+t.from:t.type==='withdrawal'?t.from+' → Cash':t.from+' → '+t.destination,'Bank transfer');
 }
 return {rows,unclassified,issues};
}
function ledger(){
 const auto=automaticEntries(model,to),manual=postedRows().map(r=>({...r,origin:'Manual adjustment'}));
 const rows=[...auto.rows,...manual].sort((a,b)=>a.nepali_date.localeCompare(b.nepali_date)||a.reference_no.localeCompare(b.reference_no)),accounts=AUTO_AC.map(([id,name,type])=>{const debit=S(rows.filter(r=>r.debit_account===id),r=>r.amount),credit=S(rows.filter(r=>r.credit_account===id),r=>r.amount),pd=S(rows.filter(r=>r.debit_account===id&&r.nepali_date>=from),r=>r.amount),pc=S(rows.filter(r=>r.credit_account===id&&r.nepali_date>=from),r=>r.amount);return{id,name,type,debit,credit,balance:C(debit-credit),period:C(pd-pc)}});
 const income=S(accounts.filter(a=>a.type==='income'),a=>-a.period),expense=S(accounts.filter(a=>a.type==='expense'),a=>a.period);
 const assets=S(accounts.filter(a=>a.type==='asset'),a=>a.balance),liabilities=S(accounts.filter(a=>a.type==='liability'),a=>-a.balance),equity=S(accounts.filter(a=>a.type==='equity'),a=>-a.balance),accumulated=S(accounts.filter(a=>a.type==='income'||a.type==='expense'),a=>-a.balance);
 const bal=balanceAt(to),rawBank=S(bal.banks,x=>x[1]);
 const cashAuto=S(auto.rows,r=>(r.debit_account==='100'?r.amount:0)-(r.credit_account==='100'?r.amount:0)),bankAuto=S(auto.rows,r=>(r.debit_account==='110'?r.amount:0)-(r.credit_account==='110'?r.amount:0));
 return {rows,accounts,income,expense,assets,liabilities,equity,accumulated,auto,manual,opening:S(model.opening||[],x=>x.amount),cashAuto,bankAuto,cashDiff:C(cashAuto-bal.cash),bankDiff:C(bankAuto-rawBank)};
}
function overview(){
 const t=totals(),l=ledger(),bank=S(t.bal.banks,x=>x[1]);
 return '<div class="sf-grid">'+card('Total collections',t.fee+t.other,'Fee receipts + other receipts; cash basis')+card('Recorded expenses',t.expense,'Expense register only')+card('Cash & bank balance',t.bal.cash+bank,'Closing balance as shown by Accounts')+card('Student fee receivable',t.bal.due,'Current unpaid fees through cutoff month, not historical')+card('Salary payable',model.payError?null:t.unpaid,'Selected payroll periods; unpaid / later-paid (net)')+card('Salary TDS (Payroll calculation)',model.payError?null:t.tax,'Matches Payroll auto/manual calculation for selected months')+card('Salary TDS deposit recorded',t.deposited,'Supplementary voucher register')+card('Salary TDS payable — estimate',model.payError||model.sqlError?null:t.tax-t.deposited,'Period tax less recorded deposits; reconcile opening dues')+'</div><h3>Collection and expenditure</h3>'+fmtTable(['Particulars','Amount'],[['Fee collection',M(t.fee)],['Other receipts',M(t.other)],['Total receipts',M(t.fee+t.other)],['Recorded expenses',M(t.expense)],['Cash-basis surplus / deficit',M(t.fee+t.other-t.expense)],['Cash closing',M(t.bal.cash)],...t.bal.banks.map(x=>[x[0],M(x[1])])])+'<p class="sf-note">Receipts minus cash expenses is not accrual profit. Payroll is not added to expenses a second time. Use Ledger and Account Mapping for draft financial statements. '+E(l.rows.length+' journal entries present through cutoff.')+'</p>';
}
const taxGroups={on:'e-TDS ON',off:'e-TDS OFF',pending:'Unclassified'};
function taxMatrix(){
 const names=['Baisakh','Jestha','Ashadh','Shrawan','Bhadra','Ashwin','Kartik','Mangsir','Poush','Magh','Falgun','Chaitra'];
 const eligible=payRows().filter(r=>r.provided&&(!withholdingDate(r)||withholdingDate(r)<=to));
 const all=[...new Set(eligible.map(r=>r.period))].sort();
 const months=[];
 if(all.length){
  for(let y=+all[0].slice(0,4),m=+all[0].slice(5);;){
   const p=y+'-'+String(m).padStart(2,'0');
   if(p>all.at(-1))break;
   months.push(p);if(++m>12){m=1;y++}
  }
 }
 const people=new Map();let missing=0;
 for(const r of eligible){
  const c=classify(r);if(c.group!==selectedReport)continue;
  const id=JSON.stringify([r.staffId||r.staffCode||r.id,c.pan||'']);
  if(!people.has(id))people.set(id,{name:c.name,pan:c.pan||'—',values:new Map()});
  const p=people.get(id);
  p.values.set(r.period,C((p.values.get(r.period)||0)+payrollTax(r)));
  if(!withholdingDate(r))missing++;
 }
 const headers=['Employee','PAN',...months.map(p=>names[+p.slice(5)-1]+' '+p.slice(0,4)),'Total'];
 const data=[...people.values()].map(p=>[p.name,p.pan,...months.map(m=>p.values.get(m)??''),S([...p.values.values()])]);
 const totals=['TOTAL','',...months.map((m,i)=>S(data,r=>r[i+2])),S(data,r=>r.at(-1))];
 return {headers,data,totals,missing,months};
}
function taxSheet(){
 const {headers,data,totals,missing,months}=taxMatrix();
 const label=taxGroups[selectedReport];
 const amount=v=>v===''?'—':v.toLocaleString('en-IN');
 return '<section id="sf-sheet" class="'+(months.length>7?'sf-wide':'')+(data.length>19?' sf-dense':'')+'"><div class="sf-paperhead"><strong>St. Augustine Academic Foundation</strong><div>'+label+' · Salary TDS by month (NPR)</div><small>'+E(from)+' to '+E(to)+' BS'+(DEMO?' · SAMPLE DATA':'')+'</small></div>'+
 fmtTable(headers,data.length?[...data,totals].map(row=>[...row.slice(0,2),...row.slice(2).map(amount)]):[])+
 '<div class="sf-foot">Salary months · '+data.length+' employee rows · Amounts in NPR'+(missing?' · '+missing+' payment dates unverified':'')+'</div></section>';
}
const taxPrintStyle=`<style>@media print{
 @page {size:A4 landscape;margin:9mm}
 html,body{height:auto!important;overflow:visible!important;margin:0!important;padding:0!important}
 #sf-root .sf-head,#sf-root .sf-period,#sf-root #sf-view>:not(#sf-sheet){display:none!important}
 #sf-root,#sf-root .sf-shell,#sf-root #sf-body,#sf-root #sf-view,#sf-root #sf-sheet{width:100%!important;max-width:none!important;margin:0!important;padding:0!important;height:auto!important;overflow:visible!important;background:white!important}
 #sf-root #sf-sheet .sf-scroll{margin:3mm 0;border:0;border-radius:0;overflow:visible}
 #sf-root #sf-sheet table{min-width:0;width:100%;font-size:10pt;table-layout:auto}
 #sf-root #sf-sheet tr{break-inside:avoid}
 #sf-root #sf-sheet th,#sf-root #sf-sheet td{border:0.25mm solid #8393a3;color:#142636;line-height:1.15;padding:1.55mm 1.8mm}
 #sf-root #sf-sheet.sf-dense td{padding:0.95mm 1.4mm;font-size:9pt}
 #sf-root #sf-sheet.sf-wide td,#sf-root #sf-sheet.sf-wide th{font-size:8pt;padding:1mm .8mm}
 #sf-root #sf-sheet .sf-paperhead{font-size:12pt;line-height:1.25}
 #sf-root #sf-sheet .sf-paperhead strong{font-size:15pt}
 #sf-root #sf-sheet .sf-foot{font-size:9pt}
}</style>`;

function payrollView(){
 const configured=model.rules.filter(r=>r.effective_period<=payMonth);
 const people=new Map(model.staff.map(s=>[String(s.id),s]));
 model.payroll.filter(r=>r.period===payMonth).forEach(r=>{if(!people.has(String(r.staffId)))people.set(String(r.staffId),{id:r.staffId,name:r.staffName,pan:''})});
 const pr=model.payroll.filter(r=>r.period===payMonth&&r.provided);
 const rows=[...people.values()].map(s=>{
  const rule=configured.filter(r=>String(r.staff_id)===String(s.id)).sort((a,b)=>b.effective_period.localeCompare(a.effective_period))[0];
  const current=String(s.pan||'').trim(), saved=String(rule?.pan_number||'').trim();
  const fallback=!current&&pan(saved);
  const p=fallback?saved:current;
  const initial=rule?(rule.enabled?'on':'off'):'';
  const sync=rule?.enabled&&pan(current)&&current!==saved;
  const amount=S(pr.filter(r=>String(r.staffId)===String(s.id)),payrollTax);
  return '<tr><td>'+E(s.name)+'</td><td>'+E(p||'Not registered')+
   (fallback?' <small>(saved e-TDS)</small>':'')+
   (sync?'<br><label><input type="checkbox" class="sf-sync-pan"> Update saved PAN ('+E(saved||'missing')+') from Payroll</label>':'')+
   '</td><td>'+E(M(amount))+'</td><td><select class="sf-rule" data-initial="'+initial+'" data-staff="'+E(s.id)+'" data-pan="'+E(p)+'">'+
   '<option value="" '+(rule?'disabled':'')+'>Unclassified</option><option value="on" '+(rule?.enabled?'selected':'')+(!pan(p)?' disabled':'')+'>ON</option><option value="off" '+(rule&&!rule.enabled?'selected':'')+'>OFF</option></select></td></tr>';
 }).join('');
 const eligible=payRows().filter(r=>r.provided&&(!withholdingDate(r)||withholdingDate(r)<=to));
 const pending=S(eligible.filter(r=>classify(r).group==='pending'),payrollTax);
 const reconciliation=['on','off'].map(g=>{const tax=S(eligible.filter(r=>classify(r).group===g),payrollTax);const paid=S(model.deposits.filter(d=>d.tax_group===g&&d.salary_period>=from.slice(0,7)&&d.salary_period<=to.slice(0,7)&&d.deposit_date<=to),d=>d.amount);return [g.toUpperCase(),M(tax),M(paid),M(tax-paid)]});
 const reconHTML=fmtTable(['Group','Tax recorded','Deposits recorded','Difference'],reconciliation);
 return '<p class="sf-note">Set ON/OFF effective from a selected Nepali month. Saving does not change salary, tax deduction or Payroll data. Earlier months are unchanged unless you explicitly select and save an earlier month. Only changes are saved. If Payroll PAN is blank, the applicable saved e-TDS PAN is used. ON requires a nine-digit PAN.</p><div class="sf-actions"><label>Effective period (BS) <input id="sf-payMonth" value="'+E(payMonth)+'" placeholder="2083-04"></label><button id="sf-rule-load">View month</button><button id="sf-rule-default">Suggest ON with valid PAN / OFF otherwise</button><button class="sf-primary" id="sf-rule-save">Save classification</button></div><div class="sf-scroll"><table><thead><tr><th>Staff</th><th>Current PAN</th><th>Recorded tax</th><th>e-TDS</th></tr></thead><tbody>'+rows+'</tbody></table></div><h3>Salary tax reports · '+E(from)+' to '+E(to)+'</h3><div class="sf-actions">'+Object.entries(taxGroups).map(([id,label])=>'<button data-sf-group="'+id+'" class="'+(selectedReport===id?'sf-primary':'')+'" aria-pressed="'+(selectedReport===id)+'">'+label+'</button>').join('')+'<button id="sf-tax-print">Print '+taxGroups[selectedReport]+'</button><button id="sf-tax-export">Excel / CSV · '+taxGroups[selectedReport]+'</button></div>'+taxPrintStyle+taxSheet()+' <p class="sf-note">Unclassified salary tax in range: '+E(M(pending))+' — review before filing. This report is by salary period. Verify the actual payment month for statutory e-TDS filing. This is a working report, not an IRD submission.</p><h3>TDS reconciliation</h3>'+reconHTML+'<h3>Record tax deposit / voucher</h3><form id="sf-deposit" class="sf-fields"><label>Salary period <input name="period" required value="'+E(payMonth)+'"></label><label>Group <select name="group"><option value="on">e-TDS ON</option><option value="off">e-TDS OFF</option></select></label><label>Deposit date BS <input name="date" required value="'+E(now())+'"></label><label>Amount <input name="amount" type="number" min=".01" step=".01" required></label><label>Revenue voucher no. <input name="voucher" required></label><label>Note <input name="note"></label><button class="sf-primary">Record verified deposit</button></form><p class="sf-note">A voucher record is a tax reconciliation reference only; it does not create an expense or bank transaction.</p>'+fmtTable(['Period','Group','Deposit date','Voucher','Amount'],model.deposits.map(x=>[x.salary_period,x.tax_group.toUpperCase(),x.deposit_date,x.voucher_no,M(x.amount)]));
}
function ledgerWarning(l){
 const messages=[];
 if(model.autoError)messages.push('Account Mapping unavailable: '+model.autoError+'. Unmapped collections and payments stay in clearing accounts.');
 if(model.sqlError)messages.push('Supplementary journals unavailable; statements may be incomplete.');
 if(l.auto.unclassified.length)messages.push(l.auto.unclassified.length+' transactions awaiting classification; collections '+M(S(l.auto.unclassified.filter(x=>x.kind!=='expense'),x=>x.amount))+', payments '+M(S(l.auto.unclassified.filter(x=>x.kind==='expense'),x=>x.amount))+'. These amounts are excluded from income and expenses.');
 if(l.auto.issues.length)messages.push(l.auto.issues.length+' source issues; see Ledger reconciliation.');
 if(l.cashDiff||l.bankDiff)messages.push('Cash / bank do not match existing Accounts balances. Review before use.');
 if(l.manual.length)messages.push(l.manual.length+' manual adjustments included. Check that none repeat automatic entries.');
 if(from<OPENING)messages.push('Records before the confirmed opening date are not covered.');
 return !messages.length?'':'<div class="sf-note">'+messages.map(x=>'<p>'+E(x)+'</p>').join('')+'</div>';
}
function ledgerView(){
 const l=ledger(),options=AC.map(([id,name])=>'<option value="'+id+'">'+E(id+' — '+name)+'</option>').join('');
 const b=balanceAt(to);
 return ledgerWarning(l)+'<div class="sf-grid">'+card('Opening cash & bank',l.opening,OPENING)+card('Automatic cash & bank',l.cashAuto+l.bankAuto,l.auto.rows.length+' postings')+card('Unclassified collections',S(l.auto.unclassified.filter(x=>x.kind!=='expense'),x=>x.amount))+card('Unclassified payments',S(l.auto.unclassified.filter(x=>x.kind==='expense'),x=>x.amount))+'</div><h3>Cash & bank reconciliation (before manual adjustments)</h3>'+fmtTable(['Account','Accounts balance','Automatic ledger','Difference'],[['Cash',M(b.cash),M(l.cashAuto),M(l.cashDiff)],['Bank balances',M(S(b.banks,x=>x[1])),M(l.bankAuto),M(l.bankDiff)]])+'<h3>Opening details</h3>'+fmtTable(['Account','Opening amount'],(model.opening||[]).map(x=>[x.name,M(x.amount)]))+(l.auto.issues.length?'<h3>Source issues</h3>'+fmtTable(['Date','Reference','Issue'],l.auto.issues.map(x=>[x.date||'',x.ref||'',x.message])):'')+'<h3>Manual adjustments only</h3><p class="sf-note">Do not re-enter Fee Receipts, Other Income, Expenses, Bank Transfers or cash/bank opening balances. Use this form only for verified items not already included; this does not change existing Cash/Bank registers.</p><form id="sf-journal" class="sf-fields"><label>Date BS <input name="date" value="'+E(now())+'" required></label><label>Debit account <select name="debit">'+options+'</select></label><label>Credit account <select name="credit">'+options+'</select></label><label>Amount <input name="amount" type="number" min=".01" step=".01" required></label><label>Voucher / reference <input name="ref" required></label><label>Memo <input name="memo" required></label><label><input type="checkbox" name="verified" required> Not already in automatic ledger</label><button class="sf-primary">Post adjustment</button></form><h3>Automatic and manual postings — through '+E(to)+'</h3><button id="sf-ledger-export">Export ledger entries</button>'+fmtTable(['Date','Reference','Source','Debit','Credit','Amount','Memo'],l.rows.map(r=>[r.nepali_date,r.reference_no,r.origin,A[r.debit_account]?.name,A[r.credit_account]?.name,M(r.amount),r.memo]));
}
function mapOptions(value){
 return '<option value="">Unclassified</option>'+MAP_AC.map(([id,name])=>'<option value="'+E(id)+'" '+(value===id?'selected':'')+'>'+E(id+' — '+name)+'</option>').join('');
}
function bulkReceipts(sources){
 const list=sources.map((x,i)=>({x,i})).map(({x,i})=>{
 const rule=model.maps.find(a=>a.scope==='transaction'&&a.source_kind===x.kind&&a.source_key===x.key);
 const locked=rule&&(!Array.isArray(rule.allocation)||rule.allocation.length>1||rule.source_signature!==x.signature);
 const result=sourceAllocation(x,model.maps);
 return '<tr data-head="'+E(JSON.stringify([x.kind,x.group]))+'"><td><input class="sf-one" type="checkbox" value="'+i+'" aria-label="Mark '+E(x.ref)+'" '+(locked?'disabled':'')+'></td><td>'+E(x.date)+'</td><td>'+E(x.ref)+'</td><td>'+E(x.head)+'</td><td>'+E(M(x.amount))+'</td><td>'+E(result.alloc?.map(a=>a.account_code).join(' + ')||result.scope)+(locked?' · review in Split below':rule&&!followsHeading(rule,x)?' · individual':' · heading')+'</td></tr>';
 }).join('');
 const keys=new Map(sources.map(x=>[JSON.stringify([x.kind,x.group]),x.head]));
 return '<details class="sf-bulk"><summary>Mark individual receipts / expenses</summary><p>Tick a row to assign one account or choose Follow heading. Open Split below for a multi-account or changed transaction.</p><div class="sf-actions"><label>Heading<select id="sf-one-head"><option value="">All transactions</option>'+[...keys].map(([k,v])=>'<option value="'+E(k)+'">'+E(v)+'</option>').join('')+'</select></label><label>Account<select id="sf-one-code">'+mapOptions('').replace('Unclassified','Choose account').replace('</option>','</option><option value="follow">Follow heading</option>')+'</select></label><button id="sf-one-save" class="sf-primary">Save marked transactions</button><strong id="sf-one-count"></strong></div><div class="sf-scroll" style="max-height:360px"><table><thead><tr><th><input id="sf-one-all" type="checkbox" aria-label="Mark all visible transactions"> All</th><th>Date</th><th>Reference</th><th>Heading</th><th>Amount</th><th>Current</th></tr></thead><tbody>'+list+'</tbody></table></div></details>';
}
function mappingView(){
 const sources=model.sources.filter(x=>x.date>=OPENING&&x.date<=to);
 const groups=new Map();
 for(const x of sources){const k=JSON.stringify([x.kind,x.group]);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(x);}
 const rows=[...groups].sort((a,b)=>a[0].localeCompare(b[0])).map(([k,items])=>{
  const x=items[0],old=model.maps.find(r=>r.source_kind===x.kind&&r.scope==='group'&&r.source_key===x.group),value=old?.allocation?.[0]?.account_code||'';
  const individual=items.filter(t=>model.maps.some(m=>m.scope==='transaction'&&m.source_kind===t.kind&&m.source_key===t.key&&!followsHeading(m,t))).length;
  return '<tr><td><input class="sf-tick"  type="checkbox" aria-label="Mark '+E(x.head)+'"></td><td>'+E(x.kind)+'</td><td>'+E(x.head)+(individual?'<br><small>'+individual+' individual override(s)</small>':'')+'</td><td>'+E(items.length)+'</td><td>'+E(M(S(items,r=>r.amount)))+'</td><td>'+E(items.filter(r=>!sourceAllocation(r,model.maps).alloc).length)+'</td><td><select class="sf-map-group" data-kind="'+E(x.kind)+'" data-key="'+E(x.group)+'" data-old="'+E(value)+'">'+mapOptions(value)+'</select></td></tr>';
 }).join('');
 let x=sources.find(x=>JSON.stringify([x.kind,x.key])===selectedTx);
 const existing=x?model.maps.find(r=>r.scope==='transaction'&&r.source_kind===x.kind&&r.source_key===x.key):null;
 const a=existing&&!followsHeading(existing,x)&&existing.source_signature===x?.signature?existing.allocation||[]:[];
 const rows2=Array.from({length:Math.max(4,a.length)},(_,i)=>'<div class="sf-fields"><label>Account '+(i+1)+'<select class="sf-split-account">'+mapOptions(a[i]?.account_code||'')+'</select></label><label>Amount <input class="sf-split-amount" type="number" min=".01" step=".01" value="'+E(a[i]?.amount??'')+'"></label></div>').join('');
 return '<p class="sf-note">Confirm the correct account once for each heading. The same mapping applies to matching active records from '+OPENING+' onward, including future entries. If a heading contains different items, use a transaction split instead. Fee receipts that collect prior dues or advances must be reviewed; not all collections are income. Mapping changes draft reports, never the original receipts.</p>'+(model.autoError?'<p class="sf-warning">Mapping unavailable. Install the separate Automatic Ledger SQL and refresh. '+E(model.autoError)+'</p>':'')+'<h3>Account mapping by heading</h3><p>Tick a row, choose an account and save. Individual overrides are listed below.</p><div class="sf-actions"><label>Show headings<select id="sf-kind"><option value="">All sources</option><option value="fee">Fees</option><option value="income">Other receipts</option><option value="expense">Expenses</option></select></label><label>Account for marked headings<select id="sf-target">'+mapOptions('').replace('Unclassified','Choose account')+'</select></label><button id="sf-quick-save" class="sf-primary">Save marked headings</button><button id="sf-fill">Preview changes</button><button id="sf-undo">Reset changes</button><strong id="sf-mark-count" role="status"></strong></div><div class="sf-scroll"><table><thead><tr><th><input type="checkbox" id="sf-all" aria-label="Mark all visible headings"> All</th><th>Source</th><th>Heading</th><th>Records</th><th>Amount</th><th>Unclassified</th><th>Account</th></tr></thead><tbody>'+rows+'</tbody></table></div><button id="sf-map-save" class="sf-primary" '+(model.autoError?'disabled':'')+'>Save changed mappings</button>'+bulkReceipts(sources)+'<h3>Split or override one transaction</h3><label>Choose receipt or expense<select id="sf-tx"><option value="">Select a transaction</option>'+sources.slice().sort((a,b)=>b.date.localeCompare(a.date)||a.ref.localeCompare(b.ref)).map(x=>{const k=JSON.stringify([x.kind,x.key]);return '<option value="'+E(k)+'" '+(selectedTx===k?'selected':'')+'>'+E(x.date+' · '+x.ref+' · '+x.head+' · '+M(x.amount)+' · '+sourceAllocation(x,model.maps).scope)+'</option>'}).join('')+'</select></label>'+(x?'<p><strong>'+E(x.ref+' — '+x.head+' — '+M(x.amount))+'</strong> · '+E(x.detail||'')+'</p><p class="sf-note">Enter one or more allocations that equal the original total exactly. Override takes priority over heading mapping. Clearing this override marks the transaction unclassified; choose Follow heading to restore the heading rule.</p>'+rows2+'<div class="sf-actions"><button id="sf-split-save" class="sf-primary" '+(model.autoError?'disabled':'')+'>Save allocation</button><button id="sf-split-clear" '+(model.autoError?'disabled':'')+'>Mark unclassified</button><button id="sf-split-group" '+(model.autoError?'disabled':'')+'>Follow heading</button></div>':'');
}
function formal(){
 const l=ledger(),a=l.accounts.filter(x=>x.debit||x.credit);
 const warning=ledgerWarning(l);
 if(!l.rows.length&&tab!=='tax')return warning;
 if(tab==='trial'){let dr=S(a,x=>Math.max(0,x.balance)),cr=S(a,x=>Math.max(0,-x.balance));return warning+fmtTable(['Code','Account','Debit balance','Credit balance'],[...a.map(x=>[x.id,x.name,M(Math.max(0,x.balance)),M(Math.max(0,-x.balance))]),['','Total',M(dr),M(cr)]])+'<p>Difference: '+E(M(dr-cr))+'</p>'}
 if(tab==='profit'){return warning+fmtTable(['Account','Amount'],[...a.filter(x=>x.type==='income'&&x.period).map(x=>[x.name,M(-x.period)]),['Total income',M(l.income)],...a.filter(x=>x.type==='expense'&&x.period).map(x=>[x.name,M(x.period)]),['Total expenses',M(l.expense)],['Net profit / loss',M(l.income-l.expense)]])}
 if(tab==='balance'){return warning+fmtTable(['Account','Closing balance'],[...a.filter(x=>x.type==='asset').map(x=>[x.name,M(x.balance)]),['Total assets',M(l.assets)],...a.filter(x=>x.type==='liability').map(x=>[x.name,M(-x.balance)]),['Total liabilities',M(l.liabilities)],...a.filter(x=>x.type==='equity').map(x=>[x.name,M(-x.balance)]),['Unclosed cumulative surplus / loss',M(l.accumulated)],['Liabilities + equity',M(l.liabilities+l.equity+l.accumulated)],['Accounting equation difference',M(l.assets-l.liabilities-l.equity-l.accumulated)]])}
 return '<p class="sf-note">Estimate only. Use accountant/auditor-verified expected annual taxable income and the applicable entity tax rate. Ledger period profit is not automatically annual taxable income.</p>'+warning+'<div class="sf-grid">'+card('Ledger period profit',l.rows.length?l.income-l.expense:null)+'</div><div class="sf-fields"><label>Expected annual taxable income <input id="sf-est-income" type="number" min="0" step=".01"></label><label>Applicable tax rate (%) <input id="sf-est-rate" type="number" min="0" max="100" step=".01"></label><label>Credits / instalments already paid <input id="sf-est-credit" type="number" min="0" step=".01" value="0"></label><button id="sf-est-calc" class="sf-primary">Calculate estimate</button></div><div id="sf-est-result"></div>';
}
const tabs=[['overview','Financial summary'],['payroll','Payroll / e-TDS'],['ledger','Automatic Ledger'],['mapping','Account Mapping'],['trial','Trial Balance'],['profit','Profit & Loss'],['balance','Balance Sheet'],['tax','Estimated Income Tax']];
function reportPaper(){
 if(tab==='payroll')return;
 const host=$f('sf-body'),view=$f('sf-view');
 host.querySelector('#sf-paper')?.remove();
 const paper=document.createElement('article');
 paper.id='sf-paper';
 const wide=tab==='ledger'||tab==='mapping';
 const title=tabs.find(t=>t[0]===tab)[1];
 const through=['ledger','balance','trial','mapping'].includes(tab);
 const dates=through?'Through '+to:from+' to '+to;
 const l=ledger(),flags=[];
 if(model.sqlError)flags.push('Journal data unavailable');
 if(model.autoError)flags.push('Mapping unavailable');
 if(model.payError&&tab==='overview')flags.push('Payroll unavailable');
 if(tab!=='overview'){
  if(l.auto.unclassified.length)flags.push('Unclassified: '+l.auto.unclassified.length+' · '+M(S(l.auto.unclassified,x=>x.amount)));
  if(l.auto.issues.length)flags.push(l.auto.issues.length+' source issues');
  if(l.cashDiff||l.bankDiff)flags.push('Cash / bank difference');
  if(from<OPENING)flags.push('Opening from '+OPENING);
 }
 const style=`<style>#sf-paper{display:none}
 @media print{
 @page{size:A4 ${wide?'landscape':'portrait'};margin:13mm 13mm 14mm;@bottom-right{content:counter(page) " / " counter(pages);font:9pt Arial;color:#526579}}
 html,body,body.sf-printing #sf-root,#sf-root .sf-shell,#sf-root #sf-body{background:white!important;margin:0!important;padding:0!important;height:auto!important;max-height:none!important;width:100%!important;max-width:none!important;overflow:visible!important;position:static!important}
 #sf-root .sf-head,#sf-root #sf-body>:not(#sf-paper),#sf-root #sf-msg{display:none!important}
 #sf-root #sf-paper{display:block!important;color:#142e45;font:10.5pt/1.34 Arial,"Noto Sans Devanagari",sans-serif;print-color-adjust:exact;-webkit-print-color-adjust:exact}
 #sf-paper .mast{border-top:1.45mm solid #113959;padding:4mm 0 3mm;border-bottom:.4mm solid #7991a4}
 #sf-paper .school{font-size:17pt;font-weight:700;letter-spacing:-.3pt}
 #sf-paper .name{font-size:14pt;color:#106862;font-weight:700;margin:1mm 0 2.5mm}
 #sf-paper .line{display:flex;justify-content:space-between;gap:3mm;color:#425a71;font-size:9.5pt}
 #sf-root #sf-paper h3{font-size:11pt;margin:4mm 0 1mm;color:#0b615b;break-after:avoid}
 #sf-root #sf-paper table{width:100%;border-collapse:collapse;min-width:0;font-size:inherit;margin:3mm 0 4mm}
 #sf-root #sf-paper thead{display:table-header-group}
 #sf-root #sf-paper tr{break-inside:avoid}
 #sf-root #sf-paper th,#sf-root #sf-paper td{border:0;border-bottom:.22mm solid #c8d5df;padding:2.15mm 2.6mm;line-height:1.28;vertical-align:top;overflow-wrap:anywhere;color:#162f46;text-align:left}
 #sf-root #sf-paper th{color:white;background:#173e60;font-size:9pt;font-weight:bold}
 #sf-root #sf-paper tbody tr:nth-child(even) td{background:#f3f7fa}
 #sf-root #sf-paper .num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
 #sf-root #sf-paper .sub td{background:#e1edf4;font-weight:bold;border-top:.3mm solid #8399aa}
 #sf-root #sf-paper .net td{background:#d9eeeb;color:#094e4c;font-weight:bold;border-top:.5mm solid #146e68;border-bottom:.5mm solid #146e68}
 #sf-root #sf-paper .compact td,#sf-root #sf-paper .compact th{font-size:9pt;padding:1.3mm 1.6mm}
 #sf-root #sf-paper .entries{table-layout:fixed}
 #sf-root #sf-paper .entries th:nth-child(1){width:10%}
 #sf-root #sf-paper .entries th:nth-child(2){width:13%}
 #sf-root #sf-paper .entries th:nth-child(3){width:12%}
 #sf-root #sf-paper .entries th:nth-child(6){width:14%}
 #sf-root #sf-paper .entries th:nth-child(7){width:23%}
 #sf-paper .sign{display:flex;justify-content:space-between;gap:9mm;padding-top:13mm;break-inside:avoid;font-size:9pt;color:#354e64}
 #sf-paper .sign span{border-top:.25mm solid #61788c;width:29%;text-align:center;padding-top:2mm}
 #sf-paper .review{font-size:9pt;color:#844112;margin:2mm 0}
 #sf-paper .label{font-size:9pt;color:#53687c;margin:2mm 0}
 }</style>`;
 const note={overview:'Cash collections and recorded expenses',ledger:'Opening equity provisional · Before manual adjustments for cash and bank reconciliation',mapping:'Saved heading rules · Individual overrides take precedence',trial:'Opening equity provisional',balance:'Opening equity provisional',profit:'Classified income and expenses',tax:'Estimated amounts'}[tab];
 paper.innerHTML=style+'<div class="mast"><div class="school">St. Augustine Academic Foundation</div><div class="name">'+E(title)+(DEMO?' · SAMPLE':'')+'</div><div class="line"><span>'+E(dates)+' BS</span><span>FY '+E(FY(through?to:from))+' &nbsp; / &nbsp; NPR</span></div></div><div class="label">'+E(note)+'</div>'+(flags.length?'<div class="review">'+E(flags.join(' · '))+'</div>':'');
 function heading(text){const el=document.createElement('h3');el.textContent=text;paper.append(el)}
 function table(headers,rows,nums,kind=''){
  const temp=document.createElement('div');temp.innerHTML=fmtTable(headers,rows);
  const t=temp.querySelector('table');t.className=kind+(rows.length>20?' compact':'');
  for(const row of t.rows){
   for(const i of nums)row.cells[i]?.classList.add('num');
   const key=row.cells[0]?.textContent||row.cells[1]?.textContent||'';
   if(/^(Total|Annual estimated tax|Liabilities \+ equity)/.test(key))row.classList.add('sub');
   if(/^(Net profit|Cash-basis surplus|Accounting equation difference|Estimated remaining|Difference$|Total$)/.test(key))row.classList.add('net');
  }
  paper.append(t);
 }
 function copy(t,nums,kind='',extra=[]){
  if(!t)return;
  const vals=r=>Array.from(r.cells,c=>c.textContent);
  table(vals(t.rows[0]),[...Array.from(t.tBodies[0].rows,vals),...extra],nums,kind);
 }
 const tables=Array.from(view.querySelectorAll('table'));
 if(tab==='overview'){
  heading('Financial summary');
  table(['Particulars','Amount'],Array.from(view.querySelectorAll('.sf-card'),c=>[c.querySelector('span').textContent,c.querySelector('strong').textContent]),[1]);
  heading('Collections and expenditure');copy(tables[0],[1]);
 }else if(tab==='ledger'){
  tables.forEach((t,i)=>{
   const last=i===tables.length-1;
   heading(last?'Postings through '+to:i===0?'Cash and bank reconciliation':i===1?'Opening balances · '+OPENING:'Source issues');
   copy(t,last?[5]:i===0?[1,2,3]:i===1?[1]:[],last?'entries compact':'');
  });
 }else if(tab==='mapping'){
  const rows=Array.from(view.querySelectorAll('.sf-map-group'),el=>{
   const cells=el.closest('tr').cells,code=el.dataset.old;
   return [...Array.from(cells).slice(1,6).map(c=>c.textContent),A[code]?code+' — '+A[code].name:'Unclassified'];
  });
  table(['Source','Heading','Records','Amount','Pending','Saved account'],rows,[2,3,4],'compact');
 }else if(tab==='tax'){
  if($f('sf-est-result').querySelector('table')){
   table(['Calculation inputs','Value'],[['Expected annual taxable income',M($f('sf-est-income').value)],['Tax rate',$f('sf-est-rate').value+'%'],['Credits / instalments paid',M($f('sf-est-credit').value)]],[1]);
   copy($f('sf-est-result').querySelector('table'),[1]);
  }else heading('Calculate the estimate before printing.');
 }else if(tab==='trial'){
  const difference=view.querySelector(':scope > p:last-child')?.textContent;
  copy(tables[0],[2,3],'',difference?[['','Difference','',difference.replace(/^Difference: /,'')]]:[]);
 }else copy(tables[0],[1]);
 if(!paper.querySelector('table')&&tab!=='tax')heading('No records in this period.');
 paper.insertAdjacentHTML('beforeend','<div class="sign"><span>Prepared by</span><span>Checked by</span><span>Approved by</span></div>');
 host.append(paper);
}

function content(){
 if(!root||!opened||!allowed())return;
 const view=tab==='overview'?overview():tab==='payroll'?payrollView():tab==='ledger'?ledgerView():tab==='mapping'?mappingView():formal();
 root.querySelector('#sf-body').innerHTML='<div class="sf-top"><label>From BS <input id="sf-from" value="'+E(from)+'"></label><label>To BS <input id="sf-to" value="'+E(to)+'"></label><button id="sf-apply" class="sf-primary">Apply</button><button id="sf-refresh">Refresh data</button><button id="sf-print">Print / PDF</button><button id="sf-csv">Export Excel / CSV</button></div><p class="sf-period">Fiscal year '+E(FY(from))+' · '+E(from)+' — '+E(to)+' BS'+(DEMO?' · SAMPLE DATA':'')+'</p>'+ (model.sqlError?'<p class="sf-warning">Financial extension tables unavailable. Install SQL after reviewing local demo. New writes locked. '+E(model.sqlError)+'</p>':'')+(model.payError?'<p class="sf-warning">'+E(model.payError)+'</p>':'')+'<nav class="sf-tabs">'+tabs.map(([id,label])=>'<button data-tab="'+id+'" class="'+(id===tab?'active':'')+'">'+E(label)+'</button>').join('')+'</nav><div id="sf-view">'+view+'</div>';
 bind();
 if(tab!=='payroll'){
  reportPaper();
  if(tab==='tax'){
   const calc=$f('sf-est-calc'),run=calc.onclick;
   calc.onclick=()=>{run();reportPaper()};
   for(const el of root.querySelectorAll('#sf-view input'))el.oninput=()=>{$f('sf-est-result').innerHTML='';reportPaper()};
  }
 }
}
async function save(table,rows){
 if(busy)return;
 if(!dataReady||loading||!model||!allowed()||model.sqlError||model.payError&&table.includes('etds'))throw Error('Write locked; refresh verified data and login.');
 const savedRoot=root, savedModel=model, key=table.includes('auto_map')?'maps':table.includes('rules')?'rules':table.includes('deposit')?'deposits':'journal';
 if(key==='maps'&&model.autoError)throw Error('Mapping tables unavailable; install SQL and refresh.');
 busy=true;flash('Saving…');
 try{
  await timeLimit(auth(),15000,'Session check timed out. No save was started.');
  if(root!==savedRoot||model!==savedModel||!opened||!allowed())throw Error('Report session changed; no save was started.');
  if(DEMO){
   if(key==='rules')for(const row of rows){demoStore.rules=demoStore.rules.filter(x=>!(x.staff_id===row.staff_id&&x.effective_period===row.effective_period));demoStore.rules.push(row)}
   else if(key==='maps')for(const row of rows){demoStore.maps=demoStore.maps.filter(x=>!(x.source_kind===row.source_kind&&x.scope===row.scope&&x.source_key===row.source_key));demoStore.maps.push(row)}
   else demoStore[key].push({...rows[0],id:typeof crypto.randomUUID==='function'?crypto.randomUUID():String(Date.now())});
   savedModel[key]=demoStore[key];
  }else{
   const req=key==='maps'?sb.from(table).upsert(rows,{onConflict:'source_kind,scope,source_key'}):key==='rules'?sb.from(table).upsert(rows,{onConflict:'staff_id,effective_period'}):sb.from(table).insert(rows);
   const {error}=await req;if(error)throw error;
   // Confirmed write: refresh only the changed supplementary table, never re-read all Accounts.
   try{const refreshed=await timeLimit(getOptional(table),18000,'Record list refresh timed out.');if(refreshed.error)throw Error(refreshed.error);savedModel[key]=refreshed.rows;}
   catch(e){if(root===savedRoot&&model===savedModel){dataReady=false;flash('Saved successfully, but the list could not refresh. Do not save again; click Refresh data. '+(e.message||e));}return;}
  }
  if(opened&&root===savedRoot&&model===savedModel&&allowed()){content();flash('Saved in '+(DEMO?'demo only':'Financial Reports')+'.');}
 }finally{busy=false}
}
function flash(s){const el=$f('sf-msg');if(el)el.textContent=s}
const action=fn=>async e=>{try{await fn(e)}catch(err){flash(err.message||String(err))}};
function bind(){
 root.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;content()});
 $f('sf-apply').onclick=()=>{const f=$f('sf-from').value.trim(),t=$f('sf-to').value.trim();if(!date(f)||!date(t)||f>t||t>now()){flash('Use valid BS dates, from ≤ to ≤ today.');return;}from=f;to=t;content()};
 $f('sf-refresh').onclick=action(async()=>{if(loading||busy)return;flash('Refreshing…');if(await load()){content();flash('Data refreshed.');}});
 $f('sf-print').onclick=()=>{if(!dataReady)return flash('Refresh verified data before printing.');if(tab==='tax'&&!$f('sf-est-result').querySelector('table'))return flash('Calculate the estimate before printing.');window.print();};
 $f('sf-csv').onclick=()=>{if(!dataReady)return flash('Refresh verified data before exporting.');if(tab==='payroll')return $f('sf-tax-export').click();if(tab==='ledger')return $f('sf-ledger-export').click();if(tab==='mapping')return flash('Use Ledger or the statement tabs to export reports.');const rows=[...root.querySelectorAll('#sf-view table tr')].map(r=>[...r.querySelectorAll('th,td')].map(x=>x.textContent));if(rows.length)csv('Financial_'+tab+'_'+from+'_'+to,rows[0],['trial','profit','balance'].includes(tab)?[...rows.slice(1),[],['DRAFT — verify opening balances, classification, accruals and manual adjustments before use'],...root.querySelectorAll('#sf-view .sf-note p')].map(x=>Array.isArray(x)?x:[x.textContent]):rows.slice(1));else flash('No table to export.')};
 if(tab==='payroll'){
  $f('sf-rule-load').onclick=()=>{const x=$f('sf-payMonth').value.trim();if(!period(x))return flash('Use YYYY-MM.');payMonth=x;content()};
  $f('sf-rule-default').onclick=()=>root.querySelectorAll('.sf-rule').forEach(x=>x.value=pan(x.dataset.pan)?'on':'off');
  $f('sf-rule-save').onclick=action(async()=>{
   if($f('sf-payMonth').value.trim()!==payMonth)throw Error('Click View month before saving.');
   const changed=[...root.querySelectorAll('.sf-rule')].filter(x=>x.value&&(x.value!==x.dataset.initial||x.closest('tr').querySelector('.sf-sync-pan')?.checked));
   if(!changed.length)throw Error('No classification changes to save.');
   const name=x=>x.closest('tr').cells[0].textContent;
   const invalid=changed.filter(x=>x.value==='on'&&!pan(x.dataset.pan));
   if(invalid.length)throw Error('Valid PAN required for ON: '+invalid.map(name).join(', '));
   const summary=changed.map(x=>name(x)+' — '+x.value.toUpperCase()).join('\n');
   if(!confirm('Save changes from '+payMonth+'? Later rules still take precedence.\n'+summary))return;
   const rows=changed.map(x=>({staff_id:x.dataset.staff,effective_period:payMonth,enabled:x.value==='on',pan_number:String(x.dataset.pan||'').trim(),updated_at:new Date().toISOString(),...(DEMO?{}:{updated_by:user})}));
   await save('sa_fin_etds_rules_v1',rows);
  });
  root.querySelectorAll('[data-sf-group]').forEach(btn=>btn.onclick=()=>{
   selectedReport=btn.dataset.sfGroup;
   root.querySelectorAll('[data-sf-group]').forEach(b=>{const on=b.dataset.sfGroup===selectedReport;b.classList.toggle('sf-primary',on);b.setAttribute('aria-pressed',String(on))});
   $f('sf-sheet').outerHTML=taxSheet();
   $f('sf-tax-print').textContent='Print '+taxGroups[selectedReport];
   $f('sf-tax-export').textContent='Excel / CSV · '+taxGroups[selectedReport];
  });
  $f('sf-tax-print').onclick=()=>$f('sf-print').click();
  $f('sf-tax-export').onclick=()=>{
   if(!dataReady)return flash('Refresh verified data before exporting.');
   const {headers,data,totals}=taxMatrix();
   if(!data.length)return flash('No employee records for this group.');
   csv('Salary_TDS_'+selectedReport.toUpperCase()+'_'+from+'_'+to,headers,[...data,totals]);
  };
  $f('sf-deposit').onsubmit=action(async e=>{e.preventDefault();const f=new FormData(e.target),p=String(f.get('period')).trim(),d=String(f.get('date')).trim(),amount=C(f.get('amount')),voucher=String(f.get('voucher')).trim();if(!period(p)||!date(d)||d>now()||amount<=0||!voucher)throw Error('Check month, deposit date, amount and voucher.');if(!confirm('Record this actual tax deposit? No accounting transaction will be posted.'))return;await save('sa_fin_tax_deposits_v1',[{salary_period:p,tax_group:f.get('group'),deposit_date:d,amount,voucher_no:voucher,note:String(f.get('note')||'').trim(),...(DEMO?{}:{created_by:user})}])});
 }
 if(tab==='mapping'){
  const record=(kind,scope,key,allocation,signature='')=>({source_kind:kind,scope,source_key:key,allocation,source_signature:signature,updated_at:new Date().toISOString(),...(DEMO?{}:{updated_by:user})});
  const groups=[...root.querySelectorAll('.sf-map-group')],dirty=()=>groups.some(g=>g.value!==g.dataset.old);
  function markers(cls,allId,filterId,countId,head){
   const all=$f(allId),filter=$f(filterId),boxes=[...root.querySelectorAll(cls)];
   const visible=()=>boxes.filter(b=>!b.disabled&&!b.closest('tr').hidden);
   const marked=()=>visible().filter(b=>b.checked);
   function update(){
    const n=marked().length;all.checked=n>0&&n===visible().length;all.indeterminate=n>0&&!all.checked;
    for(const b of boxes)b.closest('tr').classList.toggle('sf-picked',b.checked);
    $f(countId).textContent=n+' marked'+(head?' · '+groups.filter(g=>g.value!==g.dataset.old).length+' changed':'');
   }
   all.onchange=()=>{visible().forEach(b=>b.checked=all.checked);update()};
   boxes.forEach(b=>{
    b.onchange=update;
    b.closest('tr').onclick=e=>{if(!b.disabled&&!e.target.closest('input,select,button,label,option,a'))b.click()};
   });
   filter.onchange=()=>{for(const b of boxes){const tr=b.closest('tr');tr.hidden=!!filter.value&&filter.value!==(head?tr.querySelector('select').dataset.kind:tr.dataset.head);b.checked=false}update()};
   update();return {marked,update,clear(){boxes.forEach(b=>b.checked=false);update()}};
  }
  const heads=markers('.sf-tick','sf-all','sf-kind','sf-mark-count',true),receipts=markers('.sf-one','sf-one-all','sf-one-head','sf-one-count',false);
  groups.forEach(g=>g.onchange=heads.update);
  $f('sf-fill').onclick=()=>{
   const value=$f('sf-target').value,marked=heads.marked();
   if(!marked.length||!mapAllowed(value))return alert('Mark headings and choose an account first.');
   for(const b of marked)b.closest('tr').querySelector('select').value=value;
   heads.update();flash('Preview only. Save changed mappings to confirm.');
  };
  $f('sf-undo').onclick=()=>{groups.forEach(g=>g.value=g.dataset.old);$f('sf-target').value='';heads.clear()};
  $f('sf-one-save').onclick=action(async()=>{
   if(dirty()||heads.marked().length)return alert('Save or reset heading changes first.');
   const code=$f('sf-one-code').value,sources=model.sources.filter(x=>x.date>=OPENING&&x.date<=to),picked=receipts.marked().map(b=>sources[Number(b.value)]);
   if((!mapAllowed(code)&&code!=='follow')||!picked.length)return alert('Mark transactions and choose an account first.');
   if(code==='follow'){
    const pending=picked.filter(x=>!sourceAllocation(x,model.maps.filter(m=>m.scope==='group')).alloc);
    if(pending.length)return alert('Save the heading account first for: '+pending.map(x=>x.head).join(', '));
    const affected=picked.filter(x=>model.maps.some(m=>m.scope==='transaction'&&m.source_kind===x.kind&&m.source_key===x.key&&!followsHeading(m,x)));
    if(!affected.length)return alert('These transactions already follow the heading.');
    if(!confirm('Replace '+affected.length+' individual rules with the saved heading rules? Future heading changes will apply.'))return;
    return save('sa_fin_auto_map_v1',affected.map(x=>record(x.kind,'transaction',x.key,[{follow_group:true}],x.signature)));
   }
   if(!confirm('Assign '+picked.length+' transactions totalling '+M(S(picked,x=>x.amount))+' to '+code+' — '+A[code].name+'? These individual rules override future heading changes.'))return;
   await save('sa_fin_auto_map_v1',picked.map(x=>record(x.kind,'transaction',x.key,[{account_code:code,amount:x.amount}],x.signature)));
  });
  $f('sf-quick-save').onclick=()=>{
   if(!heads.marked().length||!mapAllowed($f('sf-target').value))return alert('Tick headings and choose the account above.');
   $f('sf-map-save').click();
  };
  $f('sf-map-save').onclick=action(async()=>{
   const target=$f('sf-target').value,marked=heads.marked();
   if(marked.length&&mapAllowed(target))for(const b of marked)b.closest('tr').querySelector('select').value=target;
   if(marked.length&&!target&&marked.some(b=>{const g=b.closest('tr').querySelector('select');return g.value===g.dataset.old}))return alert('Choose an account for the marked headings first.');
   heads.update();
   const rows=[...root.querySelectorAll('.sf-map-group')].filter(x=>x.value!==x.dataset.old).map(x=>record(x.dataset.kind,'group',x.dataset.key,x.value?[{account_code:x.value}]:[]));

   if(receipts.marked().length)return alert('Unmark individual transactions first.');
   if(!rows.length)return alert('No changed mappings.');
   if(!confirm('Save these heading changes for past and future records? Individual overrides stay unchanged.\n'+rows.map(r=>r.source_key+' → '+(r.allocation[0]?.account_code||'Unclassified')).join('\n')))return;
   await save('sa_fin_auto_map_v1',rows);
  });
  $f('sf-tx').onchange=e=>{if(dirty()||heads.marked().length||receipts.marked().length){e.target.value=selectedTx;return alert('Save or reset pending selections first.')}selectedTx=e.target.value;content()};
  const x=model.sources.find(x=>JSON.stringify([x.kind,x.key])===selectedTx&&x.date>=OPENING&&x.date<=to);
  if(x){
   const store=async a=>{
    if(dirty()||heads.marked().length||receipts.marked().length)return alert('Save or clear marked rows first.');
    return save('sa_fin_auto_map_v1',[record(x.kind,'transaction',x.key,a,x.signature)]);
   };
   $f('sf-split-save').onclick=action(async()=>{
    const fields=[...root.querySelectorAll('.sf-split-account')],amounts=[...root.querySelectorAll('.sf-split-amount')];
    const raw=fields.map((el,i)=>({account_code:el.value,amount:amounts[i].value})).filter(a=>a.account_code||a.amount);
    const a=validAllocation(raw,x.amount,false);if(!a)throw Error('Choose valid accounts and amounts totalling '+M(x.amount)+'.');
    if(confirm('Save allocation for '+x.ref+'?'))await store(a);
   });
   $f('sf-split-clear').onclick=action(async()=>{if(confirm('Mark this transaction unclassified?'))await store([])});
   $f('sf-split-group').onclick=action(async()=>{
    const g=model.maps.find(r=>r.scope==='group'&&r.source_kind===x.kind&&r.source_key===x.group),a=validAllocation(g?.allocation,x.amount,true);
    if(!a)throw Error('Confirm a group mapping first.');if(confirm('Replace the individual allocation for '+x.ref+' with the heading rule? Future heading changes will also apply.'))await store([{follow_group:true}]);
   });
  }
 }
 if(tab==='ledger'){
  $f('sf-ledger-export').onclick=()=>{if(!dataReady)return flash('Refresh verified data before exporting.');csv('Automatic_Ledger_'+to,['Date BS','Reference','Source','Debit','Credit','Amount','Memo'],ledger().rows.map(r=>[r.nepali_date,r.reference_no,r.origin,A[r.debit_account]?.name,A[r.credit_account]?.name,r.amount,r.memo]).concat([[],['DRAFT — opening equity provisional; verify classifications and adjustments before audit or filing']]));};
  $f('sf-journal').onsubmit=action(async e=>{e.preventDefault();const f=new FormData(e.target),d=String(f.get('date')).trim(),debit=f.get('debit'),credit=f.get('credit'),amount=C(f.get('amount')),ref=String(f.get('ref')).trim();if(!date(d)||d<OPENING||d>now()||debit===credit||!AC.some(x=>x[0]===debit)||!AC.some(x=>x[0]===credit)||amount<=0||!ref||!f.get('verified')||!String(f.get('memo')||'').trim())throw Error('Valid date, distinct debit/credit, positive amount and reference required.');if(!confirm('Post this verified adjustment only? Do not duplicate an imported opening balance, receipt, expense or transfer. Existing Accounts entries are unchanged.'))return;await save('sa_fin_journal_v1',[{nepali_date:d,debit_account:debit,credit_account:credit,amount,reference_no:ref,memo:String(f.get('memo')||'').trim(),...(DEMO?{}:{created_by:user})}])});
 }
 if(tab==='tax')$f('sf-est-calc').onclick=()=>{const i=$f('sf-est-income'),r=$f('sf-est-rate'),c=$f('sf-est-credit');if(!i.value||!r.value||N(i.value)<0||N(r.value)<0||N(r.value)>100||N(c.value)<0)return flash('Enter verified annual taxable income and rate.');const tax=C(N(i.value)*N(r.value)/100);$f('sf-est-result').innerHTML=fmtTable(['Estimate','Amount'],[['Annual estimated tax',M(tax)],['First instalment target (40%, if applicable)',M(tax*.4)],['First instalment less eligible prior payments',M(Math.max(0,tax*.4-N(c.value)))],['Estimated remaining annual tax',M(Math.max(0,tax-N(c.value)))]])};
}
const css=`
#sf-root input:is(.sf-tick,.sf-one,#sf-all,#sf-one-all){appearance:auto!important;-webkit-appearance:checkbox!important;display:inline-block!important;opacity:1!important;position:static!important;visibility:visible!important;pointer-events:auto!important;min-width:24px!important;width:24px!important;height:24px!important;padding:0!important;margin:3px;accent-color:#1269bb;cursor:pointer;vertical-align:middle}
#sf-root tr:has(.sf-tick),#sf-root tr:has(.sf-one:enabled){cursor:pointer}
#sf-root tr:has(.sf-one:disabled){background:#f0f2f4}
#sf-root tr.sf-picked td:first-child{box-shadow:inset 4px 0 #1269bb}
#sf-root .sf-bulk summary{padding:10px}

#sf-root tr[hidden]{display:none!important}#sf-root .sf-picked td{background:#e1f0ff}
#sf-root .sf-bulk{padding:15px;background:white;border-radius:10px;margin-top:18px}
#sf-root .sf-bulk summary{cursor:pointer;font-weight:700;color:#125b99}

#sf-root #sf-sheet{background:white;padding:16px;border-radius:12px}
#sf-root #sf-sheet .sf-paperhead{text-align:center;font-size:16px;line-height:1.55}
#sf-root #sf-sheet .sf-paperhead strong{font-size:20px}
#sf-root #sf-sheet .sf-foot{font-size:12px;color:#435569}
#sf-root #sf-sheet th:nth-child(n+3),#sf-root #sf-sheet td:nth-child(n+3){text-align:right;font-variant-numeric:tabular-nums}
#sf-root #sf-sheet td{white-space:nowrap}
#sf-root #sf-sheet tbody tr:last-child td,#sf-root #sf-sheet td:last-child{font-weight:bold;background:#edf5ff}

#sf-root{position:fixed;inset:0;z-index:99999;background:#edf3fa;color:#162b42;overflow:auto;font:14px system-ui,Arial;padding:22px;box-sizing:border-box}#sf-root *{box-sizing:border-box}#sf-root .sf-shell{max-width:1350px;margin:auto}#sf-root .sf-head{display:flex;justify-content:space-between;align-items:center;gap:12px;background:#0b294c;color:white;padding:18px 22px;border-radius:16px;margin-bottom:15px}#sf-root .sf-head h2{margin:0;font-size:23px}#sf-root .sf-head small{color:#bbd8fd}#sf-root button{cursor:pointer;border:1px solid #c7d6e6;background:white;color:#1e3d5d;border-radius:8px;padding:9px 12px;font-weight:700;white-space:normal}#sf-root .sf-primary,#sf-root .sf-tabs .active{background:#1269bb;color:#fff;border-color:#1269bb}#sf-root .sf-top,#sf-root .sf-tabs,#sf-root .sf-actions{display:flex;flex-wrap:wrap;align-items:flex-end;gap:9px;margin:12px 0}#sf-root label{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:650}#sf-root input,#sf-root select{background:#fff;border:1px solid #becddc;border-radius:7px;padding:9px;color:#162b42;max-width:100%;min-width:85px;font:inherit}#sf-root .sf-period{color:#506477}#sf-root .sf-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin:14px 0}#sf-root .sf-card{background:white;padding:18px;border-radius:12px;border:1px solid #d8e3ed;box-shadow:0 3px 12px #0c335a0a;display:flex;flex-direction:column;gap:9px}#sf-root .sf-card strong{font-size:23px;color:#0c5697}#sf-root small,#sf-root .sf-card small{font-size:12px;color:#61768c}#sf-root h3{margin:22px 0 10px;font-size:17px;color:#0c3965}#sf-root .sf-scroll{overflow:auto;border:1px solid #d9e4ef;border-radius:10px;margin:12px 0;background:white}#sf-root table{border-collapse:collapse;width:100%;font-size:13px}#sf-root td,#sf-root th{padding:10px 12px;text-align:left;border-bottom:1px solid #e1e8f0;white-space:normal}#sf-root th{background:#e1edf8;color:#163f64;font-weight:700}#sf-root tr:last-child td{border-bottom:0}#sf-root .sf-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;align-items:end;background:white;padding:16px;border-radius:12px;border:1px solid #d8e3ed}#sf-root .sf-note,#sf-root .sf-warning{padding:12px;background:#fff7dc;border:1px solid #f0dda0;border-radius:8px;line-height:1.5;color:#795b13}#sf-root .sf-warning{background:#fff1f0;color:#912929;border-color:#e9b7b4}#sf-msg{min-height:20px;color:#125f8f;font-weight:700}#sf-root .sf-head button{color:#0b294c}#sf-nav{width:100%}@media(max-width:600px){#sf-root{padding:10px}#sf-root .sf-head{padding:14px}#sf-root .sf-grid{grid-template-columns:repeat(2,minmax(0,1fr))}#sf-root .sf-card{padding:12px}#sf-root .sf-card strong{font-size:17px}#sf-root .sf-top>label{flex:1;min-width:120px}}@media print{body.sf-printing>*:not(#sf-root){display:none!important}body.sf-printing #sf-root,body.sf-printing #sf-root *{visibility:visible!important}#sf-root{position:static;padding:0;background:white;overflow:visible;color:black}#sf-root button,#sf-root .sf-top,#sf-root .sf-tabs,#sf-root form,#sf-root .sf-actions,#sf-msg{display:none!important}#sf-root .sf-head{background:white;color:black;padding:0}#sf-root .sf-head small{color:#444}#sf-root .sf-scroll{overflow:visible}#sf-root table{font-size:10px}#sf-root .sf-card{break-inside:avoid;box-shadow:none}}`;
function close(){++loadEpoch;loading=false;dataReady=false;opened=false;root?.remove();root=null;document.body.classList.remove('sf-printing');model=null;}
async function open(){if(opened||!allowed())return;opened=true;tab='overview';to=now();from=fyStart(to);payMonth=from.slice(0,7);root=document.createElement('div');root.id='sf-root';root.innerHTML='<div class="sf-shell"><header class="sf-head"><div><h2>St. Augustine · Financial Reports</h2><small>Accountant only'+(DEMO?' — LOCAL DEMO':'')+'</small></div><button id="sf-close">Back to Accounts</button></header><div id="sf-msg">Loading…</div><main id="sf-body"></main></div>';document.body.append(root);document.body.classList.add('sf-printing');$f('sf-close').onclick=close;await initialLoad();}
async function initialLoad(){
 if(loading||!opened||!root)return;
 const activeRoot=root;root.querySelector('#sf-body').innerHTML='<p class="sf-note">Fetching authorized records. You can return to Accounts while the report loads.</p>';
 try{if(await load()){content();flash('Ready.');}}
 catch(e){if(opened&&root===activeRoot){flash(e.message||String(e));root.querySelector('#sf-body').innerHTML='<p class="sf-warning">Report not loaded. No records were changed.</p><button id="sf-retry" class="sf-primary">Retry loading</button>';$f('sf-retry').onclick=initialLoad;}}
}
function attach(){if(DEMO)return;const side=$f('sideNav');if(!side||!allowed()||$f('sf-nav'))return;const b=document.createElement('button');b.className='nav-btn';b.id='sf-nav';b.innerHTML='<span class="nav-icon">▤</span>Financial Reports';b.onclick=open;side.appendChild(b);}
const style=document.createElement('style');style.textContent=css;document.head.append(style);
window.SAFinancialReports={open,close};
if(DEMO){open()}else{const nav=$f('sideNav');if(nav)new MutationObserver(attach).observe(nav,{childList:true});const view=$f('appView');if(view)new MutationObserver(()=>{if(view.classList.contains('hidden')||!allowed())close();else attach()}).observe(view,{attributes:true,attributeFilter:['class']});attach();}
})();
