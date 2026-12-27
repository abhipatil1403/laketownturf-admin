const crypto = require('crypto');
const { authenticate, json } = require('./_cashfree');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  try {
    const actor = await authenticate(event);
    if (!actor) return json(401, { error: 'Sign in required' });
    const bookingId = String(JSON.parse(event.body || '{}').booking_id || '');
    const bookingSnap = await actor.db.collection('bookings').doc(bookingId).get();
    if (!bookingSnap.exists || bookingSnap.get('uid') !== actor.uid || bookingSnap.get('paymentStatus') !== 'paid') return json(404, { error: 'Paid booking not found' });
    const orderId = bookingSnap.get('cashfreeOrderId');
    if (!orderId) return json(404, { error: 'This older payment does not have a system verification code' });
    const orderSnap = await actor.db.collection('cashfree_orders').doc(orderId).get();
    if (!orderSnap.exists || orderSnap.get('uid') !== actor.uid || orderSnap.get('status') !== 'verified' || !orderSnap.get('receiptToken')) return json(404, { error: 'Verified receipt code not found' });
    const token = orderSnap.get('receiptToken');
    const receiptSnap = await actor.db.collection('receipt_verifications').doc(crypto.createHash('sha256').update(token).digest('hex')).get();
    if (!receiptSnap.exists || receiptSnap.get('uid') !== actor.uid || receiptSnap.get('bookingId') !== bookingId) return json(404, { error: 'Verified receipt code not found' });
    return json(200, { receipt_token: token });
  } catch (error) {
    console.error('Receipt token lookup failed:', error.message);
    return json(500, { error: 'Could not load receipt verification code' });
  }
};
