/* SA Financial Reports V1.1 — aligned Payroll tax calculation and resilient loading. Never writes existing Accounts or Payroll tables. */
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
const storedPayrollTax=r=>roundPayrollTax(r.taxAmount);
const taxMismatch=rows=>rows.map(r=>({r,saved:storedPayrollTax(r),calculated:payrollTax(r)})).filter(x=>x.saved!==x.calculated);
const AC=[
 ['100','Cash','asset'],['110','Bank balances','asset'],['120','Student fee receivable','asset'],['130','Staff advance','asset'],['140','Other receivable','asset'],['150','Fixed assets','asset'],['160','Accumulated depreciation','asset'],['170','Other assets','asset'],
 ['200','Salary payable','liability'],['210','TDS payable','liability'],['220','SSF and other deductions payable','liability'],['230','Trade creditors','liability'],['240','Student fee advance','liability'],['250','Loans and other liabilities','liability'],
 ['300','Capital / equity','equity'],['310','Retained earnings','equity'],['400','Student fee income','income'],['410','Other income','income'],['420','Interest / investment income','income'],
 ['500','Salary expense','expense'],['510','Rent','expense'],['520','Utilities','expense'],['530','Teaching materials','expense'],['540','Transport','expense'],['550','Administrative expense','expense'],['560','Depreciation','expense'],['570','Finance costs','expense'],['580','Other operating expenses','expense']
];
const A=Object.fromEntries(AC.map(([id,name,type])=>[id,{name,type}]));
let model, root, opened=false, busy=false, tab='overview', from='',to='',payMonth='', selectedReport='on', user=null, demoStore={rules:[],deposits:[],journal:[
 {id:'j1',nepali_date:'2083-04-15',debit_account:'110',credit_account:'400',amount:450000,reference_no:'DEMO-1',memo:'Fee receipts'},
 {id:'j2',nepali_date:'2083-08-15',debit_account:'100',credit_account:'400',amount:300000,reference_no:'DEMO-2',memo:'Fee receipts'},
 {id:'j3',nepali_date:'2083-08-20',debit_account:'110',credit_account:'410',amount:50000,reference_no:'DEMO-3',memo:'Other receipts'},
 {id:'j4',nepali_date:'2083-08-12',debit_account:'500',credit_account:'100',amount:120000,reference_no:'DEMO-4',memo:'Salary expense'},
 {id:'j5',nepali_date:'2083-05-09',debit_account:'510',credit_account:'110',amount:80000,reference_no:'DEMO-5',memo:'Rent expense'},
 {id:'j6',nepali_date:'2083-09-07',debit_account:'120',credit_account:'400',amount:95000,reference_no:'DEMO-6',memo:'Accrued fee receivable'}
 ]};
const allowed=()=>DEMO||(typeof isAccountant==='function'&&isAccountant()&&session?.authUserId);
const now=()=>DEMO?'2083-09-07':workingDate();
const fyStart=d=>{const y=Number(d.slice(0,4))-(Number(d.slice(5,7))<4?1:0);return y+'-04-01'};
const FY=d=>fyStart(d).slice(0,4)+'/'+String(Number(fyStart(d).slice(0,4))+1).slice(-2);
const inRange=d=>date(d)&&d>=from&&d<=to;
function fmtTable(head,rows){return '<div class="sf-scroll"><table><thead><tr>'+head.map(x=>'<th>'+E(x)+'</th>').join('')+'</tr></thead><tbody>'+ (rows.length?rows.map(r=>'<tr>'+r.map(x=>'<td>'+E(x)+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="'+head.length+'">No records.</td></tr>')+'</tbody></table></div>'}
function card(label,value,note='',cls=''){return '<div class="sf-card '+cls+'"><span>'+E(label)+'</span><strong>'+E(M(value))+'</strong><small>'+E(note)+'</small></div>'}
function csv(title,head,rows){if(window.XLSX?.utils&&window.XLSX?.writeFile){const wb=XLSX.utils.book_new();const ws=XLSX.utils.aoa_to_sheet([head,...rows]);XLSX.utils.book_append_sheet(wb,ws,'Report');XLSX.writeFile(wb,title+'.xlsx');return;}const safe=v=>{let s=String(v??'');if(typeof v==='string'&&/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};const blob=new Blob(['\ufeff'+[head,...rows].map(r=>r.map(safe).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=title+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
async function readAll(table,columns='*',id='id',query=x=>x){
 const result=[]; for(let start=0;;start+=500){let q=query(sb.from(table).select(columns)).order(id);if(table.includes('rules'))q=q.order('effective_period');const {data,error}=await q.range(start,start+499);if(error)throw error;result.push(...(data||[]));if(!data||data.length<500)break;} return result;
}
async function auth(){if(!allowed())throw Error('Accountant login required.');if(DEMO)return;const {data:{user:u},error}=await sb.auth.getUser();if(error||!u)throw Error('Sign in again.');const p=await sb.from('app_users').select('role,active').eq('auth_user_id',u.id).single();if(p.error||p.data?.role!=='accountant'||!p.data.active)throw Error('Accountant access required.');user=u.id;}
async function getOptional(table){try{return {rows:await readAll(table,'*',table.includes('rules')?'staff_id':'id'),error:''}}catch(e){return {rows:[],error:String(e.message||e)}}}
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
  return {fees:[{date:'2083-04-15',amount:450000},{date:'2083-08-15',amount:300000}],other:[{date:'2083-08-20',amount:50000,head:'Other Income'}],expenses:[{date:'2083-08-12',amount:120000,head:'Salary'},{date:'2083-05-09',amount:80000,head:'Rent'}],payroll,staff:p,advances:[],balances:()=>({cash:180000,banks:[['Sample Bank',420000]],due:95000}),rules:demoStore.rules,deposits:demoStore.deposits,journal:demoStore.journal,sqlError:'',payError:''};
 }
 // Existing Accounts data is refreshed via its existing authorized read path.
 // No existing accounting or payroll row is modified.
 status('Loading Accounts, Payroll and tax records…');
 const supplemental=Promise.all([sb.from('payroll_app_state').select('state_json').limit(2),getOptional('sa_fin_etds_rules_v1'),getOptional('sa_fin_tax_deposits_v1'),getOptional('sa_fin_journal_v1'),...['fee_receipts','quick_receipts','expenses','bank_transactions'].map(t=>sb.from(t).select('*',{count:'exact',head:true}).eq('status','active'))]);
 const [,results]=await Promise.all([accountRead(),supplemental]);
 if(!allowed())throw Error('Session changed.');
 status('Checking transaction counts and calculating reports…');
 const active=r=>!['void','voided','deleted','cancelled'].includes(String(r.status||'active').toLowerCase());
 const fees=(db.receipts||[]).filter(active).map(r=>({date:r.date,amount:typeof f10ReceiptTotal==='function'?f10ReceiptTotal(r):N(r.paid)}));
 const other=(db.quickReceipts||[]).filter(active).map(r=>({date:r.date,amount:N(r.amount),head:r.title}));
 const expenses=(db.expenses||[]).filter(active).map(r=>({date:r.date,amount:N(r.amount),head:r.head}));
 const [pay,rule,dep,journal,...counts]=results;
 const loaded=[fees.length,other.length,expenses.length,(db.bankTransactions||[]).filter(active).length];
 if(counts.some((x,i)=>x.error||x.count!==loaded[i])) throw Error('Existing Accounts data count does not match the active online transactions. Refresh/reconcile before generating financial reports.');
 const p=pay.data?.length===1?pay.data[0].state_json:null;
 const payError=pay.error?.message||(!p||!Array.isArray(p.payroll)||!Array.isArray(p.staff)?'Payroll state unavailable or ambiguous.':'');
 return {fees,other,expenses,payroll:!payError?p.payroll:[],staff:!payError?p.staff:[],advances:!payError?(p.advances||[]):[],payError,rules:rule.rows,deposits:dep.rows,journal:journal.rows,sqlError:[rule.error,dep.error,journal.error].filter(Boolean).join(' | '),balances:d=>{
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
function totals(){
 const fee=S(model.fees.filter(x=>inRange(x.date)),x=>x.amount),other=S(model.other.filter(x=>inRange(x.date)),x=>x.amount),expense=S(model.expenses.filter(x=>inRange(x.date)),x=>x.amount),bal=model.balances(to);
 const p=payRows(),provided=p.filter(r=>r.provided&&(!withholdingDate(r)||withholdingDate(r)<=to)),tax=S(provided,payrollTax);
 const deposited=S(model.deposits.filter(x=>x.salary_period>=from.slice(0,7)&&x.salary_period<=to.slice(0,7)&&x.deposit_date<=to),x=>x.amount);
 return {fee,other,expense,bal,provided,tax,deposited,unpaid:S(p.filter(r=>!r.provided||withholdingDate(r)>to),r=>Math.max(0,net(r)))};
}
function ledger(){
 const rows=postedRows(),accounts=AC.map(([id,name,type])=>{const debit=S(rows.filter(r=>r.debit_account===id),r=>r.amount),credit=S(rows.filter(r=>r.credit_account===id),r=>r.amount),pd=S(rows.filter(r=>r.debit_account===id&&r.nepali_date>=from),r=>r.amount),pc=S(rows.filter(r=>r.credit_account===id&&r.nepali_date>=from),r=>r.amount);return{id,name,type,debit,credit,balance:C(debit-credit),period:C(pd-pc)}});
 const income=S(accounts.filter(a=>a.type==='income'),a=>-a.period),expense=S(accounts.filter(a=>a.type==='expense'),a=>a.period);
 const assets=S(accounts.filter(a=>a.type==='asset'),a=>a.balance),liabilities=S(accounts.filter(a=>a.type==='liability'),a=>-a.balance),equity=S(accounts.filter(a=>a.type==='equity'),a=>-a.balance),accumulated=S(accounts.filter(a=>a.type==='income'||a.type==='expense'),a=>-a.balance);
 return {rows,accounts,income,expense,assets,liabilities,equity,accumulated};
}
function overview(){
 const t=totals(),l=ledger(),bank=S(t.bal.banks,x=>x[1]);
 return '<div class="sf-grid">'+card('Total collections',t.fee+t.other,'Fee receipts + other receipts; cash basis')+card('Recorded expenses',t.expense,'Expense register only')+card('Cash & bank balance',t.bal.cash+bank,'Closing balance as shown by Accounts')+card('Student fee receivable',t.bal.due,'Current unpaid fees through cutoff month, not historical')+card('Salary payable',model.payError?null:t.unpaid,'Selected payroll periods; unpaid / later-paid (net)')+card('Salary TDS (Payroll calculation)',model.payError?null:t.tax,'Matches Payroll auto/manual calculation for selected months')+card('Salary TDS deposit recorded',t.deposited,'Supplementary voucher register')+card('Salary TDS payable — estimate',model.payError||model.sqlError?null:t.tax-t.deposited,'Period tax less recorded deposits; reconcile opening dues')+'</div><h3>Collection and expenditure</h3>'+fmtTable(['Particulars','Amount'],[['Fee collection',M(t.fee)],['Other receipts',M(t.other)],['Total receipts',M(t.fee+t.other)],['Recorded expenses',M(t.expense)],['Cash-basis surplus / deficit',M(t.fee+t.other-t.expense)],['Cash closing',M(t.bal.cash)],...t.bal.banks.map(x=>[x[0],M(x[1])])])+'<p class="sf-note">Receipts minus cash expenses is not accrual profit. Payroll is not added to expenses a second time. Use the Ledger tabs for formal reports. '+E(l.rows.length+' journal entries present through cutoff.')+'</p>';
}
function payrollView(){
 const configured=model.rules.filter(r=>r.effective_period<=payMonth);
 const people=new Map(model.staff.map(s=>[String(s.id),s]));
 model.payroll.filter(r=>r.period===payMonth).forEach(r=>{if(!people.has(String(r.staffId)))people.set(String(r.staffId),{id:r.staffId,name:r.staffName,pan:''})});
 const pr=model.payroll.filter(r=>r.period===payMonth&&r.provided);
 const rows=[...people.values()].map(s=>{const rule=configured.filter(r=>String(r.staff_id)===String(s.id)).sort((a,b)=>b.effective_period.localeCompare(a.effective_period))[0];const p=String(s.pan||'').trim();const amount=S(pr.filter(r=>String(r.staffId)===String(s.id)),payrollTax);return '<tr><td>'+E(s.name)+'</td><td>'+E(p||'Not registered')+'</td><td>'+E(M(amount))+'</td><td><select class="sf-rule" data-staff="'+E(s.id)+'" data-pan="'+E(p)+'"><option value="">Unclassified</option><option value="on" '+(rule?.enabled?'selected':'')+(!pan(p)?' disabled':'')+'>ON</option><option value="off" '+(rule&&!rule.enabled?'selected':'')+'>OFF</option></select></td></tr>'}).join('');
 const reportRows=payRows().filter(r=>r.provided&&(!withholdingDate(r)||withholdingDate(r)<=to)).map(r=>({...r,...classify(r)})).filter(r=>r.group===selectedReport);
 const headers=['Salary month','Payment date','Employee','PAN','TDS amount'];const data=reportRows.map(r=>[r.period,r.paymentDate||'Missing',r.name,r.pan||'Not registered',payrollTax(r)]);
 const eligible=payRows().filter(r=>r.provided&&(!withholdingDate(r)||withholdingDate(r)<=to));
 const pending=S(eligible.filter(r=>classify(r).group==='pending'),payrollTax);
 const reconciliation=['on','off'].map(g=>{const tax=S(eligible.filter(r=>classify(r).group===g),payrollTax);const paid=S(model.deposits.filter(d=>d.tax_group===g&&d.salary_period>=from.slice(0,7)&&d.salary_period<=to.slice(0,7)&&d.deposit_date<=to),d=>d.amount);return [g.toUpperCase(),M(tax),M(paid),M(tax-paid)]});
 const mismatches=taxMismatch(eligible);
 const taxAudit=mismatches.length?'<h3>Payroll tax reconciliation</h3><p class="sf-note">Saved tax differs from the current Payroll calculation in '+mismatches.length+' provided records. Financial Reports uses the same calculation as Payroll; original saved amounts remain unchanged. Verify against the actual withholding before filing.</p>'+fmtTable(['Salary period','Employee','Saved tax','Payroll tax','Saved − Payroll'],mismatches.map(x=>[x.r.period,x.r.staffName,M(x.saved),M(x.calculated),M(x.saved-x.calculated)])):'<p class="sf-note">Saved tax and Payroll calculation match all provided records in this period.</p>';
 const reconHTML=fmtTable(['Group','Tax recorded','Deposits recorded','Difference'],reconciliation);
 return '<p class="sf-note">Set ON/OFF effective from a selected Nepali month. Saving does not change salary, tax deduction or Payroll data. Earlier months are unchanged unless you explicitly select and save an earlier month. PAN is required for ON.</p><div class="sf-actions"><label>Effective period (BS) <input id="sf-payMonth" value="'+E(payMonth)+'" placeholder="2083-04"></label><button id="sf-rule-load">View month</button><button id="sf-rule-default">Suggest ON with valid PAN / OFF otherwise</button><button class="sf-primary" id="sf-rule-save">Save classification</button></div><div class="sf-scroll"><table><thead><tr><th>Staff</th><th>Current PAN</th><th>Recorded tax</th><th>e-TDS</th></tr></thead><tbody>'+rows+'</tbody></table></div><h3>Salary tax reports · '+E(from)+' to '+E(to)+'</h3><div class="sf-actions"><label>Report <select id="sf-tax-group"><option value="on" '+(selectedReport==='on'?'selected':'')+'>e-TDS ON</option><option value="off" '+(selectedReport==='off'?'selected':'')+'>e-TDS OFF</option><option value="pending" '+(selectedReport==='pending'?'selected':'')+'>Unclassified</option></select></label><button id="sf-tax-export">Excel / CSV</button></div>'+fmtTable(headers,[...data.map(r=>[...r.slice(0,4),M(r[4])]),['TOTAL','','','',M(S(data,r=>r[4]))]])+'<p class="sf-note">Unclassified salary tax in range: '+E(M(pending))+' — review before filing. This report is by salary period. Verify the actual payment month for statutory e-TDS filing. This is a working report, not an IRD submission.</p><h3>TDS reconciliation</h3>'+reconHTML+taxAudit+'<h3>Record tax deposit / voucher</h3><form id="sf-deposit" class="sf-fields"><label>Salary period <input name="period" required value="'+E(payMonth)+'"></label><label>Group <select name="group"><option value="on">e-TDS ON</option><option value="off">e-TDS OFF</option></select></label><label>Deposit date BS <input name="date" required value="'+E(now())+'"></label><label>Amount <input name="amount" type="number" min=".01" step=".01" required></label><label>Revenue voucher no. <input name="voucher" required></label><label>Note <input name="note"></label><button class="sf-primary">Record verified deposit</button></form><p class="sf-note">A voucher record is a tax reconciliation reference only; it does not create an expense or bank transaction.</p>'+fmtTable(['Period','Group','Deposit date','Voucher','Amount'],model.deposits.map(x=>[x.salary_period,x.tax_group.toUpperCase(),x.deposit_date,x.voucher_no,M(x.amount)]));
}
function ledgerView(){const l=ledger();const options=AC.map(([id,name])=>'<option value="'+id+'">'+E(id+' — '+name)+'</option>').join('');return '<p class="sf-note">Supplementary double-entry ledger. Enter verified opening balances and classified transactions once. No auto-post from receipts or payroll: reconcile with the Accounts reports first. For a correction post an equal reversing entry with its reference.</p><form id="sf-journal" class="sf-fields"><label>Date BS <input name="date" value="'+E(now())+'" required></label><label>Debit account <select name="debit">'+options+'</select></label><label>Credit account <select name="credit">'+options+'</select></label><label>Amount <input name="amount" type="number" min=".01" step=".01" required></label><label>Voucher / reference <input name="ref" required></label><label>Memo <input name="memo"></label><button class="sf-primary">Post balanced entry</button></form>'+fmtTable(['Date','Reference','Debit','Credit','Amount','Memo'],l.rows.map(r=>[r.nepali_date,r.reference_no,A[r.debit_account]?.name,A[r.credit_account]?.name,M(r.amount),r.memo]))}
function formal(){
 const l=ledger(),a=l.accounts.filter(x=>x.debit||x.credit);
 const warning='<p class="sf-note">'+(l.rows.length?'Ledger-derived draft: completeness and opening balances must be verified before audit or tax filing.':'No journal entries posted. Formal report is not yet available; post verified opening balances and transactions in Ledger.')+'</p>';
 if(!l.rows.length&&tab!=='tax')return warning;
 if(tab==='trial'){let dr=S(a,x=>Math.max(0,x.balance)),cr=S(a,x=>Math.max(0,-x.balance));return warning+fmtTable(['Code','Account','Debit balance','Credit balance'],[...a.map(x=>[x.id,x.name,M(Math.max(0,x.balance)),M(Math.max(0,-x.balance))]),['','Total',M(dr),M(cr)]])+'<p>Difference: '+E(M(dr-cr))+'</p>'}
 if(tab==='profit'){return warning+fmtTable(['Account','Amount'],[...a.filter(x=>x.type==='income'&&x.period).map(x=>[x.name,M(-x.period)]),['Total income',M(l.income)],...a.filter(x=>x.type==='expense'&&x.period).map(x=>[x.name,M(x.period)]),['Total expenses',M(l.expense)],['Net profit / loss',M(l.income-l.expense)]])}
 if(tab==='balance'){return warning+fmtTable(['Account','Closing balance'],[...a.filter(x=>x.type==='asset').map(x=>[x.name,M(x.balance)]),['Total assets',M(l.assets)],...a.filter(x=>x.type==='liability').map(x=>[x.name,M(-x.balance)]),['Total liabilities',M(l.liabilities)],...a.filter(x=>x.type==='equity').map(x=>[x.name,M(-x.balance)]),['Unclosed cumulative surplus / loss',M(l.accumulated)],['Liabilities + equity',M(l.liabilities+l.equity+l.accumulated)],['Accounting equation difference',M(l.assets-l.liabilities-l.equity-l.accumulated)]])}
 return '<p class="sf-note">Estimate only. Use accountant/auditor-verified expected annual taxable income and the applicable entity tax rate. Ledger period profit is not automatically annual taxable income.</p>'+warning+'<div class="sf-grid">'+card('Ledger period profit',l.rows.length?l.income-l.expense:null)+'</div><div class="sf-fields"><label>Expected annual taxable income <input id="sf-est-income" type="number" min="0" step=".01"></label><label>Applicable tax rate (%) <input id="sf-est-rate" type="number" min="0" max="100" step=".01"></label><label>Credits / instalments already paid <input id="sf-est-credit" type="number" min="0" step=".01" value="0"></label><button id="sf-est-calc" class="sf-primary">Calculate estimate</button></div><div id="sf-est-result"></div>';
}
const tabs=[['overview','Financial summary'],['payroll','Payroll / e-TDS'],['ledger','Ledger'],['trial','Trial Balance'],['profit','Profit & Loss'],['balance','Balance Sheet'],['tax','Estimated Income Tax']];
function content(){
 if(!root||!opened||!allowed())return;
 const view=tab==='overview'?overview():tab==='payroll'?payrollView():tab==='ledger'?ledgerView():formal();
 root.querySelector('#sf-body').innerHTML='<div class="sf-top"><label>From BS <input id="sf-from" value="'+E(from)+'"></label><label>To BS <input id="sf-to" value="'+E(to)+'"></label><button id="sf-apply" class="sf-primary">Apply</button><button id="sf-refresh">Refresh data</button><button id="sf-print">Print / PDF</button><button id="sf-csv">Export Excel / CSV</button></div><p class="sf-period">Fiscal year '+E(FY(from))+' · '+E(from)+' — '+E(to)+' BS'+(DEMO?' · SAMPLE DATA':'')+'</p>'+ (model.sqlError?'<p class="sf-warning">Financial extension tables unavailable. Install SQL after reviewing local demo. New writes locked. '+E(model.sqlError)+'</p>':'')+(model.payError?'<p class="sf-warning">'+E(model.payError)+'</p>':'')+'<nav class="sf-tabs">'+tabs.map(([id,label])=>'<button data-tab="'+id+'" class="'+(id===tab?'active':'')+'">'+E(label)+'</button>').join('')+'</nav><div id="sf-view">'+view+'</div>';
 bind();
}
async function save(table,rows){
 if(busy)return;
 if(!dataReady||loading||!model||!allowed()||model.sqlError||model.payError&&table.includes('etds'))throw Error('Write locked; refresh verified data and login.');
 const savedRoot=root, savedModel=model, key=table.includes('rules')?'rules':table.includes('deposit')?'deposits':'journal';
 busy=true;flash('Saving…');
 try{
  await timeLimit(auth(),15000,'Session check timed out. No save was started.');
  if(root!==savedRoot||model!==savedModel||!opened||!allowed())throw Error('Report session changed; no save was started.');
  if(DEMO){
   if(key==='rules')for(const row of rows){demoStore.rules=demoStore.rules.filter(x=>!(x.staff_id===row.staff_id&&x.effective_period===row.effective_period));demoStore.rules.push(row)}
   else demoStore[key].push({...rows[0],id:typeof crypto.randomUUID==='function'?crypto.randomUUID():String(Date.now())});
   savedModel[key]=demoStore[key];
  }else{
   const req=key==='rules'?sb.from(table).upsert(rows,{onConflict:'staff_id,effective_period'}):sb.from(table).insert(rows);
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
 $f('sf-print').onclick=()=>{if(!dataReady)return flash('Refresh verified data before printing.');window.print();};
 $f('sf-csv').onclick=()=>{if(!dataReady)return flash('Refresh verified data before exporting.');const rows=[...root.querySelectorAll('#sf-view table tr')].map(r=>[...r.querySelectorAll('th,td')].map(x=>x.textContent));if(rows.length)csv('Financial_'+tab+'_'+from+'_'+to,rows[0],rows.slice(1));else flash('No table to export.')};
 if(tab==='payroll'){
  $f('sf-rule-load').onclick=()=>{const x=$f('sf-payMonth').value.trim();if(!period(x))return flash('Use YYYY-MM.');payMonth=x;content()};
  $f('sf-rule-default').onclick=()=>root.querySelectorAll('.sf-rule').forEach(x=>x.value=pan(x.dataset.pan)?'on':'off');
  $f('sf-rule-save').onclick=action(async()=>{if($f('sf-payMonth').value.trim()!==payMonth)throw Error('Click View month before saving.');const rows=[...root.querySelectorAll('.sf-rule')].filter(x=>x.value).map(x=>({staff_id:x.dataset.staff,effective_period:payMonth,enabled:x.value==='on',pan_number:String(x.dataset.pan||'').trim(),updated_at:new Date().toISOString(),...(DEMO?{}:{updated_by:user})}));if(!rows.length)throw Error('Choose at least one classification.');if(rows.some(x=>x.enabled&&!pan(x.pan_number)))throw Error('Valid PAN required for ON.');if(!confirm('Save classifications effective '+payMonth+'? Later existing rules still take precedence.'))return;await save('sa_fin_etds_rules_v1',rows)});
  $f('sf-tax-group').onchange=e=>{selectedReport=e.target.value;content()};
  $f('sf-tax-export').onclick=()=>{if(!dataReady)return flash('Refresh verified data before exporting.');const rows=payRows().filter(r=>r.provided&&(!withholdingDate(r)||withholdingDate(r)<=to)).map(r=>({...r,...classify(r)})).filter(r=>r.group===selectedReport).map(r=>[r.period,r.paymentDate||'',r.name,r.pan,payrollTax(r)]);csv('Salary_TDS_'+selectedReport+'_'+from+'_'+to,['Salary period','Payment date','Employee','PAN','TDS'],rows)};
  $f('sf-deposit').onsubmit=action(async e=>{e.preventDefault();const f=new FormData(e.target),p=String(f.get('period')).trim(),d=String(f.get('date')).trim(),amount=C(f.get('amount')),voucher=String(f.get('voucher')).trim();if(!period(p)||!date(d)||d>now()||amount<=0||!voucher)throw Error('Check month, deposit date, amount and voucher.');if(!confirm('Record this actual tax deposit? No accounting transaction will be posted.'))return;await save('sa_fin_tax_deposits_v1',[{salary_period:p,tax_group:f.get('group'),deposit_date:d,amount,voucher_no:voucher,note:String(f.get('note')||'').trim(),...(DEMO?{}:{created_by:user})}])});
 }
 if(tab==='ledger')$f('sf-journal').onsubmit=action(async e=>{e.preventDefault();const f=new FormData(e.target),d=String(f.get('date')).trim(),debit=f.get('debit'),credit=f.get('credit'),amount=C(f.get('amount')),ref=String(f.get('ref')).trim();if(!date(d)||d>now()||debit===credit||!A[debit]||!A[credit]||amount<=0||!ref)throw Error('Valid date, distinct debit/credit, positive amount and reference required.');if(!confirm('Post verified balanced entry to new ledger? Existing Accounts entries are unchanged.'))return;await save('sa_fin_journal_v1',[{nepali_date:d,debit_account:debit,credit_account:credit,amount,reference_no:ref,memo:String(f.get('memo')||'').trim(),...(DEMO?{}:{created_by:user})}])});
 if(tab==='tax')$f('sf-est-calc').onclick=()=>{const i=$f('sf-est-income'),r=$f('sf-est-rate'),c=$f('sf-est-credit');if(!i.value||!r.value||N(i.value)<0||N(r.value)<0||N(r.value)>100||N(c.value)<0)return flash('Enter verified annual taxable income and rate.');const tax=C(N(i.value)*N(r.value)/100);$f('sf-est-result').innerHTML=fmtTable(['Estimate','Amount'],[['Annual estimated tax',M(tax)],['First instalment target (40%, if applicable)',M(tax*.4)],['First instalment less eligible prior payments',M(Math.max(0,tax*.4-N(c.value)))],['Estimated remaining annual tax',M(Math.max(0,tax-N(c.value)))]])};
}
const css=`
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
