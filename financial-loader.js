// Stable Accounts bridge. All report code lives in financial.html.
(()=>{
 const url=new URL('financial.html',document.currentScript.src);
 async function start(){
  const id='financial-loader-error';
  document.getElementById(id)?.remove();
  try{
   if(url.origin!==location.origin||location.protocol==='file:')throw Error('Open the hosted Accounts page.');
   const res=await fetch(url,{cache:'no-store',mode:'same-origin',redirect:'error'});
   if(!res.ok)throw Error('HTTP '+res.status);
   const doc=new DOMParser().parseFromString(await res.text(),'text/html');
   const source=doc.querySelector('script#accounts-financial');
   if(!source?.textContent.trim())throw Error('Check financial.html');
   const script=document.createElement('script');
   script.textContent=source.textContent+'\n//# sourceURL=accounts-financial.js';
   document.head.append(script);
   if(!window.SAFinancialReports)throw Error('Check browser console or script policy.');
  }catch(e){
   const btn=document.createElement('button');
   btn.type='button';btn.id=id;btn.textContent='Financial Reports unavailable · Retry ('+e.message+')';
   btn.onclick=start;document.body.append(btn);
  }
 }
 start();
})();
