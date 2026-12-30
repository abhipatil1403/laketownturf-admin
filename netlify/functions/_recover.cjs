// One indexed range scan for expired checkouts. Never create an order or
// initiate a refund from the scheduler.
async function recover(db,doc,gateway) {
  const {cashfreeConfig,cashfreeRequest,finalizeCashfreePayment,FieldValue}=gateway;
  const order=doc.data();
  if(order.cashfreeEnvironment!==cashfreeConfig().env) return;
  const path='/orders/'+doc.id;
  let cf;
  try { cf=await cashfreeRequest(path); }
  catch(e){
    if(e.status!==404 || order.status!=='creating') throw e;
    cf={order_id:doc.id,order_status:'MISSING'};
  }
  if(cf.order_id!==doc.id) throw new Error('Wrong order');
  if(cf.order_status==='PAID'){
    return finalizeCashfreePayment(db,doc.id,cf,await cashfreeRequest(path+'/payments'));
  }
  const patch={checkPaymentAfter:FieldValue.delete()};
  if(['TERMINATED','EXPIRED','MISSING'].includes(cf.order_status)){
    patch.status='released';
    patch.releasedAt=Date.now();
  } else if(Date.now()-order.createdAt>=3600000){
    Object.assign(patch,{paymentReview:true,reviewAt:Date.now(),reviewIssue:'Checkout still unresolved after one hour'});
  } else patch.checkPaymentAfter=Date.now()+900000;
  // A webhook may have committed while the gateway was answering.
  await doc.ref.update(patch,{lastUpdateTime:doc.updateTime});
}
async function reconcile(db){
  const due=await db.collection('cashfree_orders').where('checkPaymentAfter','<=',Date.now()).limit(20).get();
  const gateway=require('./_cashfree');
  for(let i=0;i<due.size;i+=4) await Promise.all(due.docs.slice(i,i+4).map(d=>
    recover(db,d,gateway).catch(e=>console.warn('Payment check deferred',e.code || e.status))));
}
module.exports={recover,reconcile};
