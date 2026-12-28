const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const order = 'ltt_' + '1'.repeat(32);
const path = '/orders/' + order + '/refunds';
const destination = 'https://sandbox.cashfree.com/pg' + path;

function fixture(url, tunnelStatus = 200, status = 200) {
  const calls = [];
  const env = {NOBLE_PROXY_URL: url, CASHFREE_CLIENT_ID: 'sample', CASHFREE_CLIENT_SECRET: 'sample'};
  const fake = route => async (target, options) => {
    calls.push({route, target, options});
    options.agent?.emit('proxyConnect', {statusCode: tunnelStatus});
    return {ok: status === 200, status, text: async () => '{}'};
  };
  function load(file, mocks) {
    const module = {exports: {}};
    vm.runInNewContext(fs.readFileSync(require.resolve('../netlify/functions/' + file), 'utf8'), {
      module, require: name => mocks[name] || require(name), process: {env},
      fetch: fake('direct'), URL, AbortSignal
    });
    return module.exports;
  }
  const transport = load('_refundTransport.cjs', {'node-fetch': fake('tunnel')});
  const api = load('_cashfree.js', {'./_refundTransport.cjs': transport});
  return {calls, transport, api};
}

test('only refund creation uses the encrypted proxy', async () => {
  const {calls, api} = fixture('https://noble:sample@p-12345.noble-ip.com:3129');
  await api.cashfreeRequest(path, {method:'POST'});
  await api.cashfreeRequest(path + '/ref123');
  await api.cashfreeRequest('/orders', {method:'POST'});
  assert.deepEqual(calls.map(c => c.route), ['tunnel', 'direct', 'direct']);
  assert.equal(calls[0].target, destination);
  assert.equal(calls[0].options.agent.proxy.protocol, 'https:');
  assert.equal(calls[0].options.agent.connectOpts.port, 3129);
  assert.equal(calls[0].options.agent.proxy.hostname, 'p-12345.noble-ip.com');
  assert.equal(calls[0].options.redirect, 'error');
});

test('invalid configuration never falls back to direct creation', async () => {
  for (const url of [undefined, 'invalid', 'https://p-12345.noble-ip.com:3129',
    'https://noble:sample@other.example:3129', 'http://noble:sample@p-12345.noble-ip.com:3129',
    'https://noble:sample@p-12345.noble-ip.com:3128']) {
    const {calls, api} = fixture(url);
    await assert.rejects(api.cashfreeRequest(path, {method:'POST'}), {code:'proxy_configuration'});
    assert.equal(calls.length, 0);
  }
});

test('distinguish a proxy refusal from a Cashfree 403', async () => {
  const url = 'https://noble:sample@p-12345.noble-ip.com:3129';
  for (const tunnelStatus of [403, 407]) {
    const {api} = fixture(url, tunnelStatus, tunnelStatus);
    await assert.rejects(api.cashfreeRequest(path, {method:'POST'}), {code:'proxy_connect', tunnelStatus});
  }
  const {api} = fixture(url, 200, 403);
  await assert.rejects(api.cashfreeRequest(path, {method:'POST'}), {status:403});
});

test('refuse unrelated destinations', async () => {
  const {transport, calls} = fixture('https://noble:sample@p-12345.noble-ip.com:3129');
  await assert.rejects(transport.postRefund('https://example.com' + path, {method:'POST'}));
  assert.equal(calls.length, 0);
});
