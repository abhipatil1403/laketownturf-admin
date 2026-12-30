const {authenticate,json,FieldValue}=require('./_cashfree');
const {getMessaging}=require('firebase-admin/messaging');
const options=['opening','deadline','match','activity','engagement','feedback'];

exports.handler=async event=>{
  if(event.httpMethod!=='POST') return json(405,{error:'POST required'});
  try {
    const {action,preferences,id,reply}=JSON.parse(event.body||'{}');
    const actor=await authenticate(event,action==='reply');
    if(!actor) return json(403,{error:'Access denied'});
    const {uid,db}=actor;
    const users=db.collection('users'), feedback=db.collection('feedback');
    if(action==='deleteSelf'){
      if(!actor.authTime || Date.now()/1000-actor.authTime>600) return json(401,{error:'Recent sign-in required'});
      const status=await require('./_account.cjs').removeData(db,require('./_cashfree').firebaseAdmin().auth,uid,'self');
      return json(status,{deleted:status===200});
    }
    if(action==='directory'){
      const member=await users.doc(uid).get();
      if(member.get('status')!=='active'||member.get('authDisabled')) return json(403,{error:'Access denied'});
      const rows=await users.where('status','==','active').select('name','flatNo','type','authDisabled','role').get();
      return json(200,{players:rows.docs.filter(d=>!d.get('authDisabled') && d.get('role')!=='admin' &&
        d.get('type')==='society' && d.get('name') && d.get('flatNo'))
        .map(d=>({name:d.get('name'),flatNo:d.get('flatNo')}))});
    }
    if(action==='history'){
      const rows=await feedback.where('uid','==',uid).get();
      const items=rows.docs.map(doc=>{
        const d=doc.data();
        return {id:doc.id,category:d.category,message:d.message,reply:d.reply||'',
          createdAt:d.createdAt?.toMillis?.()||0,repliedAt:d.repliedAt?.toMillis?.()||0};
      }).sort((a,b)=>b.createdAt-a.createdAt);
      return json(200,{items});
    }
    if(action==='preferences') return json(200,{preferences:(await users.doc(uid).get()).get('notificationPreferences')||{}});
    if(action==='save' && preferences && options.every(k=>typeof preferences[k]==='boolean')){
      await users.doc(uid).update({notificationPreferences:Object.fromEntries(options.map(k=>[k,preferences[k]]))});
      return json(200,{saved:true});
    }
    if(action==='reply' && /^[a-zA-Z0-9_-]{1,128}$/.test(id) && typeof reply==='string' && reply.trim() && reply.length<=2000){
      const ref=feedback.doc(id);
      const owner=await db.runTransaction(async tx=>{
        const item=await tx.get(ref);
        if(!item.exists || item.get('reply')) return null;
        tx.update(ref,{reply:reply.trim(),repliedAt:FieldValue.serverTimestamp(),repliedBy:uid,status:'replied'});
        return item.get('uid');
      });
      if(!owner) return json(409,{error:'Missing or already answered'});
      try {
        const user=(await users.doc(owner).get()).data();
        if(user?.fcmToken && user.notificationPreferences?.feedback!==false){
          await require('./_push.cjs').send(getMessaging(), owner, {token:user.fcmToken,notification:{title:'You’ve received a response',body:'The society office has replied to your feedback.'},
            data:{kind:'feedback_reply',link:'laketownturf://feedback?thread='+encodeURIComponent(id)}});
        }
      } catch(e){console.error('Feedback notification failed',e.code);return json(200,{saved:true,deliveryFailed:true});}
      return json(200,{saved:true});
    }
    return json(400,{error:'Invalid request'});
  } catch(e){console.error('Member update failed',e.code);return json(500,{error:'Update failed'});}
};
