const test = require('node:test');
const assert = require('node:assert/strict');
const order = 'ltt_' + '1'.repeat(32);
const route = require.resolve('../netlify/functions/refund-cashfree-payment');
const source = require('node:fs').readFileSync(route, 'utf8');
const event = { httpMethod: 'POST', body: JSON.stringify({order_id: order}) };

function fixture(mode, env = 'sandbox') {
  const data = {uid: 'owner', amount: 200, paymentStatus:'paid', cashfreeEnvironment: env, slotId: 'slot',
    cashfreeOrderId: order, date: '2099-01-01', startTime: '19:00', timestamp: Date.now()};
  const db = {collection: name => ({doc: () => ({get: async () => ({
    exists: true, data:()=>data, ref:{update:async()=>{}}, get: key => key === 'status' ? (name === 'bookings' ? 'confirmed' : 'verified') : data[key],
  })})})};
  db.runTransaction=fn=>fn({
    get:async ref=>ref.kind==='attempt' ? {exists:false,get:()=>undefined} :
      ref.kind==='query' ? {size:1,docs:[{id:'booking_slot',data:()=>data,ref:{}}]} :
      ref.kind==='waitlists' ? {exists:false} : db.collection('bookings').doc().get(),
    create(){},update(){},set(){},delete(){}
  });
  const collection=db.collection;
  db.collection=name=>({...collection(name),where:()=>({limit:()=>({kind:'query'})}),
    doc:()=>({...collection(name).doc(),kind:name==='refund_attempts'?'attempt':name})});
  const posts = [];
  const gateway = {
    authenticate: async () => ({uid: mode === 'other' ? 'other' : 'owner', db}),
    json: (status, body) => ({status, body}), cashfreeConfig: () => ({env}),
    cashfreeRequest: async (path, options) => {
      if (mode === 'blocked') throw new Error('The IP address is not on the whitelist');
      if (!options && path.endsWith('/refunds')) {
        const record = {order_id:order, refund_amount:200, refund_status:'SUCCESS', refund_id:'dashboard'};
        if (mode === 'dashboard') return [record];
        if (mode === 'wrong') return [{...record, order_id:'another'}];
        if (mode === 'pending') return [{...record, refund_status:'PENDING'}];
        if (mode === 'small') return [{...record, refund_amount:10}];
        if (mode === 'multiple') return [record,record];
        if (mode === 'existing') return [{...record,refund_id:'ltt_'+require('crypto').createHash('sha256').update('lake-town-turf-refund:'+order).digest('hex').slice(0,32)}];
        return [];
      }
      if (options) posts.push(JSON.parse(options.body));
      if (!options && mode !== 'existing' && (!posts.length || mode === 'make-unverified')) throw Object.assign(new Error(), {status: 404});
      if (options && mode === 'timeout') throw new Error('timeout');
      return {order_id: order, refund_amount: mode === 'partial' ? 10 : 200,
        refund_id: options ? posts[0].refund_id : path.split('/').pop(),
        refund_status: mode === 'failed' ? 'FAILED' : 'SUCCESS'};
    }
  };
  const exports = {};
  require('node:vm').runInNewContext(source, {
    exports, require: name => name === './_openings.cjs' ? {deliver:async()=>{}} : name === './_cashfree' ? gateway : name === './_refundSync.cjs' ? require('../netlify/functions/_refundSync.cjs') : require(name), console,
    URL, AbortSignal, process:{env:mode.startsWith('make') ? {
      MAKE_REFUND_URL:'https://hook.eu1.make.com/'+'a'.repeat(32),MAKE_REFUND_KEY:'z'.repeat(32)
    }:{}},
    fetch:async (url,options)=>{
      assert.equal(options.headers['x-make-apikey'],'z'.repeat(32));
      assert.equal(options.headers['x-client-secret'],undefined);
      posts.push(JSON.parse(options.body));
      return {status:200};
    }
  });
  return {posts, handler: exports.handler};
}

for (const [mode, status, count] of [['new',200,1], ['existing',200,0], ['timeout',200,1],
  ['dashboard',200,0], ['wrong',409,0], ['pending',409,0], ['small',409,0], ['multiple',409,0],
  ['failed',409,1], ['partial',409,1], ['other',403,0]]) {
  test(mode, async () => {
    const {posts, handler} = fixture(mode);
    assert.equal((await handler(event)).status, status);
    assert.equal(posts.length, count);
    if (count) assert.equal(posts[0].refund_note, 'SUCCESS');
  });
}
test('IP rejection is reported without releasing the booking', async () => {
  const {handler, posts} = fixture('blocked');
  const result = await handler(event);
  assert.equal(result.status, 502);
  assert.equal(result.body.reason, 'gateway_ip');
  assert.equal(posts.length, 0);
});
test('production does not simulate refunds', async () => {
  const {handler, posts} = fixture('new', 'production');
  assert.equal((await handler(event)).status, 200);
  assert.equal(posts[0].refund_note, 'Lake Town Turf booking cancellation');
});
test('Make must be independently verified and sandbox only', async () => {
  for(const [mode,env,status,count] of [['make','sandbox',200,1],['make-unverified','sandbox',503,1],['make','production',503,0]]) {
    const {handler,posts}=fixture(mode,env);
    assert.equal((await handler(event)).status,status);
    assert.equal(posts.length,count);
    if(count) assert.equal(posts[0].refund_amount,200);
  }
});
const {details}=require('../netlify/functions/_refundSync.cjs');
test('refund updates require a matching full INR refund and cannot undo success',()=>{
  const b={cashfreeOrderId:order,amount:204.71,paymentStatus:'refund_pending'};
  const r={order_id:order,refund_id:'test',refund_amount:204.71,refund_status:'SUCCESS',refund_currency:'INR'};
  assert.equal(details(r,b).paymentStatus,'refunded');
  assert.equal(details({...r,refund_status:'FAILED'},b).paymentStatus,'refund_failed');
  assert.equal(details({...r,refund_status:'ONHOLD'},b).paymentStatus,'refund_pending');
  assert.equal(details({...r,refund_status:'PENDING'},{...b,paymentStatus:'refunded'}),null);
  for(const patch of [{refund_amount:20},{order_id:'other'},{refund_currency:'USD'},{refund_status:'UNKNOWN'}]) {
    assert.equal(details({...r,...patch},b),null);
  }
});

test('refund alerts are limited to cancelled bookings changing from pending to a final status',()=>{
  const {refundAlert}=require('../netlify/functions/_refundSync.cjs');
  const b={status:'cancelled',bookingId:'test booking',paymentStatus:'refund_pending'};
  for(const paymentStatus of ['refunded','refund_failed']){
    const alert=refundAlert(b,{paymentStatus});
    assert.equal(alert.data.link,'laketownturf://bookings?bookingId=test%20booking');
    assert.equal(alert.data.kind,paymentStatus);
    assert.equal(refundAlert({...b,paymentStatus},{paymentStatus}),null);
    assert.equal(refundAlert({...b,status:'confirmed'},{paymentStatus}),null);
  }
  assert.equal(refundAlert(b,{paymentStatus:'refund_pending'}),null);
  assert.equal(refundAlert(b,null),null);
});
