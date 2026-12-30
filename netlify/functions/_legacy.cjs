const {json}=require('./_cashfree');
const Razorpay=require('razorpay');
async function legacy(db,id,uid){
  const rows=await db.collection('bookings').where('razorpayPaymentId','==',id).limit(2).get();
  if(rows.size!==1) return json(404,{});
  const doc=rows.docs[0], b=doc.data();
  if(b.cashfreeOrderId) return json(409,{});
  const attempts=db.collection('refund_attempts').doc(id);
  const prior=await attempts.get();
  if(uid){
    const admin=(await db.collection('users').doc(uid).get()).get('role')==='admin';
    if(!admin && b.uid!==uid) return json(403,{});
    const start=Date.parse(b.date+'T'+b.startTime+':00+05:30');
    const deadline=Math.min(start,Math.max(start-14400000,Number(b.timestamp)+900000));
    if(!admin && !(Date.now()<deadline)) return json(409,{reason:'deadline'});
  } else if(!prior.exists) return json(403,{});
  const amount=Math.round(Number(b.amount)*100);
  if(!Number.isSafeInteger(amount)||amount<=0) return json(409,{});
  const api=new Razorpay({key_id:process.env.RAZORPAY_KEY_ID,key_secret:process.env.RAZORPAY_KEY_SECRET}).payments;
  const refunds=await api.fetchMultipleRefund(id,{count:2});
  if(!Array.isArray(refunds.items)||refunds.items.length>1) return json(409,{});
  let r=refunds.items[0];
  if(!r){
    if(!uid || prior.exists || !['confirmed','pending_verification'].includes(b.status)) return json(409,{reason:'checking'});
    const pay=await api.fetch(id);
    if(pay.id!==id||pay.currency!=='INR'||pay.amount!==amount||pay.status!=='captured'||pay.amount_refunded!==0) return json(409,{});
    await db.runTransaction(async tx=>{
      const current=await tx.get(doc.ref);
      if(!current.updateTime.isEqual(doc.updateTime)) throw new Error('Booking changed');
      tx.create(attempts,{uid:b.uid,requestedBy:uid,amount:b.amount,state:'requested',createdAt:Date.now()});
    });
    r=await api.refund(id,{amount});
  }
  if(!r?.id || r.payment_id!==id || r.amount!==amount || r.currency!=='INR' || !['pending','processed','failed'].includes(r.status)) return json(409,{});
  const state={pending:'refund_pending',processed:'refunded',failed:'refund_failed'}[r.status];
  await db.runTransaction(async tx=>{
    const current=await tx.get(doc.ref);
    if(current.get('razorpayPaymentId')!==id || current.get('uid')!==b.uid || current.get('amount')!==b.amount)
      throw new Error('Booking changed');
    if(current.get('paymentStatus')==='refunded') return;
    if(state!=='refund_failed' && current.get('status')!=='cancelled')
      await require('./_refundSync.cjs').queueOpening(db,tx,current,id);
    if(state!=='refund_failed'||current.get('status')==='cancelled')
      tx.update(doc.ref,{status:'cancelled',paymentStatus:state,refundId:r.id,refundUpdatedAt:Date.now()});
    tx.set(attempts,{state,uid:b.uid,amount:b.amount,updatedAt:Date.now()},{merge:true});
  });
  if(state!=='refund_failed') await require('./_openings.cjs').deliver(db,id).catch(e=>console.warn('Opening deferred',e.code));
  return json(state==='refund_failed'?409:200,{status:state});
}
module.exports={legacy};
