const {authenticate,json,cashfreeRequest,finalizeCashfreePayment}=require('./_cashfree');

exports.handler=async event=>{
  if(event.httpMethod!=='POST') return json(405,{});
  try{
    const actor=await authenticate(event,true);
    if(!actor) return json(403,{});
    const {db}=actor;
    const {id}=JSON.parse(event.body||'{}');
    if(id){
      if(!/^(ltt_[0-9a-f]{32}|pay_[A-Za-z0-9]{6,64})$/.test(id)) return json(400,{});
      const attempt=await db.collection('refund_attempts').doc(id).get();
      if(attempt.exists){
        if(id.startsWith('pay_')) await require('./_legacy.cjs').legacy(db,id);
        else await require('./_refundSync.cjs').sync(db,id);
      } else {
        const order=await db.collection('cashfree_orders').doc(id).get();
        if(!order.get('paymentReview')) return json(409,{});
        const path='/orders/'+id;
        const [cf,payments]=await Promise.all([cashfreeRequest(path),cashfreeRequest(path+'/payments')]);
        await finalizeCashfreePayment(db,id,cf,payments);
      }
    }
    const [orders,attempts]=await Promise.all([
      db.collection('cashfree_orders').where('paymentReview','==',true).get(),
      db.collection('refund_attempts').where('state','in',['requested','review','refund_pending','refund_failed']).get()
    ]);
    const items=orders.docs.map(d=>({id:d.id,amount:d.get('amount'),at:d.get('reviewAt'),issue:d.get('reviewIssue')}));
    for(const d of attempts.docs){
      const at=d.get('createdAt')||d.get('updatedAt');
      const state=d.get('state');
      const stale=Date.now()-at>900000;
      items.push({id:d.id,amount:d.get('amount'),at,issue:d.get('issue') ||
        ({requested:stale?'No refund confirmation after 15 minutes':'Checking refund',
          refund_pending:'Refund pending',refund_failed:'Refund failed',review:'Check refund details'})[state]});
    }
    return json(200,{items:items.sort((a,b)=>a.at-b.at)});
  } catch(e){
    console.warn('Reconciliation needs review',e.code);
    return json(503,{error:'Unresolved. Check the gateway before taking further action.'});
  }
};
