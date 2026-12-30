const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

if (getApps().length === 0) {
  const envVar = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (envVar) {
    try {
      const serviceAccount = JSON.parse(envVar);
      initializeApp({ credential: cert(serviceAccount) });
    } catch { console.error('Invalid Firebase configuration'); }
  }
}

exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  };
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: 'Method Not Allowed' };

  try {
    const { slotId, date, startTime, endTime } = JSON.parse(event.body);
    if (!slotId) return { statusCode: 400, headers, body: 'Missing slotId' };

    const db = getFirestore();
    const actor=await require('./_cashfree').authenticate(event);
    if(!actor) return {statusCode:401,headers,body:'Unauthorized'};
    // Cashfree releases already enqueue their own delivery. This path supports legacy office cancellations.
    const admin=(await db.collection('users').doc(actor.uid).get()).get('role')==='admin';
    if(admin){
      const rows=await db.collection('bookings').where('slotId','==',slotId).get();
      const row=rows.docs.find(d=>d.get('status')==='cancelled' && !d.get('cashfreeOrderId') && d.get('date')===date &&
        d.get('startTime')===startTime && d.get('endTime')===endTime);
      if(row){
        const list=db.collection('waitlists').doc(slotId);
        const job=db.collection('opening_jobs').doc('legacy_'+row.id);
        await db.runTransaction(async tx=>{
          const snap=await tx.get(list);
          if(!snap.exists || snap.get('date')!==date) return;
          const taken=await tx.get(db.collection('slot_occupancy').where('date','==',date));
          if(taken.docs.some(d=>d.get('startTime')<endTime && d.get('endTime')>startTime)) return;
          tx.set(job,{uids:snap.get('uids').filter(u=>u!==row.get('uid')),slotId,date,startTime,endTime,availableAt:Date.now(),tries:0});
          tx.delete(list);
        });
        await require('./_openings.cjs').deliver(db,job.id);
      }
    }
    return {statusCode:200,headers,body:'{}'};
  } catch(e) {console.warn('Opening deferred',e.code);return {statusCode:503,headers,body:'Unavailable'};}
};
