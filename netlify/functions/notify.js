const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { getMessaging } = require('firebase-admin/messaging');

// Initialize Firebase Admin SDK once
if (getApps().length === 0) {
  const envVar = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (envVar) {
    try {
      const serviceAccount = JSON.parse(envVar);
      initializeApp({
        credential: cert(serviceAccount)
      });
      console.log('Firebase Admin initialized successfully.');
    } catch (err) {
      console.error('Failed to initialize Firebase Admin:', err.message);
    }
  } else {
    console.warn('FIREBASE_SERVICE_ACCOUNT env variable is not set.');
  }
}

exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const { token, tokens, title, body, data, recipientUid } = JSON.parse(event.body);
    const actor = await require('./_cashfree').authenticate(event);
    if (!actor) return { statusCode: 401, headers, body: 'Unauthorized' };
    const profile = await actor.db.collection('users').doc(actor.uid).get();
    const admin = profile.get('role') === 'admin';
    if (!admin && (tokens || !token || token !== profile.get('fcmToken') || (recipientUid && recipientUid !== actor.uid)))
      return { statusCode: 403, headers, body: 'Access denied' };
    const messaging = getMessaging();
    if (tokens) {
      const result = await messaging.sendEachForMulticast({tokens:[...new Set(tokens)],
        android:{priority:'high',ttl:3600000}, data:{...data,title,body}});
      return {statusCode:200,headers,body:JSON.stringify({failed:result.failureCount})};
    }
    await require('./_push.cjs').send(messaging, recipientUid || actor.uid, {token,notification:{title,body},data});
    return {statusCode:200,headers,body:'{}'};
  } catch (e) {
    console.error('Notification failed', e.code);
    return {statusCode:500,headers,body:'Delivery failed'};
  }
};
