const crypto = require('crypto');
const { firebaseAdmin, cashfreeConfig, cashfreeRequest, finalizeCashfreePayment, json } = require('./_cashfree');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  try {
    const secret = process.env.CASHFREE_CLIENT_SECRET;
    if (!secret) return json(503, { error: 'Cashfree webhook secret is not configured' });
    const rawBody = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
    const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([key, value]) => [key.toLowerCase(), value]));
    const timestamp = headers['x-webhook-timestamp'] || '';
    const supplied = headers['x-webhook-signature'] || '';
    if (!timestamp || !supplied) return json(401, { error: 'Missing webhook signature' });
    const expected = crypto.createHmac('sha256', secret).update(timestamp + rawBody).digest('base64');
    const expectedBytes = Buffer.from(expected);
    const suppliedBytes = Buffer.from(supplied);
    if (expectedBytes.length !== suppliedBytes.length || !crypto.timingSafeEqual(expectedBytes, suppliedBytes)) return json(401, { error: 'Invalid webhook signature' });
    const payload = JSON.parse(rawBody);
    const orderId = payload.data?.order?.order_id || payload.data?.refund?.order_id || payload.data?.payment?.order_id;
    if (!orderId || !/^ltt_[a-f0-9]{32}$/.test(orderId)) return json(200, { received: true, ignored: true });
    if (String(payload.type || '').toUpperCase().includes('REFUND')) {
      await require('./_refundSync.cjs').sync(firebaseAdmin().db, orderId);
      return json(200, { received: true });
    }
    if (['FAILED','USER_DROPPED'].includes(payload.data?.payment?.payment_status)) {
      const {releaseCheckout} = require('./_checkoutRelease.cjs');
      const status = await releaseCheckout(firebaseAdmin().db, orderId, cashfreeRequest, cashfreeConfig().env);
      if (status === 'waiting') return json(503, {received:false});
      if (status !== 'paid') return json(200, {received:true});
    }
    const cfOrder = await cashfreeRequest(`/orders/${encodeURIComponent(orderId)}`);
    const payments = await cashfreeRequest(`/orders/${encodeURIComponent(orderId)}/payments`);
    await finalizeCashfreePayment(firebaseAdmin().db, orderId, cfOrder, payments);
    return json(200, { received: true });
  } catch (error) {
    console.error('Cashfree webhook processing failed:', error.message);
    return json(500, { error: 'Webhook processing failed; Cashfree may retry this event' });
  }
};
