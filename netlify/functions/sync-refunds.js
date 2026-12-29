const {schedule}=require('@netlify/functions');
const {firebaseAdmin}=require('./_cashfree');
const {sync}=require('./_refundSync.cjs');

exports.handler=schedule('*/15 * * * *',async ()=>{
  const db=firebaseAdmin().db;
  const pending=await db.collection('bookings').where('paymentStatus','==','refund_pending').get();
  const ids=[...new Set(pending.docs.map(d=>d.get('cashfreeOrderId')).filter(Boolean))];
  for(let i=0;i<ids.length;i+=4) {
    await Promise.all(ids.slice(i,i+4).map(id=>sync(db,id).catch(e=>console.error('Refund status check failed',e.status,e.gatewayCode))));
  }
  return {statusCode:200};
});
