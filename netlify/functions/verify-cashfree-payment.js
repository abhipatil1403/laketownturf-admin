const { authenticate, cashfreeRequest, finalizeCashfreePayment, json } = require('./_cashfree');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  try {
    const actor = await authenticate(event);
    if (!actor) return json(401, { error: 'Sign in required' });
    const orderId = String(JSON.parse(event.body || '{}').order_id || '');
    if (!/^ltt_[a-f0-9]{32}$/.test(orderId)) return json(400, { error: 'Invalid Cashfree order' });
    const orderRef = actor.db.collection('cashfree_orders').doc(orderId);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists || orderSnap.get('uid') !== actor.uid) return json(404, { error: 'Order not found' });
    if (orderSnap.get('status') === 'verified' && orderSnap.get('receiptToken')) return json(200, { payment_id: orderSnap.get('paymentId'), receipt_token: orderSnap.get('receiptToken') });

    const [cfOrder, payments] = await Promise.all([
      cashfreeRequest(`/orders/${encodeURIComponent(orderId)}`),
      cashfreeRequest(`/orders/${encodeURIComponent(orderId)}/payments`),
    ]);
    const result = await finalizeCashfreePayment(actor.db, orderId, cfOrder, payments);
    if (result.order.uid !== actor.uid) return json(403, { error: 'Order belongs to another player' });
    return json(200, { payment_id: result.paymentId, receipt_token: result.receiptToken });
  } catch (error) {
    console.error('Cashfree payment verification failed:', error.message);
    return json(error.status || 500, { error: error.message || 'Could not verify Cashfree payment' });
  }
};
