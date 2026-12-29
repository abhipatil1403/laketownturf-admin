const test=require('node:test');
const assert=require('node:assert/strict');
const {deadlineMinutes,achievements,paymentWarning}=require('../netlify/functions/_memberAlerts.cjs');
test('deadline uses the actual cancellation cutoff and skips expired or short grace periods',()=>{
  const minute=60000, start=600*minute;
  assert.equal(deadlineMinutes(start,0,330*minute),30);
  assert.equal(deadlineMinutes(start,0,334*minute),26);
  assert.equal(deadlineMinutes(start,0,329*minute),0);
  assert.equal(deadlineMinutes(start,0,360*minute),0);
  assert.equal(deadlineMinutes(start,359*minute,360*minute),0);
});
test('milestone uses minutes played and unique weeks',()=>{
  const sessions=Array.from({length:40},(_,i)=>({week:i%4,minutes:75}));
  assert.deepEqual(achievements(sessions,(_,weeks)=>weeks.size),{best:4,hours:50});
});
test('verified and previously warned orders never trigger payment warnings',async()=>{
  for(const state of [{status:'verified'},{paymentWarningSent:true}]){
    await paymentWarning({runTransaction:fn=>fn({get:async()=>({exists:true,get:k=>state[k]})})},{});
  }
});
const source=require('fs').readFileSync('netlify/functions/member-updates.js','utf8');
function invoke(body,db){
  const exports={};
  require('vm').runInNewContext(source,{exports,console,require:()=>({
    json:(status,data)=>({status,data}), authenticate:async(_,admin)=>admin?null:{db,uid:'owner'}
  })});
  return exports.handler({httpMethod:'POST',body:JSON.stringify(body)});
}
test('feedback history is scoped to the authenticated sender',async()=>{
  const db={collection:()=>({where:(key,op,id)=>{
    assert.deepEqual([key,op,id],['uid','==','owner']);
    return {get:async()=>({docs:[]})};
  }})};
  assert.equal((await invoke({action:'history',uid:'other'},db)).status,200);
});
test('member cannot author an office reply',async()=>{
  assert.equal((await invoke({action:'reply',reply:'hello'})).status,403);
});
test('preference update cannot modify other user fields',async()=>{
  const db={collection:()=>({doc:id=>({update:async patch=>{
    assert.equal(id,'owner');assert.equal(patch.notificationPreferences.role,undefined);
    assert.equal(patch.notificationPreferences.opening,false);
  }})})};
  assert.equal((await invoke({action:'save',preferences:{role:'admin',opening:false,deadline:true,match:true,activity:true,engagement:true,feedback:true}},db)).status,200);
});
