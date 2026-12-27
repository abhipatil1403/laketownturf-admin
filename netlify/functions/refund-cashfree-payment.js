const crypto = require('crypto');
const { authenticate, cashfreeRequest, json } = require('./_cashfree');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  try {
    const actor = await authenticate(event);
    if (!actor) return json(401, { error: 'Sign in required' });
    const orderId = String(JSON.parse(event.body || '{}').order_id || '');
    const orderSnap = await actor.db.collection('cashfree_orders').doc(orderId).get();
    if (!orderSnap.exists || orderSnap.get('status') !== 'verified') return json(404, { error: 'Verified Cashfree order not found' });
    if (orderSnap.get('uid') !== actor.uid) {
      const user = await actor.db.collection('users').doc(actor.uid).get();
      if (user.get('role') !== 'admin') return json(403, { error: 'This payment belongs to another player' });
    }
    const refundKey = crypto.createHash('sha256').update(`lake-town-turf-refund:${orderId}`).digest('hex');
    const refundId = `ltt_${refundKey.slice(0, 32)}`;
    const requestKey = [refundKey.slice(0,8),refundKey.slice(8,12),'4'+refundKey.slice(13,16),'8'+refundKey.slice(17,20),refundKey.slice(20,32)].join('-');
    const response = await cashfreeRequest(`/orders/${encodeURIComponent(orderId)}/refunds`, {
      method: 'POST',
      headers: { 'x-idempotency-key': requestKey, 'x-request-id': crypto.randomUUID() },
      body: JSON.stringify({ refund_id: refundId, refund_amount: Number(orderSnap.get('amount')), refund_note: 'Lake Town Turf booking cancellation' }),
    });
    return json(200, { refund_id: response.refund_id || refundId, refund_status: response.refund_status || 'PENDING' });
  } catch (error) {
    console.error('Cashfree refund request failed:', error.message);
    return json(error.status || 500, { error: error.message || 'Could not request Cashfree refund' });
  }
};
