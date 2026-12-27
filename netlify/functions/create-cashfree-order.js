const { scheduledSlot } = require('./_schedule');
const crypto = require('crypto');
const { authenticate, cashfreeRequest, cashfreeConfig, json } = require('./_cashfree');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  try {
    const actor = await authenticate(event);
    if (!actor) return json(401, { error: 'Sign in required' });
    const body = JSON.parse(event.body || '{}');
    const slotId = String(body.slotId || '');
    const players = Array.isArray(body.players) ? body.players.slice(0, 20) : [];
    const guests = Array.isArray(body.guests) ? body.guests.slice(0, 10) : [];
    const safePlayers = players.map((player) => ({ name: String(player?.name || '').slice(0, 100), blockNo: String(player?.blockNo || '').slice(0, 30), flatNo: String(player?.flatNo || '').slice(0, 30) }));
    if (body.guests?.length > 10) return json(400, {error:'Maximum 10 guest passes.'});
    if (!/^\d{4}-\d{2}-\d{2}-\d{2}:\d{2}$/.test(slotId)) return json(400, { error: 'Invalid slot' });

    const { db } = actor;
    const [userSnap, slotSnap, lockSnap, bookingSnap, settingsSnap] = await Promise.all([
      db.collection('users').doc(actor.uid).get(),
      db.collection('slots').doc(slotId).get(),
      db.collection('locks').doc(slotId).get(),
      db.collection('bookings').doc(`booking_${slotId}`).get(),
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
    if (!lockSnap.exists || lockSnap.get('uid') !== actor.uid || Date.now() - (lockSnap.get('timestamp') || 0) > 18 * 60 * 1000) return json(409, { error: 'Slot reservation expired. Please select the slot again.' });
    if (bookingSnap.exists && bookingSnap.get('status') !== 'cancelled') return json(409, { error: 'Slot is already booked' });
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
    // A schedule edit can change the start time (and therefore the lock ID)
    // while a player still has an active payment session for the old interval.
    const orders = await db.collection('cashfree_orders').where('slot.date', '==', date).get();
    const active = orders.docs.filter(d => d.get('status') === 'created' &&
      Date.now() - d.get('createdAt') < 16 * 60 * 1000 &&
      d.get('slot.startTime') < slot.endTime && d.get('slot.endTime') > startTime);
    if (active.some(d => d.get('slotId') !== slotId))
      return json(409,{error:'Another checkout is in progress for this time. Please try again later.'});
    const existing = active.find(d => d.get('uid') === actor.uid);
    if (existing) {
        if (existing.get('slot.endTime') !== slot.endTime || Object.keys(pricing).some(key => existing.get('pricing')?.[key] !== pricing[key]) || existing.get('amount') !== expectedAmount || JSON.stringify(existing.get('guests').map(g=>g.name)) !== JSON.stringify(safeGuests.map(g=>g.name)) || existing.get('cashfreeEnvironment') !== cashfreeConfig().env)
          return json(409,{error:'An earlier checkout is still active. Wait for it to expire.'});
        return json(200, { order_id: existing.id, payment_session_id: existing.get('paymentSessionId') });
    }

    const customer = userSnap.data();
    const phone = String(customer.phone || '').replace(/\D/g, '').slice(-10);
    if (phone.length !== 10) return json(400, { error: 'Add a valid 10-digit phone number to your profile before paying.' });
    const orderId = `ltt_${crypto.randomUUID().replaceAll('-', '')}`;
    const cfOrder = await cashfreeRequest('/orders', {
      method: 'POST',
      headers: { 'x-idempotency-key': crypto.randomUUID(), 'x-request-id': crypto.randomUUID() },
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
    await db.collection('cashfree_orders').doc(orderId).create({
      uid: actor.uid,
      slotId,
      slot: { slotId, date: slot.date, startTime: slot.startTime, endTime: slot.endTime },
      players: safePlayers,
      guests: safeGuests,
      pricing,
      amount: expectedAmount,
      paymentSessionId: cfOrder.payment_session_id,
      cashfreeEnvironment: cashfreeConfig().env,
      status: 'created',
      createdAt: Date.now(),
    });
    return json(200, { order_id: orderId, payment_session_id: cfOrder.payment_session_id });
  } catch (error) {
    console.error('Cashfree order creation failed:', error.message);
    return json(error.status || 500, { error: error.message || 'Could not create payment order' });
  }
};
