function deadlineMinutes(start,created,now) {
  const deadline=Math.min(start,Math.max(start-14400000,Number(created)+900000));
  const left=Math.ceil((deadline-now)/60000);
  return left>0 && left<=30 && deadline-Number(created)>=1800000 ? left : 0;
}

function achievements(sessions,streakFrom) {
  const weeks=new Set(sessions.map(s=>s.week));
  const best=Math.max(0,...[...weeks].map(w=>streakFrom(w,weeks)));
  const hours=Math.floor(sessions.reduce((sum,s)=>sum+s.minutes,0)/60);
  return {best,hours};
}

async function paymentWarning(db,ref) {
  const uid=await db.runTransaction(async tx=>{
    const order=await tx.get(ref);
    if(!order.exists || order.get('status')==='verified' || order.get('paymentWarningSent')) return;
    tx.update(ref,{paymentWarningSent:true});
    return order.get('uid');
  });
  if(!uid) return;
  const token=(await db.collection('users').doc(uid).get()).get('fcmToken');
  if(token) await require('./_push.cjs').send(require('firebase-admin/messaging').getMessaging(), uid, {token,
    notification:{title:'We’re checking your payment',body:'Your booking isn’t confirmed yet. Please don’t pay again. Check Bookings or contact the office.'},
    data:{kind:'payment_review',link:'laketownturf://bookings'}});
}
module.exports={deadlineMinutes,achievements,paymentWarning};
