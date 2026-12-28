const { firebaseAdmin } = require('./_cashfree');

const headers = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function response(statusCode, body) {
  return { statusCode, headers, body: JSON.stringify(body) };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return response(405, { error: 'Method not allowed' });
  try {
    const { auth, db } = firebaseAdmin();
    const authorization = event.headers?.authorization || event.headers?.Authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    if (!match) return response(401, { error: 'Admin sign-in required' });
    const admin = await auth.verifyIdToken(match[1]);
    const adminDoc = await db.collection('users').doc(admin.uid).get();
    if (!adminDoc.exists || adminDoc.get('role') !== 'admin') return response(403, { error: 'Admin access required' });

    const payload = JSON.parse(event.body || '{}');
    const userId = String(payload.userId || '').trim();
    const action = String(payload.action || '').trim();
    if (!userId || !['delete_account', 'clear_data', 'disable_auth', 'enable_auth', 'reset_profile'].includes(action)) {
      return response(400, { error: 'A valid userId and action are required' });
    }
    if (userId === admin.uid) return response(400, { error: 'An admin cannot change their own account here' });

    const userRef = db.collection('users').doc(userId);
    const userSnap = await userRef.get();
    if (!userSnap.exists) return response(404, { error: 'User profile not found' });

    if (action === 'disable_auth' || action === 'enable_auth') {
      await auth.updateUser(userId, { disabled: action === 'disable_auth' });
      await userRef.update({ authDisabled: action === 'disable_auth', updatedAt: new Date() });
      return response(200, { success: true, action });
    }

    if (action === 'reset_profile') {
      await userRef.update({
        name: '', phone: '', flatNo: '', address: '', type: 'SOCIETY',
        status: 'pending', revocationReason: '', savedPlayers: [], fcmToken: '',
        updatedAt: new Date(),
      });
      return response(200, { success: true, action });
    }

    const collections = ['bookings', 'waitlists', 'locks', 'profile_reminder_targets', 'feedback', 'cashfree_orders', 'receipt_verifications'];
    for (const collectionName of collections) {
      const snapshot = await db.collection(collectionName).where('uid', '==', userId).get();
      for (let start = 0; start < snapshot.docs.length; start += 200) {
        const batch = db.batch();
        snapshot.docs.slice(start, start + 200).forEach((item) => {
          batch.delete(item.ref, { lastUpdateTime: item.updateTime });
          if (collectionName === 'bookings') batch.delete(db.collection('slot_occupancy').doc(item.id));
        });
        await batch.commit();
      }
    }

    if (action === 'clear_data') {
      await userRef.update({
        name: '', phone: '', flatNo: '', address: '', savedPlayers: [], fcmToken: '',
        status: 'pending', updatedAt: new Date(),
      });
      return response(200, { success: true, action });
    }

    await userRef.delete();
    await auth.deleteUser(userId);
    return response(200, { success: true, action });
  } catch (error) {
    console.error('Admin user action failed:', error.message);
    return response(500, { error: 'The user action could not be completed' });
  }
};
