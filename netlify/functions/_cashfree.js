const { getApps, initializeApp, cert } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const crypto = require('crypto');

function firebaseAdmin() {
  if (getApps().length === 0) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT is not configured');
    initializeApp({ credential: cert(JSON.parse(raw)) });
  }
  return { auth: getAuth(), db: getFirestore() };
}

async function authenticate(event, requireAdmin = false) {
  const header = event.headers?.authorization || event.headers?.Authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;
  const { auth, db } = firebaseAdmin();
  let decoded;
  try { decoded = await auth.verifyIdToken(match[1], true); }
  catch (error) {
    if (['auth/user-disabled','auth/user-not-found','auth/id-token-expired','auth/id-token-revoked','auth/invalid-id-token','auth/argument-error'].includes(error.code)) return null;
    throw error;
  }
  if (requireAdmin) {
    const user = await db.collection('users').doc(decoded.uid).get();
    if (user.get('role') !== 'admin') return null;
  }
  return { uid: decoded.uid, db, authTime: decoded.auth_time };
}

function cashfreeConfig() {
  const id = process.env.CASHFREE_CLIENT_ID;
  const secret = process.env.CASHFREE_CLIENT_SECRET;
  const env = (process.env.CASHFREE_ENV || 'sandbox').toLowerCase();
  if (!id || !secret) throw new Error('Cashfree test keys are not configured');
  if (!['sandbox', 'production'].includes(env)) throw new Error('CASHFREE_ENV must be sandbox or production');
  return { id, secret, base: env === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg', env };
}

const guardRead = require('./_readBreaker.cjs').readBreaker();
async function cashfreeRequest(path, options = {}) {
  const cfg = cashfreeConfig();
  const send = options.method === 'POST' && path.endsWith('/refunds')
    ? require('./_refundTransport.cjs').postRefund : fetch;
  const read = !options.method || options.method === "GET";
  const request = () => send(`${cfg.base}${path}`, {
    ...(read ? {signal:AbortSignal.timeout(10000)} : {}),
    ...options,
    headers: {
      'x-client-id': cfg.id,
      'x-client-secret': cfg.secret,
      'x-api-version': '2025-01-01',
      accept: 'application/json',
      'content-type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const response = read ? await guardRead(request) : await request();
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  if (!response.ok) {
    const error = new Error(data.message || data.type || `Cashfree returned ${response.status}`);
    error.status = response.status;
    error.gatewayCode = data.code;
    throw error;
  }
  return data;
}

async function finalizeCashfreePayment(db, orderId, cfOrder, payments) {
  const orderRef = db.collection('cashfree_orders').doc(orderId);
  const orderSnap = await orderRef.get();
  if (!orderSnap.exists) throw new Error('Cashfree order is not registered with this app');
  const order = orderSnap.data();
  if (order.status === 'verified' && order.receiptToken) return { order, paymentId: order.paymentId, receiptToken: order.receiptToken };
  const successful = Array.isArray(payments) ? payments.find((payment) => payment.payment_status === 'SUCCESS') : null;
  if (cfOrder.order_status !== 'PAID' || Number(cfOrder.order_amount) !== Number(order.amount) || !successful?.cf_payment_id) {
    throw new Error('Cashfree has not confirmed this payment');
  }
  const receiptToken = crypto.randomBytes(32).toString('base64url');
  const bookingId = `booking_${order.slotId}`;
  const bookingRef = db.collection('bookings').doc(bookingId);
  const receiptRef = db.collection('receipt_verifications').doc(crypto.createHash('sha256').update(receiptToken).digest('hex'));
  const lockRef = db.collection('locks').doc(order.slotId);
  await db.runTransaction(async (tx) => {
    const [freshOrder, bookingSnap, lockSnap] = await Promise.all([tx.get(orderRef), tx.get(bookingRef), tx.get(lockRef)]);
    if (!freshOrder.exists) throw new Error('Payment order disappeared');
    if (freshOrder.get('status') === 'verified') return;
    if (bookingSnap.exists && bookingSnap.get('status') !== 'cancelled') throw new Error('Payment was received, but the slot already has a booking. Contact the office for reconciliation.');
    if (!lockSnap.exists || lockSnap.get('uid') !== order.uid) throw new Error('Payment was received after the slot reservation expired. Contact the office for reconciliation.');
    const { slotId, date, startTime, endTime } = order.slot;
    tx.set(db.collection('slot_occupancy').doc(bookingId), { slotId, date, startTime, endTime });
    if (bookingSnap.exists && bookingSnap.get('status') === 'cancelled') {
      const archive = db.collection('bookings').doc();
      tx.create(archive, {...bookingSnap.data(), bookingId:archive.id});
    }
    tx.set(bookingRef, {
      bookingId, uid: order.uid, slotId: order.slot.slotId, date: order.slot.date,
      startTime: order.slot.startTime, endTime: order.slot.endTime,
      status: 'pending_verification', paymentStatus: 'paid', amount: order.amount, pricing: order.pricing ?? null,
      timestamp: Date.now(), players: order.players, guests: order.guests,
      cashfreeOrderId: orderId, cashfreePaymentId: String(successful.cf_payment_id),
    });
    tx.create(receiptRef, { orderId, uid: order.uid, bookingId, createdAt: FieldValue.serverTimestamp() });
    tx.update(orderRef, { status: 'verified', paymentId: String(successful.cf_payment_id), receiptToken, verifiedAt: FieldValue.serverTimestamp() });
    tx.delete(lockRef);
  }).catch(async error=>{
    await require('./_memberAlerts.cjs').paymentWarning(db,orderRef)
      .catch(e=>console.error('Payment warning unavailable',e.code));
    throw error;
  });
  const finalOrder = await orderRef.get();
  return { order: finalOrder.data(), paymentId: finalOrder.get('paymentId'), receiptToken: finalOrder.get('receiptToken') };
}

function json(statusCode, body) {
  return { statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) };
}

module.exports = { firebaseAdmin, authenticate, cashfreeConfig, cashfreeRequest, finalizeCashfreePayment, json, FieldValue };
