const { HttpsProxyAgent } = require('https-proxy-agent');
const fetchViaProxy = require('node-fetch');

// Only the create-refund API needs a fixed source IP. Keep status lookups direct.
async function postRefund(destination, options) {
  if (!/^https:\/\/(sandbox|api)\.cashfree\.com\/pg\/orders\/ltt_[a-f0-9]{32}\/refunds$/.test(destination)
      || options.method !== 'POST') throw new Error('Unexpected refund destination');

  let proxy;
  try {
    proxy = new URL(process.env.NOBLE_PROXY_URL);
    if (proxy.protocol !== 'https:' || proxy.port !== '3129' || !proxy.hostname.endsWith('.noble-ip.com')
        || !proxy.username || !proxy.password || proxy.pathname !== '/' || proxy.search || proxy.hash) {
      throw new Error();
    }
    decodeURIComponent(proxy.password);
    decodeURIComponent(proxy.username);
  } catch {
    throw Object.assign(new Error('Refund proxy configuration missing or invalid'), {code: 'proxy_configuration'});
  }
  const response = await fetchViaProxy(destination, {
    ...options,
    agent: new HttpsProxyAgent(proxy, {timeout: 10000}),
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
    size: 256 * 1024,
  });
  if (response.status === 407) throw Object.assign(new Error('Proxy authentication failed'), {code: 'proxy_configuration'});
  return response;
}

module.exports = { postRefund };
