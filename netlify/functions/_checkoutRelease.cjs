// Never hand a slot to a second player while the first session can take money.
async function releaseCheckout(db, orderId, request, environment, owner = null) {
  const ref = db.collection('cashfree_orders').doc(orderId);
  const initial = await ref.get();
  if (!initial.exists || (owner !== null && initial.get('uid') !== owner)) return 'missing';
  const order = initial.data();
  if (order.status === 'released' || order.status === 'verified') return order.status;
  if (order.status !== 'created' || order.cashfreeEnvironment !== environment) return 'waiting';

  const lockRef = db.collection('locks').doc(order.slotId);
  const path = '/orders/' + encodeURIComponent(orderId);
  const current = await request(path);
  if (current.order_id !== orderId) throw new Error('Order mismatch');
  if (current.order_status === 'PAID') return 'paid';
  let status = current.order_status;
  if (status === 'ACTIVE') {
    const attempts = await request(path + '/payments');
    if (!Array.isArray(attempts) || attempts.some(p =>
      !['FAILED','USER_DROPPED','VOID','CANCELLED','NOT_ATTEMPTED'].includes(p.payment_status))) return 'waiting';
    // A duplicate notification may arrive after another caller already terminated it.
    let result;
    try {
      result = await request(path, {method:'PATCH', body:JSON.stringify({order_status:'TERMINATED'})});
    } catch (error) {
      result = await request(path);
      if (result.order_status !== 'TERMINATED') throw error;
    }
    if (result.order_id !== orderId) throw new Error('Termination mismatch');
    status = result.order_status;
  }
  for (const delay of [300, 750, 1500]) {
    if (status !== 'TERMINATION_REQUESTED') break;
    await new Promise(resolve => setTimeout(resolve, delay));
    const latest = await request(path);
    if (latest.order_id !== orderId) throw new Error('Order mismatch');
    status = latest.order_status;
  }
  if (status !== 'TERMINATED') return 'waiting';
  return db.runTransaction(async tx => {
    const [fresh, lock] = await Promise.all([tx.get(ref), tx.get(lockRef)]);
    if (!fresh.exists || fresh.get('status') !== 'created') return fresh.get('status') || 'missing';
    tx.update(ref, {status:'released', releasedAt:Date.now(),checkPaymentAfter:null});
    // A delayed callback must never delete a later reservation, even for the same player.
    if (lock.exists && lock.get('uid') === order.uid &&
        (order.lockTimestamp != null ? lock.get('timestamp') === order.lockTimestamp :
          lock.get('timestamp') <= order.createdAt)) tx.delete(lockRef);
    return 'released';
  });
}

module.exports = {releaseCheckout};
