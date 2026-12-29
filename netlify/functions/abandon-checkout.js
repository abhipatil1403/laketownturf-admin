const {authenticate, cashfreeRequest, cashfreeConfig, json} = require('./_cashfree');
const {releaseCheckout} = require('./_checkoutRelease.cjs');

exports.handler = async event => {
  if (event.httpMethod !== 'POST') return json(405, {error:'POST required'});
  try {
    const actor = await authenticate(event);
    if (!actor?.uid) return json(401, {error:'Sign in required'});
    let orderId;
    try { orderId = JSON.parse(event.body || '{}')?.order_id; } catch { return json(400, {error:'Invalid request'}); }
    if (typeof orderId !== 'string' || !/^ltt_[a-f0-9]{32}$/.test(orderId)) return json(400, {error:'Invalid order'});
    const status = await releaseCheckout(actor.db, orderId, cashfreeRequest, cashfreeConfig().env, actor.uid);
    return json(status === 'released' ? 200 : status === 'missing' ? 404 : 409, {status});
  } catch {
    return json(503, {error:'Checkout closure not yet confirmed'});
  }
};
