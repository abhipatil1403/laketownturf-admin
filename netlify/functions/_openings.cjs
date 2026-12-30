const {dateLabel,timeLabel}=require('./_notificationText.cjs');
const {getMessaging}=require('firebase-admin/messaging');
async function deliver(db,id){
  const ref=db.collection('opening_jobs').doc(id);
  const job=await db.runTransaction(async tx=>{
    const snap=await tx.get(ref);
    if(!snap.exists || snap.get('availableAt')>Date.now()) return;
    const data=snap.data();
    tx.update(ref,{availableAt:Date.now()+120000,tries:data.tries+1});
    return data;
  });
  if(!job) return;
  const {slotId,date,startTime,endTime,uids}=job;
  const settings=(await db.doc('settings/general').get()).data();
  if(!(Date.parse(date+'T'+startTime+':00+05:30')>Date.now()) ||
    require('./_schedule').scheduledSlot(settings,date,startTime)?.endTime!==endTime) return ref.delete();
  const taken=await db.collection('slot_occupancy').where('date','==',date).get();
  if(taken.docs.some(d=>d.get('startTime')<endTime && d.get('endTime')>startTime)) return ref.delete();
  const retry=[];
  for(let i=0;i<uids.length;i+=500){
    const users=await db.getAll(...uids.slice(i,i+500).map(uid=>db.collection('users').doc(uid)));
    const messages=users.filter(u=>u.get('status')==='active' && !u.get('authDisabled') && u.get('fcmToken'))
      .map(u=>require('./_push.cjs').scoped(u.id,{token:u.get('fcmToken'),
        notification:{title:'A slot opened up',body:dateLabel(date)+' · '+timeLabel(startTime)+' to '+timeLabel(endTime)+' IST. Tap to check availability.'},
        data:{eventId:'slot_'+slotId,link:'laketownturf://home?date='+encodeURIComponent(date)+'&slotId='+encodeURIComponent(slotId)}}));
    if(messages.length){
      const result=await getMessaging().sendEach(messages);
      result.responses.forEach((r,j)=>{if(!r.success && !['messaging/registration-token-not-registered','messaging/invalid-registration-token'].includes(r.error?.code))
        retry.push(messages[j].data.recipientUid);});
    }
  }
  if(retry.length && job.tries<3) await ref.update({uids:retry});
  else await ref.delete();
}
module.exports={deliver};
