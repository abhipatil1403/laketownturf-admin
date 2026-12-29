const test = require('node:test');
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync(require.resolve('../netlify/functions/create-cashfree-order.js'),'utf8');
const slotId = '2099-05-04-19:00';

function fixture(attempts = []) {
  const docs = new Map([
    ['users/u', {status:'active',phone:'9999999999'}],
    ['settings/general',{pricing:{gatewayPercent:0}}],
    ['locks/'+slotId,{timestamp:Date.now(),uid:'u'}],
    ['checkout_limits/u',{attempts}]
  ]);
  const snap = key => ({id:key.split('/')[1], exists:docs.has(key), get:k=>docs.get(key)?.[k], data:()=>docs.get(key)});
  let tail = Promise.resolve(), calls = 0;
  const db = {
    collection: name => ({
      doc: id => {
        const key = name+'/'+id;
        return {key, get:async()=>snap(key), update:async patch=>Object.assign(docs.get(key),patch)};
      },
      where: () => ({get:async()=>({docs:[...docs.keys()].filter(k=>k.startsWith(name+'/')).map(snap)})})
    }),
    runTransaction(fn) {
      const result = tail.then(()=>fn({get:r=>r.get(), set:(r,v)=>docs.set(r.key,v),create:(r,v)=>docs.set(r.key,v)}));
      tail = result.then(()=>{});
      return result;
    }
  };
  const gateway = {status:'ACTIVE', attempts:[]};
  const mock = {
    authenticate: async()=>({db,uid:'u'}), cashfreeConfig:()=>({env:'sandbox'}),
    json:(status,body)=>({status,body}),
    cashfreeRequest: async (path,opts)=>{
      if (!opts) return path.endsWith('/payments') ? gateway.attempts :
        {order_id:path.split('/').pop(), order_status:gateway.status, order_amount:200, order_currency:'INR'};
      calls++;
      await new Promise(resolve=>setImmediate(resolve));
      return {order_id:JSON.parse(opts.body).order_id,payment_session_id:'session'};
    }
  };
  const out = {};
  new Function('require','exports',source)(name=>name==='crypto'?require('crypto'):name==='./_schedule'?
    {scheduledSlot:()=>({date:slotId.slice(0,10),startTime:'19:00',endTime:'20:00',price:200})}:mock,out);
  return {docs,gateway,calls:()=>calls,send:(extra={})=>out.handler({httpMethod:'POST',body:JSON.stringify({slotId,amount:200,...extra})})};
}

test('concurrent checkout requests create only one payment session and retry reuses it', async()=>{
  const f=fixture();
  const [a,b]=await Promise.all([f.send(),f.send()]);
  assert.equal(a.status,200);
  assert.equal(b.status,409);
  assert.deepEqual(await f.send(),a);
  assert.equal((await f.send({players:[{name:'different'}]})).status,409);
  assert.equal(f.calls(),1);
});
test('rate limit, changed amount and lost reservation never initiate payment',async()=>{
  const f=fixture(Array(5).fill(Date.now()));
  assert.equal((await f.send()).status,429);
  assert.equal((await f.send({amount:1})).status,400);
  f.docs.delete('locks/'+slotId);
  assert.equal((await f.send()).status,409);
  assert.equal(f.calls(),0);
});
test('expired limit permits checkout and another account cannot reuse the session',async()=>{
  const f=fixture(Array(5).fill(Date.now()-61000));
  const a=await f.send();
  assert.equal(a.status,200);
  f.docs.get('cashfree_orders/'+a.body.order_id).uid='other';
  assert.equal((await f.send()).status,409);
  assert.equal(f.calls(),1);
});

for (const status of ['FAILED','USER_DROPPED','CANCELLED','NOT_ATTEMPTED']) {
  test(status+' can retry immediately at the rate limit without a new order or write',async()=>{
    const f=fixture();
    const first=await f.send();
    f.gateway.attempts=[{payment_status:status}];
    f.docs.get('checkout_limits/u').attempts=Array(5).fill(Date.now());
    const before=JSON.stringify([...f.docs]);
    assert.deepEqual(await f.send(),first);
    assert.equal(f.calls(),1);
    assert.equal(JSON.stringify([...f.docs]),before);
  });
}
for (const status of ['PENDING','SUCCESS','UNKNOWN','PAID']) {
  test(status+' blocks a second payment even after a previous drop',async()=>{
    const f=fixture();
    await f.send();
    f.gateway.attempts=[{payment_status:'USER_DROPPED'}];
    if (status==='PAID') f.gateway.status='PAID';
    else f.gateway.attempts.push({payment_status:status});
    assert.equal((await f.send()).status,409);
    assert.equal(f.calls(),1);
  });
}
