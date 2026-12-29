const {Client} = require('ssh2');
const {Agent} = require('node:https');
const tls = require('node:tls');
const {isIPv4} = require('node:net');
const fetch = require('node-fetch');
const {HttpsProxyAgent} = require('https-proxy-agent');

async function viaProxy(destination, options, raw) {
  let agent;
  try {
    const proxy = new URL(raw);
    if (!['http:', 'https:'].includes(proxy.protocol) || !isIPv4(proxy.hostname) ||
        !proxy.username || !proxy.password || proxy.pathname !== '/' || proxy.search || proxy.hash ||
        /^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168|100\.(6[4-9]|[78]\d|9\d|1[01]\d|12[0-7])|22[4-9]|23\d|24\d|25[0-5])\./.test(proxy.hostname)) throw new Error();
    agent = new HttpsProxyAgent(proxy, {timeout:8000});
  } catch {
    throw Object.assign(new Error('Invalid refund proxy'), {code:'proxy_configuration'});
  }
  let stage = 'connect';
  agent.once('proxyConnect', ({statusCode}) => {
    stage = statusCode === 200 ? 'cashfree' : 'connect-' + statusCode;
  });
  try {
    const res = await fetch(destination, {...options, agent, redirect:'error',
      signal:AbortSignal.timeout(15000), size:256 * 1024});
    if (stage !== 'cashfree') {
      res.body.destroy();
      throw new Error();
    }
    const body = await res.text();
    return {status:res.status, ok:res.ok, text:async () => body};
  } catch {
    throw Object.assign(new Error('Refund transport failed'), {code:'proxy_connect', stage});
  } finally {
    agent.destroy();
  }
}

function config() {
  const host = process.env.REFUND_SSH_IP;
  const pin = process.env.REFUND_SSH_HOST_SHA256;
  const key = process.env.REFUND_SSH_KEY_BASE64;
  if (!isIPv4(host || '') || !/^[a-f0-9]{64}$/.test(pin || '') || !key) {
    throw Object.assign(new Error('Missing refund SSH settings'), {code:'proxy_configuration'});
  }
  return {host, algorithms:{serverHostKey:['ssh-ed25519']}, username:'lttrefund', privateKey:Buffer.from(key,'base64'),
    hostHash:'sha256', hostVerifier: hash => hash === pin, readyTimeout:6000};
}

// Preserve TLS all the way to Cashfree. The VM never receives payment credentials.
async function postRefund(destination, options) {
  if (!/^https:\/\/(sandbox|api)\.cashfree\.com\/pg\/orders\/ltt_[a-f0-9]{32}\/refunds$/.test(destination)
      || options.method !== 'POST') throw new Error('Unexpected refund destination');
  if (process.env.REFUND_PROXY_URL) return viaProxy(destination, options, process.env.REFUND_PROXY_URL);
  const host = new URL(destination).hostname;
  const settings = config();
  const client = new Client();
  const agent = new Agent({keepAlive:false});
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let stage = 'ssh';
  client.on('error', () => controller.abort());
  agent.createConnection = (_, done) => {
    client.once('ready', () => {
      stage = 'forward';
      client.forwardOut('127.0.0.1', 0, host, 443, (err, socket) => {
        if (err) return done(err);
        if (controller.signal.aborted) return socket.destroy();
        stage = 'tls';
        const secure = tls.connect({socket, servername:host, rejectUnauthorized:true});
        secure.once('secureConnect', () => { stage = 'cashfree'; });
        done(null, secure);
      });
    });
    client.connect(settings);
  };
  try {
    const response = await fetch(destination, {...options, agent, signal:controller.signal,
      redirect:'error', size:256 * 1024});
    const body = await response.text();
    return {status:response.status, ok:response.ok, text:async () => body};
  } catch {
    throw Object.assign(new Error('Refund transport failed'), {code:'proxy_connect', stage});
  } finally {
    clearTimeout(timer);
    agent.destroy();
    client.destroy();
  }
}

module.exports = {postRefund};
