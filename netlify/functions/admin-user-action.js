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
    const admin = await auth.verifyIdToken(match[1], true);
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

    if (userSnap.get('role')==='admin') return response(403,{error:'Protected account'});
    const {removeData,reset}=require('./_account.cjs');
    if (action==='disable_auth' || action==='enable_auth') {
      const disabled=action==='disable_auth';
      await auth.updateUser(userId,{disabled});
      await userRef.update({authDisabled:disabled,updatedAt:new Date()});
      if(disabled) await auth.revokeRefreshTokens(userId);
    } else if(action==='reset_profile') {
      await userRef.update(reset);
    } else {
      const status=await removeData(db,auth,userId,action,admin.uid);
      if(status!==200) return response(status,{error:'Resolve active bookings, checkouts and refunds before removing data.'});
    }
    if(!['clear_data','delete_account'].includes(action)){
      await db.collection('account_audit').add({uid:userId,actor:admin.uid,mode:action,at:Date.now()});
    }
    const titles={disable_auth:'Sign-in disabled',enable_auth:'Sign-in restored',reset_profile:'Profile reset',
      clear_data:'Account data cleared',delete_account:'Account deleted'};
    const token=userSnap.get('fcmToken');
    let submitted=false;
    if(token) try {
      await require('./_push.cjs').send(require('firebase-admin/messaging').getMessaging(),userId,{
        token,notification:{title:titles[action],body:['reset_profile','clear_data'].includes(action)
          ? 'Open the app to complete your profile again.' : 'Contact the society office for details.'}});
      submitted=true;
    } catch(e){ console.warn('Account alert failed',e.code); }
    return response(200,{success:true,action,submitted});
  } catch (error) {
    console.error('Admin user action failed:', error.message);
    return response(500, { error: 'The user action could not be completed' });
  }
};
