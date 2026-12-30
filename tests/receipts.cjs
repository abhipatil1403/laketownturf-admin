const test=require('node:test');
const assert=require('node:assert/strict');
const source=require('node:fs').readFileSync(require.resolve('../netlify/functions/verify-receipt.js'),'utf8');
const token='s'.repeat(43);
for(const [name,env,state,time,ok] of [
  ['before entry','production','paid','17:00',false],
  ['at opening','production','paid','18:30',true],
  ['at end','production','paid','20:00',false],
  ['test mode','sandbox','paid','19:10',false],
  ['refund started','production','refund_pending','19:10',false]]){
  test('receipt HTML and JSON agree for '+name,async()=>{
    const slot={date:'2099-01-01',startTime:'19:00',endTime:'20:00'};
    const booking={...slot,uid:'u',cashfreeOrderId:'o',cashfreePaymentId:'p',amount:200,status:'confirmed',paymentStatus:state};
    const records={bookings:booking,receipt_verifications:{bookingId:'b',orderId:'o',uid:'u'},
      cashfree_orders:{uid:'u',receiptToken:token,amount:200,status:'verified',paymentId:'p',cashfreeEnvironment:env,
        'slot.date':slot.date,'slot.startTime':slot.startTime,'slot.endTime':slot.endTime}};
    const db={collection:n=>{assert.notEqual(n,'users');return {doc:()=>({get:async()=>({
      exists:true,data:()=>records[n],get:k=>records[n][k]})})};}};
    const exports={};
    require('node:vm').runInNewContext(source,{exports,console,
      Date:{parse:Date.parse,now:()=>Date.parse(slot.date+'T'+time+':00+05:30')},
      require:n=>n==='./_cashfree'?{firebaseAdmin:()=>({db})}:require(n)});
    const request=format=>exports.handler({httpMethod:'GET',queryStringParameters:{token,format}});
    const data=await request('json'),page=await request('html');
    assert.equal(JSON.parse(data.body).ok,ok);
    assert.equal(page.body.includes('Confirmed for this slot'),ok);
    assert.equal(page.headers['cache-control'],'no-store');
  });
}
