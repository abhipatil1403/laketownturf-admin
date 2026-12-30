const test=require('node:test');
const assert=require('node:assert/strict');
const {recover}=require('../netlify/functions/_recover.cjs');
for(const status of ['PAID','ACTIVE','EXPIRED','TERMINATED','WRONG']){
  test('unattended checkout '+status,async()=>{
    const reads=[],updates=[],final=[];
    const doc={id:'x',updateTime:123,data:()=>({cashfreeEnvironment:'sandbox',createdAt:Date.now()}),
      ref:{update:(patch,guard)=>{assert.equal(guard.lastUpdateTime,123);updates.push(patch);}}};
    const call=recover({},doc,{cashfreeConfig:()=>({env:'sandbox'}),FieldValue:{delete:()=>null},
      cashfreeRequest:async (path,options)=>{assert.equal(options,undefined);reads.push(path);
        return {order_id:status==='WRONG'?'y':'x',order_status:status};},
      finalizeCashfreePayment:async(...args)=>final.push(args)});
    if(status==='WRONG') await assert.rejects(call);
    else await call;
    assert.equal(final.length,status==='PAID'?1:0);
    assert.equal(reads.length,status==='PAID'?2:1);
    assert.equal(updates[0]?.status,['EXPIRED','TERMINATED'].includes(status)?'released':undefined);
  });
}
