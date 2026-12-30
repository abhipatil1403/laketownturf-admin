import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase/app';
import {getFirestore,connectFirestoreEmulator,getDoc,doc,setDoc,updateDoc,deleteDoc} from 'firebase/firestore';
const host=process.env.FIRESTORE_EMULATOR_HOST;
assert.match(host||'',/^(localhost|127\.0\.0\.1):[0-9]+$/);
const clients=[];
function member(uid){
  const app=initializeApp({projectId:'demo-ltt'},uid);
  clients.push(app);
  const db=getFirestore(app);
  connectFirestoreEmulator(db,host.split(':')[0],Number(host.split(':')[1]),{mockUserToken:{sub:uid,email:uid+'@example.com'}});
  return db;
}
async function seed(path,fields){
  const response=await fetch('http://'+host+'/v1/projects/demo-ltt/databases/(default)/documents/'+path,{
    method:'PATCH',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},
    body:JSON.stringify({fields:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,typeof v==='boolean'?{booleanValue:v}:{stringValue:v}]))})});
  assert.equal(response.status,200);
}
const a=member('alice'),b=member('bob');
try{
  for(const uid of ['alice','bob']) await seed('users/'+uid,{uid,role:'user',status:'active',name:uid,phone:'1234567890'});
  await seed('bookings/one',{uid:'alice',status:'confirmed',paymentStatus:'paid'});
  const denied=promise=>assert.rejects(promise,e=>e.code==='permission-denied');
  assert.ok((await getDoc(doc(a,'users/alice'))).exists());
  await denied(getDoc(doc(b,'users/alice')));
  await denied(getDoc(doc(b,'bookings/one')));
  await denied(updateDoc(doc(a,'bookings/one'),{status:'cancelled',paymentStatus:'refunded'}));
  await denied(updateDoc(doc(a,'users/alice'),{role:'admin'}));
  await setDoc(doc(a,'locks/one'),{uid:'alice',timestamp:Date.now()});
  await denied(deleteDoc(doc(b,'locks/one')));
  await denied(setDoc(doc(b,'locks/one'),{uid:'bob',timestamp:Date.now()}));
  await deleteDoc(doc(a,'locks/one'));
  await setDoc(doc(a,'waitlists/one'),{slotId:'one',date:'2099-01-01',uids:['alice']});
  await updateDoc(doc(b,'waitlists/one'),{uids:['alice','bob']});
  await denied(updateDoc(doc(b,'waitlists/one'),{uids:['bob']}));
  await seed('users/alice',{uid:'alice',role:'user',status:'pending',profileReset:true,name:'',phone:''});
  await updateDoc(doc(a,'users/alice'),{name:'Alice',phone:'1234567890',status:'pending',type:'society',profileReset:false});
  await denied(updateDoc(doc(a,'users/alice'),{status:'active'}));
  console.log('Account isolation, cancellation, locks, waitlists and profile reset passed');
} finally {await Promise.all(clients.map(deleteApp));}
