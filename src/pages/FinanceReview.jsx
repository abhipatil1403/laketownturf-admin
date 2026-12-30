import React, {useEffect,useState} from 'react';
import {auth} from '../firebase';

async function checks(id) {
  const response=await fetch('/.netlify/functions/finance-review',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+await auth.currentUser.getIdToken()},
    body:JSON.stringify({id})
  });
  if(!response.ok) throw new Error('Unable to confirm status. Check the gateway before taking further action.');
  return (await response.json()).items;
}

export default function FinanceReview(){
  const [items,setItems]=useState([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    checks().then(rows=>{if(active)setItems(rows);}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[]);
  async function refresh(id){
    setBusy(true);
    try{setItems(await checks(id));setError('');}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  if(!items.length&&!error) return null;
  return <section className="rounded-xl border border-cardBorder p-4 space-y-3">
    <div className="flex justify-between"><h2 className="font-bold text-textPrimary">Payments needing attention</h2>
    <button disabled={busy} onClick={()=>refresh()} className="text-primaryGreen">Refresh</button></div>
    {error&&<p role="alert" className="text-dangerRed">{error}</p>}
    {items.map(row=><div key={row.id} className="flex flex-wrap justify-between gap-2 border-t border-cardBorder pt-3">
      <div className="min-w-0"><p className="text-textPrimary">{row.issue} · ₹{Number(row.amount).toFixed(2)}</p>
      <p className="break-all text-sm text-textSecondary">{row.id} · {new Date(row.at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</p></div>
      <button disabled={busy} onClick={()=>refresh(row.id)} className="text-primaryGreen">Check gateway</button>
    </div>)}
    <p className="text-xs text-textSecondary">Checking updates verified records without requesting another payment or refund.</p>
  </section>;
}
