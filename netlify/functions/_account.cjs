const {FieldValue}=require('firebase-admin/firestore');

function blocksRemoval(bookings,orders,now=Date.now()){
  return bookings.some(b=>['refund_pending','refund_failed'].includes(b.paymentStatus) ||
    (b.status!=='cancelled' && !(Date.parse(b.date+'T'+b.endTime+':00+05:30')<=now))) ||
    orders.some(o=>o.paymentReview || ['creating','created'].includes(o.status) && now-o.createdAt<20*60000);
}

async function removeData(db,auth,uid,mode,actorUid=uid){
  const ref=db.collection('users').doc(uid);
  const clearing=mode==='clear_data';
  const result=await db.runTransaction(async tx=>{
    const user=await tx.get(ref);
    if(!user.exists || user.get('role')==='admin') return 403;
    const byOwner=name=>tx.get(db.collection(name).where('uid','==',uid));
    const [bookings,orders,waitlists,feedback,locks,receipts]=await Promise.all([
      byOwner('bookings'),byOwner('cashfree_orders'),
      tx.get(db.collection('waitlists').where('uids','array-contains',uid)),
      byOwner('feedback'),byOwner('locks'),byOwner('receipt_verifications')]);
    const refunds=await byOwner('refund_attempts');
    if(refunds.docs.some(d=>d.get('state')!=='refunded')) return 409;
    if(blocksRemoval(bookings.docs.map(d=>d.data()),orders.docs.map(d=>d.data()))) return 409;
    for (const d of waitlists.docs) tx.update(d.ref,{uids:FieldValue.arrayRemove(uid)});
    for (const d of [...feedback.docs,...locks.docs,...receipts.docs]) tx.delete(d.ref);
    for (const name of ['profile_reminder_targets','checkout_limits']) tx.delete(db.collection(name).doc(uid));
    tx.create(db.collection('account_audit').doc(),{uid,mode,at:Date.now(),actor:actorUid});
    if(mode!=='self'){
      for(const d of bookings.docs) {
        if(d.get('cashfreeOrderId') || d.get('razorpayPaymentId')){
          const {players,guests,...record}=d.data();
          tx.create(db.collection('finance_archive').doc(),{...record,guestCount:guests?.length||0,playerCount:players?.length||0,archivedAt:Date.now()});
        }
        tx.delete(d.ref);
      }
      for(const d of orders.docs) if(d.get('status')!=='verified') tx.delete(d.ref);
      for(const d of bookings.docs) tx.delete(db.collection('slot_occupancy').doc(d.id));
    }
    if(clearing) tx.update(ref,{...reset,notificationPreferences:{},notificationRecords:FieldValue.delete()});
    else tx.delete(ref);
    return 200;
  });
  if(result===200 && !clearing) await auth.deleteUser(uid);
  return result;
}
const reset={name:'',phone:'',flatNo:'',address:'',type:'society',status:'pending',
  profileReset:true,maintenanceCleared:false,revocationReason:'',savedPlayers:[],updatedAt:FieldValue.serverTimestamp()};
module.exports={blocksRemoval,removeData,reset};
