const { scheduledSlot } = require('./_schedule');
const crypto = require('crypto');
const { authenticate, cashfreeRequest, cashfreeConfig, json } = require('./_cashfree');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  try {
    const actor = await authenticate(event);
    if (!actor) return json(401, { error: 'Sign in required' });
    let body;
    try { body = JSON.parse(event.body || '{}'); }
    catch { return json(400, {error:'Invalid booking details.'}); }
    if (!body || (body.guests && !Array.isArray(body.guests)) || (body.players && !Array.isArray(body.players)))
      return json(400, {error:'Invalid player or guest details.'});
    const slotId = String(body.slotId || '');
    const players = Array.isArray(body.players) ? body.players.slice(0, 20) : [];
    const guests = Array.isArray(body.guests) ? body.guests.slice(0, 10) : [];
    const safePlayers = players.map((player) => ({ name: String(player?.name || '').slice(0, 100), blockNo: String(player?.blockNo || '').slice(0, 30), flatNo: String(player?.flatNo || '').slice(0, 30) }));
    if (body.guests?.length > 10) return json(400, {error:'Maximum 10 guest passes.'});
    if (!/^\d{4}-\d{2}-\d{2}-\d{2}:\d{2}$/.test(slotId)) return json(400, { error: 'Invalid slot' });

    const { db } = actor;
    const [userSnap, slotSnap, settingsSnap] = await Promise.all([
      db.collection('users').doc(actor.uid).get(),
      db.collection('slots').doc(slotId).get(),
      db.collection('settings').doc('general').get(),
    ]);
    if (!userSnap.exists || (userSnap.get('role') !== 'admin' && userSnap.get('status') !== 'active')) return json(403, { error: 'Active player account required' });
    const date = slotId.slice(0,10), startTime = slotId.slice(11);
    const start = new Date(date+'T'+startTime+':00+05:30');
    const slot = scheduledSlot(settingsSnap.data(), date, startTime);
    if (!(start.getTime() > Date.now()) || new Date(date).toISOString().slice(0,10) !== date || !slot ||
        (body.endTime ?? ((settingsSnap.data()?.schedule || settingsSnap.data()?.dateOverrides?.[date]) ? '' : slot.endTime)) !== slot.endTime)
      return json(409,{error:'Slot times changed. Refresh the app and select an available slot.'});
    if (slotSnap.data()?.endTime === slot.endTime) slot.price = slotSnap.get('price') ?? slot.price;
    const booked = await db.collection('bookings').where('date','==',date).get();
    if (booked.docs.some(d => d.get('status') !== 'cancelled' && d.get('startTime') < slot.endTime && d.get('endTime') > startTime))
      return json(409,{error:'This time overlaps another booking.'});
    const {gatewayPercent = 1.95, gstPercent = 18, guestPass = 100} = settingsSnap.data()?.pricing ?? {};
    const valid = (n,max) => Number.isFinite(n) && n >= 0 && n <= max && /^\d+(\.\d{1,2})?$/.test(String(n));
    if (!valid(gatewayPercent,100) || !valid(gstPercent,100) || !valid(guestPass,100000) || !valid(slot.price,10000000))
      return json(503,{error:'Invalid pricing settings'});
    const safeGuests = guests.map(guest => ({name:String(guest?.name || '').slice(0,100),fee:guestPass}));
    const base = Math.round(slot.price * 100);
    const passes = Math.round(guestPass * 100) * guests.length;
    const subtotal = base + passes;
    // Invert the combined deduction on the amount collected, in integer paise.
    const gateway = BigInt(Math.round(gatewayPercent * 100));
    const keep = 100000000n - gateway * BigInt(10000 + Math.round(gstPercent * 100));
    if (keep <= 0n) return json(503, {error:'Invalid pricing settings'});
    const gross = (BigInt(subtotal) * 100000000n + keep / 2n) / keep;
    if (gross > BigInt(Number.MAX_SAFE_INTEGER)) return json(503,{error:'Pricing out of range'});
    const fee = Number((gross * gateway + 5000n) / 10000n);
    const charge = Number(gross) - subtotal;
    const expectedAmount = Number(gross) / 100;
    const pricing = {gatewayPercent,gstPercent,guestPass,base:base/100,passes:passes/100,fee:fee/100,tax:(charge-fee)/100};
    if (expectedAmount <= 0 || body.amount !== expectedAmount) return json(400, { error: 'Booking amount changed. Refresh and try again.' });
    const customer = userSnap.data();
    const phone = String(customer.phone || '').replace(/\D/g, '').slice(-10);
    if (phone.length !== 10) return json(400, { error: 'Add a valid 10-digit phone number to your profile before paying.' });
    const requestId = crypto.randomUUID();
    const orderId = `ltt_${requestId.replaceAll('-', '')}`;
    const orders = db.collection('cashfree_orders');
    const orderRef = orders.doc(orderId);
    const guard = db.collection('checkout_limits').doc(actor.uid);
    const environment = cashfreeConfig().env;
    if ((body.environment ?? 'sandbox') !== environment)
      return json(409,{error:'Checkout environment changed. Install the matching app version.'});
    // Serialize creation across devices. Never call the gateway inside a retried transaction.
    const decision = await db.runTransaction(async tx => {
      const [limit, lock, booking] = await Promise.all([
        tx.get(guard), tx.get(db.collection('locks').doc(slotId)),
        tx.get(db.collection('bookings').doc(`booking_${slotId}`))
      ]);
      const now = Date.now();
      if (!lock.exists || lock.get('uid') !== actor.uid || now - (lock.get('timestamp') || 0) > 18 * 60000)
        return json(409, {error:'Slot reservation expired. Please select the slot again.'});
      if (booking.exists && booking.get('status') !== 'cancelled')
        return json(409, {error:'Slot is already booked.'});
      const recent = (limit.get('attempts') || []).filter(t => t > now - 60000);
      const current = await tx.get(db.collection('users').doc(actor.uid));
      if (!current.exists || current.get('authDisabled') || (current.get('role')!=='admin' && current.get('status')!=='active'))
        return json(403,{error:'Account access changed. Please sign in again.'});
      const day = await tx.get(orders.where('slot.date', '==', date));
      for (const doc of day.docs) {
        const old = doc.data();
        if (old.slot.startTime >= slot.endTime || old.slot.endTime <= startTime) continue;
        if (old.paymentReview) return json(409,{error:'A payment is being reconciled for this time.'});
        if (old.status === 'creating' && now - old.createdAt < 90000)
          return json(409, {error:'Checkout is starting. Please wait a moment.'});
        if (old.status !== 'created' || now - old.createdAt >= 16 * 60000) continue;
        const same = old.uid === actor.uid && old.slotId === slotId && old.slot.endTime === slot.endTime &&
          old.amount === expectedAmount && old.cashfreeEnvironment === environment &&
          Object.keys(pricing).every(key => old.pricing?.[key] === pricing[key]) &&
          JSON.stringify((old.guests || []).map(g => g.name)) === JSON.stringify(safeGuests.map(g => g.name)) &&
          JSON.stringify((old.players || []).map(p => [p.name,p.blockNo,p.flatNo])) === JSON.stringify(safePlayers.map(p => [p.name,p.blockNo,p.flatNo]));
        if (!same) return json(409, {error:'An earlier checkout is still active for this time.'});
        if (old.lockTimestamp !== lock.get('timestamp')) {
          tx.update(orders.doc(doc.id), {lockTimestamp:lock.get('timestamp')});
        }
        return {resume:doc.id, session:old.paymentSessionId};
      }
      if (recent.length >= 5) return json(429, {error:'Too many new checkouts. Please wait one minute.'});
      tx.set(guard, {attempts:[...recent, now]});
      tx.create(orderRef, {
        uid:actor.uid, slotId, slot:{slotId,date,startTime,endTime:slot.endTime},
        players:safePlayers, guests:safeGuests, pricing, amount:expectedAmount,
        cashfreeEnvironment:environment, lockTimestamp:lock.get('timestamp'), status:'creating', createdAt:now, checkPaymentAfter:now+17*60000
      });
      return null;
    });
    if (decision?.resume) {
      // A client-side failure may still be processing at the bank. Never create
      // a second order or return a payable session for an ambiguous attempt.
      const path = '/orders/' + encodeURIComponent(decision.resume);
      const [order, attempts] = await Promise.all([
        cashfreeRequest(path), cashfreeRequest(path + '/payments')
      ]);
      if (order.order_id !== decision.resume || order.order_status !== 'ACTIVE' ||
          Number(order.order_amount) !== expectedAmount || order.order_currency !== 'INR' ||
          !Array.isArray(attempts) || attempts.some(p =>
            !['FAILED','USER_DROPPED','CANCELLED','VOID','NOT_ATTEMPTED'].includes(p.payment_status))) {
        return json(409, {error:'Payment may already be in progress. Check Bookings before paying again.'});
      }
      return json(200, {order_id:decision.resume, payment_session_id:decision.session});
    }
    if (decision) return decision;
    const cfOrder = await cashfreeRequest('/orders', {
      method: 'POST',
      headers: { 'x-idempotency-key': requestId, 'x-request-id': crypto.randomUUID() },
      body: JSON.stringify({
        order_id: orderId,
        order_amount: expectedAmount,
        order_currency: 'INR',
        order_expiry_time: new Date(Date.now() + 16 * 60 * 1000).toISOString(),
        customer_details: {
          customer_id: actor.uid.slice(0, 50),
          customer_name: String(customer.name || 'Lake Town Turf member').slice(0, 100),
          customer_email: String(customer.email || '').slice(0, 100),
          customer_phone: phone,
        },
        order_note: `Turf booking ${slot.date} ${slot.startTime}`.slice(0, 200),
        order_meta: { notify_url: `${process.env.URL || 'https://lake-town-turf-admin.netlify.app'}/.netlify/functions/cashfree-webhook` },
      }),
    });
    if (!cfOrder.payment_session_id || cfOrder.order_id !== orderId) throw new Error('Cashfree did not return a usable payment session');
    await orderRef.update({paymentSessionId:cfOrder.payment_session_id, status:'created', createdAt:Date.now()});
    return json(200, { order_id: orderId, payment_session_id: cfOrder.payment_session_id });
  } catch (error) {
    console.error('Cashfree order creation failed:', error.message);
    return json(error.status || 500, { error: error.message || 'Could not create payment order' });
  }
};
