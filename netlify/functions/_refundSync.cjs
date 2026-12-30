
function details(r,b) {
  if (!r || !r.refund_id || r.order_id !== b.cashfreeOrderId ||
      !(Number(b.amount)>0) || Number(r.refund_amount)!==Number(b.amount) ||
      (r.refund_currency && r.refund_currency!=='INR')) return null;
  const status = r.refund_status;
  const paymentStatus = status==='SUCCESS' ? 'refunded' :
    ['FAILED','CANCELLED','REJECTED'].includes(status) ? 'refund_failed' :
    ['PENDING','ONHOLD','PENDING_APPROVAL','ACTIVE'].includes(status) ? 'refund_pending' : null;
  if (!paymentStatus || (b.paymentStatus==='refunded' && paymentStatus!=='refunded')) return null;
  return {paymentStatus, refundId:r.refund_id, refundStatus:status, refundAmount:Number(r.refund_amount),
    gatewayRefundId:String(r.cf_refund_id || b.gatewayRefundId || ''),
    refundReference:String(r.refund_arn || b.refundReference || ''),
    refundRequestedAt:r.created_at || b.refundRequestedAt || new Date().toISOString(),
    refundProcessedAt:r.processed_at || b.refundProcessedAt || null};
}

async function sync(db,id) {
  const {cashfreeRequest,cashfreeConfig} = require('./_cashfree');
  if (!/^ltt_[a-f0-9]{32}$/.test(id)) return;
  const order=await db.collection('cashfree_orders').doc(id).get();
  if (!order.exists || order.get('cashfreeEnvironment')!==cashfreeConfig().env) return;
  const list=await cashfreeRequest('/orders/'+id+'/refunds');
  if (!Array.isArray(list) || list.length!==1) return;
  const alert = await db.runTransaction(async tx=>{
    const snap=await tx.get(db.collection('bookings').where('cashfreeOrderId','==',id).limit(2));
    if (snap.size!==1) return;
    const doc=snap.docs[0], b=doc.data();
    if (b.uid!==order.get('uid') || Number(b.amount)!==Number(order.get('amount'))) return;
    const patch=details(list[0],b);
    if (patch && Object.keys(patch).some(k=>patch[k]!==b[k])) tx.update(doc.ref,{...patch,refundUpdatedAt:Date.now()});
    return refundAlert(b,patch);
  });
  if (alert) {
    try {
      const token=(await db.collection('users').doc(order.get('uid')).get()).get('fcmToken');
      if (token) await require('./_push.cjs').send(require('firebase-admin/messaging').getMessaging(), order.get('uid'), {token,...alert});
    } catch (error) {
      console.error('Refund notification failed',error.code);
    }
  }
}

function refundAlert(b,patch) {
  if (!patch || b.status!=='cancelled' || b.paymentStatus!=='refund_pending' ||
      !['refunded','refund_failed'].includes(patch.paymentStatus)) return null;
  const success=patch.paymentStatus==='refunded';
  return {
    notification:{
      title:success?'Refund processed':'Refund needs attention',
      body:success?'Your refund has been processed. Tap for booking details.':
        'Your refund could not be completed. Please contact the office.'
    },
    data:{kind:patch.paymentStatus,link:'laketownturf://bookings?bookingId='+encodeURIComponent(b.bookingId)}
  };
}
module.exports={details,sync,refundAlert};
