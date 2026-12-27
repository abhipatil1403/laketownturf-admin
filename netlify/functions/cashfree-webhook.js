const crypto = require('crypto');
const { firebaseAdmin, cashfreeRequest, finalizeCashfreePayment, json } = require('./_cashfree');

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
      const orderSnap = await firebaseAdmin().db.collection('cashfree_orders').doc(orderId).get();
      if (orderSnap.exists) {
        const refundStatus = String(payload.data?.refund?.refund_status || '').toUpperCase();
        const paymentStatus = refundStatus === 'SUCCESS' ? 'refunded' : refundStatus === 'FAILED' ? 'refund_failed' : 'refund_pending';
        const bookings = await firebaseAdmin().db.collection('bookings').where('cashfreeOrderId', '==', orderId).limit(1).get();
        if (!bookings.empty) await bookings.docs[0].ref.update({ paymentStatus });
      }
      return json(200, { received: true });
    }
    if (['FAILED','USER_DROPPED'].includes(payload.data?.payment?.payment_status)) return json(200, {received:true});
    const cfOrder = await cashfreeRequest(`/orders/${encodeURIComponent(orderId)}`);
    const payments = await cashfreeRequest(`/orders/${encodeURIComponent(orderId)}/payments`);
    await finalizeCashfreePayment(firebaseAdmin().db, orderId, cfOrder, payments);
    return json(200, { received: true });
  } catch (error) {
    console.error('Cashfree webhook processing failed:', error.message);
    return json(500, { error: 'Webhook processing failed; Cashfree may retry this event' });
  }
};
