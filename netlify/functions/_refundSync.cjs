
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

// A persistent claim is created BEFORE any money can move. A retry only
// looks up the original transaction, including after an ambiguous timeout.
async function claim(db,booking,id,refundId,actor,reason) {
  const ref=db.collection('refund_attempts').doc(id);
  return db.runTransaction(async tx=>{
    const [prior,current]=await Promise.all([tx.get(ref),tx.get(booking.ref)]);
    if(prior.exists || !current.exists || current.get('paymentStatus')!=='paid' || current.get('cashfreeOrderId')!==id ||
        current.get('uid')!==booking.get('uid') || current.get('amount')!==booking.get('amount') ||
        !['confirmed','pending_verification'].includes(current.get('status'))) return false;
    tx.update(current.ref,{refundInProgress:true});
    tx.create(ref,{orderId:id,refundId,uid:booking.get('uid'),amount:booking.get('amount'),
      requestedBy:actor,reason,createdAt:Date.now(),state:'requested'});
    return true;
  });
}

async function commitRefund(db,id,order,r,reason='') {
  const ref=db.collection('refund_attempts').doc(id);
  return db.runTransaction(async tx=>{
    const [snap,attempt]=await Promise.all([
      tx.get(db.collection('bookings').where('cashfreeOrderId','==',id).limit(2)),tx.get(ref)]);
    const doc=snap.docs[0], b=doc?.data();
    const patch=b && details(r,b);
    if(snap.size===1 && b.paymentStatus==='refunded' && r?.refund_status!=='SUCCESS') return null;
    if(snap.size!==1 || !patch || b.uid!==order.get('uid') || Number(b.amount)!==Number(order.get('amount')) ||
       (attempt.exists && attempt.get('refundId')!==r.refund_id && r.refund_status!=='SUCCESS')) {
      if(attempt.get('state')!=='refunded') tx.set(ref,{state:'review',orderId:id,uid:order.get('uid'),
        amount:order.get('amount'),issue:'Refund or booking mismatch',updatedAt:Date.now()},{merge:true});
      return null;
    }
    const accepted=patch.paymentStatus!=='refund_failed';
    if(b.refundInProgress) patch.refundInProgress=false;
    const release=accepted && b.status!=='cancelled';
    if(release) {
      await queueOpening(db,tx,doc,id);
      patch.status='cancelled';
      patch.cancelledAt=Date.now();
      patch.cancelledByOffice=!!attempt.get('requestedBy') && attempt.get('requestedBy')!==b.uid;
      patch.cancellationReason=attempt.get('reason') || reason || 'Payment refunded';
    }
    if(!accepted && b.status!=='cancelled' && b.refundInProgress) tx.update(doc.ref,{refundInProgress:false});
    if(accepted || b.status==='cancelled') {
      if(Object.keys(patch).some(k=>patch[k]!==b[k])) tx.update(doc.ref,{...patch,refundUpdatedAt:Date.now()});
    }
    if(attempt.get('state')!==patch.paymentStatus) tx.set(ref,{orderId:id,uid:b.uid,amount:b.amount,
      refundId:r.refund_id,state:patch.paymentStatus,updatedAt:Date.now(),
      createdAt:attempt.get('createdAt') || Date.now()},{merge:true});
    return {alert:refundAlert(b,patch),accepted,release};
  });
}

async function queueOpening(db,tx,doc,id) {
  const b=doc.data();
  // Never delete the replacement's occupancy for an archived cancellation.
  if(doc.id!=='booking_'+b.slotId) return;
  const list=db.collection('waitlists').doc(b.slotId);
  const snapshot=await tx.get(list);
  if(snapshot.exists && snapshot.get('date')===b.date){
    const uids=[...new Set(snapshot.get('uids') || [])].filter(u=>typeof u==='string' && u && !u.includes('/') && u!==b.uid);
    if(uids.length) tx.set(db.collection('opening_jobs').doc(id),{uids,slotId:b.slotId,date:b.date,
      startTime:b.startTime,endTime:b.endTime,availableAt:Date.now(),tries:0});
    tx.delete(list);
  }
  tx.delete(db.collection('slot_occupancy').doc(doc.id));
}

async function sync(db,id) {
  const {cashfreeRequest,cashfreeConfig} = require('./_cashfree');
  if (!/^ltt_[a-f0-9]{32}$/.test(id)) return;
  const order=await db.collection('cashfree_orders').doc(id).get();
  if (!order.exists || order.get('cashfreeEnvironment')!==cashfreeConfig().env) return;
  const list=await cashfreeRequest('/orders/'+id+'/refunds');
  if (!Array.isArray(list) || !list.length) {
    const ref=db.collection('refund_attempts').doc(id);
    await db.runTransaction(async tx=>{
      const attempt=await tx.get(ref);
      if(attempt.get('state')==='requested' && Date.now()-attempt.get('createdAt')>=86400000)
        tx.update(ref,{state:'review',issue:'No gateway reference after 24 hours',updatedAt:Date.now()});
    });
    return;
  }
  const result=await commitRefund(db,id,order,list.length===1 ? list[0] : null);
  if(result?.release) await require('./_openings.cjs').deliver(db,id).catch(e=>console.warn('Opening queued',e.code));
  const alert=result?.alert;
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
module.exports={details,sync,refundAlert,claim,commitRefund,queueOpening};
