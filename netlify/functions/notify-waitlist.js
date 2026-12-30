const { dateLabel, timeLabel } = require('./_notificationText.cjs');
const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');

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
    const messaging = getMessaging();
    const settings = (await db.doc('settings/general').get()).data();
    if (!endTime || require('./_schedule').scheduledSlot(settings,date,startTime)?.endTime !== endTime) return {statusCode:200,headers,body:'Closed day'};
    const waitlistRef = db.collection('waitlists').doc(slotId);
    const actor = await require('./_cashfree').authenticate(event);
    if (!actor) return {statusCode:401,headers,body:'Unauthorized'};
    const cancelled = await db.collection('bookings').where('slotId','==',slotId).get();
    const admin = (await db.collection('users').doc(actor.uid).get()).get('role') === 'admin';
    if (!cancelled.docs.some(d=>d.get('status')==='cancelled' && d.get('date')===date &&
        d.get('startTime')===startTime && d.get('endTime')===endTime && (admin || d.get('uid')===actor.uid)))
      return {statusCode:403,headers,body:'Cancellation required'};
    const recipients = await db.runTransaction(async tx=>{
      const list = await tx.get(waitlistRef);
      if (!list.exists || list.get('date')!==date) return [];
      const taken = await tx.get(db.collection('slot_occupancy').where('date','==',date));
      if (taken.docs.some(d=>d.get('startTime')<endTime && d.get('endTime')>startTime)) return [];
      tx.delete(waitlistRef);
      return [...new Set(list.get('uids'))].filter(uid=>uid!==actor.uid && typeof uid==='string' && uid && !uid.includes('/'));
    });
    for (let i=0;i<recipients.length;i+=500) {
      const users = await db.getAll(...recipients.slice(i,i+500).map(uid=>db.collection('users').doc(uid)));
      const messages = users.filter(u=>u.get('status')==='active' && !u.get('authDisabled') && u.get('fcmToken'))
        .map(u=>require('./_push.cjs').scoped(u.id,{token:u.get('fcmToken'),
          notification:{title:'A slot opened up',body:dateLabel(date)+' · '+timeLabel(startTime)+' to '+timeLabel(endTime)+' IST. Tap to check availability.'},
          data:{eventId:'slot_'+slotId,link:'laketownturf://home?date='+encodeURIComponent(date)+'&slotId='+encodeURIComponent(slotId)}}));
      if(messages.length) await messaging.sendEach(messages);
    }
    return { statusCode: 200, headers, body: JSON.stringify({ success: true }) };
  } catch (error) {
    console.error('Waitlist notification error:', error);
    return { statusCode: 500, headers, body: JSON.stringify({ error: error.message }) };
  }
};
