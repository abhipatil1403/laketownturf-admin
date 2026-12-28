const test = require('node:test');
const assert = require('node:assert/strict');
const {Server,utils} = require('ssh2');
const crypto = require('node:crypto');
const net = require('node:net');
const {postRefund} = require('../netlify/functions/_refundTransport.cjs');
const destination = 'https://sandbox.cashfree.com/pg/orders/ltt_' + crypto.randomBytes(16).toString('hex') + '/refunds';
const options = {method:'POST', body:'{}'};

test('no direct fallback or unrelated destinations', async () => {
  delete process.env.REFUND_SSH_IP;
  await assert.rejects(postRefund(destination,options), {code:'proxy_configuration'});
  await assert.rejects(postRefund(destination.replace('sandbox.cashfree.com','example.com'),options), /Unexpected/);
  await assert.rejects(postRefund(destination,{method:'GET'}), /Unexpected/);
});

test('verify host and restrict forwarding', async t => {
  const host = utils.generateKeyPairSync('ed25519');
  const user = utils.generateKeyPairSync('ed25519');
  const pub = utils.parseKey(user.public);
  const server = new Server({hostKeys:[host.private]}, conn => {
    conn.on('error',()=>{});
    conn.on('authentication', ctx => {
      if (ctx.username === 'lttrefund' && ctx.method === 'publickey' &&
          pub.getPublicSSH().equals(ctx.key.data) && (!ctx.signature || pub.verify(ctx.blob,ctx.signature) === true)) ctx.accept();
      else ctx.reject();
    });
    conn.on('tcpip', (accept,reject,info) => {
      assert.equal(info.destIP,'sandbox.cashfree.com');
      assert.equal(info.destPort,443);
      if (!process.env.TEST_CASHFREE_NETWORK) return reject();
      const stream = accept();
      const socket = net.connect(443,info.destIP);
      socket.on('error',()=>stream.destroy());
      stream.on('close',()=>socket.destroy());
      socket.pipe(stream).pipe(socket);
    });
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const original = net.Socket.prototype.connect;
  t.mock.method(net.Socket.prototype,'connect',function(...args) {
    const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (opts.host === '127.0.0.1' && opts.port === 22) opts.port = server.address().port;
    return original.apply(this,args);
  });
  process.env.REFUND_SSH_IP='127.0.0.1';
  process.env.REFUND_SSH_KEY_BASE64=Buffer.from(user.private).toString('base64');
  process.env.REFUND_SSH_HOST_SHA256='0'.repeat(64);
  await assert.rejects(postRefund(destination,options),{stage:'ssh'});
  process.env.REFUND_SSH_HOST_SHA256=crypto.createHash('sha256').update(utils.parseKey(host.public).getPublicSSH()).digest('hex');
  if (!process.env.TEST_CASHFREE_NETWORK) {
    await assert.rejects(postRefund(destination,options),{stage:'forward'});
  } else {
    const result = await postRefund(destination,options);
    console.log('Cashfree sandbox without credentials',result.status);
    assert.ok([400,401,403].includes(result.status));
  }
});

test('only refund creation uses SSH and keeps Cashfree authorization headers', async () => {
  const calls = [];
  const send = route => async (url, options) => {
    calls.push(route);
    assert.equal(options.headers['x-client-id'],'test-id');
    return {ok:true, text:async ()=>'{}'};
  };
  const module = {exports:{}};
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../netlify/functions/_cashfree.js'),'utf8'), {
    module, process:{env:{CASHFREE_CLIENT_ID:'test-id', CASHFREE_CLIENT_SECRET:'test-secret'}},
    require:name => name === './_refundTransport.cjs' ? {postRefund:send('ssh')} : require(name),
    fetch:send('direct')
  });
  const request = module.exports.cashfreeRequest;
  const path = '/orders/ltt_'+'1'.repeat(32)+'/refunds';
  await request(path,{method:'POST'});
  await request(path+'/refund');
  await request('/orders',{method:'POST'});
  assert.deepEqual(calls,['ssh','direct','direct']);
});
