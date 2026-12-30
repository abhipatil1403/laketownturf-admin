const crypto = require('crypto');
const { authenticate, cashfreeRequest, cashfreeConfig, json } = require('./_cashfree');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  try {
    const actor = await authenticate(event);
    if (!actor) return json(401, { error: 'Sign in required' });
    const reason=String(JSON.parse(event.body || '{}').reason || '').trim().slice(0,300);
    const orderId = String(JSON.parse(event.body || '{}').order_id || '');
    if (!/^ltt_[a-f0-9]{32}$/.test(orderId)) return json(400, { error: 'Invalid order' });
    const orderSnap = await actor.db.collection('cashfree_orders').doc(orderId).get();
    if (!orderSnap.exists || orderSnap.get('status') !== 'verified') return json(404, { error: 'Verified Cashfree order not found' });
    const environment = cashfreeConfig().env;
    if (orderSnap.get('cashfreeEnvironment') !== environment) return json(409, { reason: 'environment' });
    const amount = Number(orderSnap.get('amount'));
    if (!Number.isFinite(amount) || amount <= 0) return json(409, { reason: 'review' });
    const booking = await actor.db.collection('bookings').doc('booking_' + orderSnap.get('slotId')).get();
    if (orderSnap.get('uid') !== actor.uid) {
      const user = await actor.db.collection('users').doc(actor.uid).get();
      if (user.get('role') !== 'admin') return json(403, { error: 'This payment belongs to another player' });
    }
    if (!booking.exists || booking.get('cashfreeOrderId') !== orderId ||
        booking.get('uid') !== orderSnap.get('uid') || Number(booking.get('amount')) !== amount ||
        !['confirmed', 'pending_verification'].includes(booking.get('status')) ||
        ['refunded', 'refund_pending'].includes(booking.get('paymentStatus'))) {
      return json(409, { reason: 'review' });
    }
    const start = Date.parse(booking.get('date') + 'T' + booking.get('startTime') + ':00+05:30');
    const deadline = Math.min(start, Math.max(start - 4 * 3600000, Number(booking.get('timestamp')) + 900000));
    const path = '/orders/' + encodeURIComponent(orderId) + '/refunds';
    const refundKey = crypto.createHash('sha256').update(`lake-town-turf-refund:${orderId}`).digest('hex');
    const refundId = `ltt_${refundKey.slice(0, 32)}`;
    const requestKey = [refundKey.slice(0,8),refundKey.slice(8,12),'4'+refundKey.slice(13,16),'8'+refundKey.slice(17,20),refundKey.slice(20,32)].join('-');
    const lookup = async () => {
      try {
        return await cashfreeRequest(path + '/' + refundId);
      } catch (err) {
        if (err.status === 404) return null;
        throw err;
      }
    };
    // Dashboard refunds have their own IDs. Never submit a second refund
    // against a partially refunded or ambiguous payment.
    async function record(refund) {
      const result=await require('./_refundSync.cjs').commitRefund(actor.db,orderId,orderSnap,refund,reason);
      if(!result?.accepted) return json(409,{reason:'review'});
      if(result.release) await require('./_openings.cjs').deliver(actor.db,orderId).catch(e=>console.warn('Opening queued',e.code));
      return json(200,{refund_id:refund.refund_id,refund_status:refund.refund_status});
    }
    const refunds = await cashfreeRequest(path);
    if (!Array.isArray(refunds) || refunds.length > 1) return json(409, {reason:'review'});
    let response = refunds[0];
    if (response && response.refund_id !== refundId) {
      if (response.order_id !== orderId || Number(response.refund_amount) !== amount ||
          response.refund_status !== 'SUCCESS' || !response.refund_id ||
          (response.refund_currency && response.refund_currency !== 'INR')) {
        return json(409, {reason:'review'});
      }
      return await record(response);
    }
    if (refunds.length && !response) return json(409, {reason:'review'});
    if (!response) {
      if (!Number.isFinite(deadline) || Date.now() >= deadline) {
        const user = await actor.db.collection('users').doc(actor.uid).get();
        if (user.get('role') !== 'admin') return json(409, { reason: 'deadline' });
      }
      if(!await require('./_refundSync.cjs').claim(actor.db,booking,orderId,refundId,actor.uid,reason))
        return json(409,{reason:'checking'});
      try {
        if (process.env.MAKE_REFUND_URL || process.env.MAKE_REFUND_KEY) {
          const url = new URL(process.env.MAKE_REFUND_URL);
          const key = process.env.MAKE_REFUND_KEY;
          if (!/^https:\/\/hook\.(?:eu1|eu2|us1|us2)\.make\.com\/[a-zA-Z0-9_-]{20,}$/.test(url.href) ||
              !key || key.length < 32 || environment !== 'sandbox') {
            return json(503, {reason:'review'});
          }
          const relay = await fetch(url, {
            method:'POST', redirect:'error', signal:AbortSignal.timeout(18000),
            headers:{'content-type':'application/json','x-make-apikey':key},
            body:JSON.stringify({order_id:orderId,refund_id:refundId,refund_amount:amount,
              idempotency_key:requestKey,environment})
          });
          await relay.body?.cancel();
          console.info('Make refund relay HTTP status', relay.status);
          // Make can acknowledge a queued request before Cashfree processes it.
          response = await lookup();
          if (!response) return json(503,{reason:'review'});
        } else response = await cashfreeRequest(path, {
          method: 'POST',
          headers: { 'x-idempotency-key': requestKey, 'x-request-id': crypto.randomUUID() },
          body: JSON.stringify({ refund_id: refundId, refund_amount: amount,
            refund_note: environment === 'sandbox' ? 'SUCCESS' : 'Lake Town Turf booking cancellation' }),
        });
      } catch (err) {
        response = await lookup().catch(() => null);
        if (!response) throw err;
      }
    }
    if (response.refund_id !== refundId || response.order_id !== orderId ||
        Number(response.refund_amount) !== amount) return json(409, { reason: 'review' });
    if (['FAILED','REJECTED','CANCELLED'].includes(response.refund_status))
      await require('./_refundSync.cjs').commitRefund(actor.db,orderId,orderSnap,response);
    if (!['SUCCESS', 'PENDING', 'PENDING_APPROVAL', 'ONHOLD', 'ACTIVE'].includes(response.refund_status)) {
      return json(409, { reason: 'rejected' });
    }
    return await record(response);
  } catch (error) {
    if (error.code === 'proxy_connect') {
      console.error('Refund connection failed at', error.stage);
      return json(503, { reason: 'review' });
    }
    if (error.code === 'proxy_configuration') {
      console.error('Check REFUND_PROXY_URL or SSH settings in Netlify Functions');
      return json(503, { reason: 'review' });
    }
    if (/whitelist|allowlist/i.test(error.message || '')) {
      const ip = error.message.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)?.[0];
      console.error('Cashfree refund blocked by merchant IP allowlist', ip || 'IP unavailable');
      return json(502, { reason: 'gateway_ip' });
    }
    console.error('Cashfree refund request failed:', error.status, error.gatewayCode);
    if (error.code?.startsWith('auth/')) return json(401, { error: 'Sign in again' });
    const reason = [401, 403].includes(error.status) ? 'gateway_auth'
      : [400, 422].includes(error.status) ? 'rejected' : 'review';
    return json(502, { reason });
  }
};
