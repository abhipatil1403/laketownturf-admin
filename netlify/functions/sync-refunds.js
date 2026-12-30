const {schedule}=require('@netlify/functions');
const {firebaseAdmin}=require('./_cashfree');
const {sync}=require('./_refundSync.cjs');

exports.handler=schedule('*/15 * * * *',async ()=>{
  const db=firebaseAdmin().db;
  const pending=await db.collection('bookings').where('paymentStatus','==','refund_pending').get();
  const requests=await db.collection('refund_attempts').where('state','in',['requested','refund_pending']).get();
  const jobs=await db.collection('opening_jobs').where('availableAt','<=',Date.now()).limit(20).get();
  await Promise.all(jobs.docs.map(d=>require('./_openings.cjs').deliver(db,d.id).catch(e=>console.error('Opening deferred',e.code))));
  const ids=[...new Set([...requests.docs.map(d=>d.id),...pending.docs.map(d=>d.get('cashfreeOrderId')).filter(Boolean)])];
  for(let i=0;i<ids.length;i+=4) {
    await Promise.all(ids.slice(i,i+4).map(id=>(id.startsWith('pay_') ? require('./_legacy.cjs').legacy(db,id) : sync(db,id)).catch(e=>console.error('Refund status check failed',e.status,e.gatewayCode))));
  }
  await require('./_recover.cjs').reconcile(db);
  return {statusCode:200};
});
