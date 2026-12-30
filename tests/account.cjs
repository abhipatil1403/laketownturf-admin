const test = require('node:test');
const assert = require('node:assert/strict');
const {blocksRemoval} = require('../netlify/functions/_account.cjs');
const {scoped} = require('../netlify/functions/_push.cjs');
test('account isolation survives shared phone tokens',()=>{
  const msg = {token:'device',notification:{title:'Slot open',body:'Available'},data:{recipientUid:'previous'}};
  const result=scoped('current',msg);
  assert.equal(result.data.recipientUid,'current');
  assert.equal(result.notification,undefined);
  assert.equal(result.data.title,'Slot open');
  assert.throws(()=>scoped('',msg));
});
test('deletion protects unfinished bookings, active payments and unresolved refunds',()=>{
  const future={date:'2099-12-31',endTime:'23:00',status:'confirmed'};
  assert.ok(blocksRemoval([future],[]));
  assert.ok(blocksRemoval([{status:'cancelled',paymentStatus:'refund_pending'}],[]));
  assert.ok(blocksRemoval([],[{status:'created',createdAt:Date.now()}]));
  assert.equal(blocksRemoval([{...future,status:'cancelled',paymentStatus:'refunded'}],[]),false);
});

test('gateway read breaker cools down and recovers',async()=>{
  let now=1, calls=0;
  const guard=require('../netlify/functions/_readBreaker.cjs').readBreaker(()=>now);
  const fail=async()=>{calls++;return {status:503}};
  for(let i=0;i<5;i++) await guard(fail);
  await assert.rejects(guard(fail),{status:503});
  assert.equal(calls,5);
  now+=5001;
  assert.equal((await guard(async()=>({status:200}))).status,200);
  await guard(fail);
  assert.equal(calls,6);
});
