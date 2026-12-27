const crypto = require('crypto');
const { firebaseAdmin } = require('./_cashfree');

function html(status, title, detail, fields = []) {
  const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const rows = fields.map(([label, value]) => `<div class="row"><span>${safe(label)}</span><strong>${safe(value)}</strong></div>`).join('');
  const color = status === 'verified' ? '#08764b' : '#a32929';
  return `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Receipt verification · Lake Town Turf</title><style>body{margin:0;background:#f1f5f3;color:#17231e;font:16px system-ui,sans-serif}.card{max-width:520px;margin:9vh auto;padding:28px;background:white;border:1px solid #dce7e1;border-radius:20px;box-shadow:0 12px 40px #1232}.brand{color:#08764b;font-weight:750;letter-spacing:.04em}.badge{display:inline-block;margin:22px 0 8px;background:${color};color:white;border-radius:999px;padding:8px 14px;font-size:14px;font-weight:700}.row{display:flex;justify-content:space-between;gap:20px;padding:13px 0;border-bottom:1px solid #edf1ef}.row span{color:#68746e}.row strong{text-align:right}.foot{margin-top:22px;color:#68746e;font-size:13px}@media(max-width:600px){.card{margin:18px;padding:22px}}</style><main class="card"><div class="brand">LAKE TOWN TURF</div><div class="badge">${status === 'verified' ? 'PAYMENT VERIFIED' : 'NOT VERIFIED'}</div><h1>${safe(title)}</h1><p>${safe(detail)}</p>${rows}<p class="foot">This result was retrieved from the Lake Town Turf booking system.</p></main></html>`;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return { statusCode: 405, body: 'Method not allowed' };
  try {
    const token = String(event.queryStringParameters?.token || '');
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return { statusCode: 400, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, body: html('invalid', 'Receipt not verified', 'This QR code is invalid or incomplete.') };
    const { db } = firebaseAdmin();
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const receipt = await db.collection('receipt_verifications').doc(tokenHash).get();
    const bookingDoc = receipt.exists ? await db.collection('bookings').doc(receipt.get('bookingId')).get() : null;
    const booking = bookingDoc?.data();
    const order = booking?.cashfreeOrderId ? await db.collection('cashfree_orders').doc(booking.cashfreeOrderId).get() : null;
    const valid = !!booking && order?.get('status') === 'verified' && order.get('receiptToken') === token &&
      order.get('paymentId') === booking.cashfreePaymentId && order.get('uid') === booking.uid &&
      order.get('amount') === booking.amount && order.get('slot.date') === booking.date &&
      order.get('slot.startTime') === booking.startTime && order.get('slot.endTime') === booking.endTime && booking.paymentStatus === 'paid' && ['confirmed', 'completed'].includes(booking.status) && !!booking.cashfreeOrderId && !!booking.cashfreePaymentId;
    let fields = [];
    if (valid) {
      const user = await db.collection('users').doc(booking.uid).get();
      fields = [
        ['Receipt number', booking.cashfreePaymentId],
        ['Player', user.get('name') || 'Lake Town Turf member'],
        ['Flat', user.get('flatNo') || 'N/A'],
        ['Booking', `${booking.date} · ${booking.startTime}–${booking.endTime}`],
        ['Amount', `₹${Number(booking.amount).toFixed(2)}`],
        ['Booking status', booking.status.replaceAll('_', ' ')],
      ];
    }
    const test = valid && order.get('cashfreeEnvironment') !== 'production';
    const start = Date.parse(booking?.date + 'T' + booking?.startTime + ':00+05:30');
    let end = Date.parse(booking?.date + 'T' + booking?.endTime + ':00+05:30');
    if (end <= start) end += 86400000;
    const ok = valid && !test && booking.status === 'confirmed' && Date.now() >= start - 1800000 && Date.now() < end;
    if (event.queryStringParameters?.format === 'json') return {
      statusCode:200, headers:{'content-type':'application/json','cache-control':'no-store'},
      body:JSON.stringify({ok,title: !valid ? 'Receipt not verified' : test ? 'Test payment – no entry' : ok ? 'Confirmed for this slot' : 'Outside entry window',
        details:valid ? fields.map(([k,v])=>k+'  '+v).join('\n\n') : 'No confirmed paid booking matches this code.'})
    };
    if (test) return {statusCode:200,headers:{'content-type':'text/html','cache-control':'no-store'},body:html('invalid','Test payment','Sandbox receipt only. No entry.',fields)};
    return { statusCode: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, body: html(valid ? 'verified' : 'invalid', valid ? 'Receipt is genuine' : 'Receipt not verified', valid ? 'Compare the receipt with these official details. Any edited date, slot, player, flat, or amount will not match.' : 'No current paid booking matches this QR code.', fields) };
  } catch (error) {
    console.error('Receipt verification unavailable:', error.message);
    return { statusCode: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, body: html('invalid', 'Verification unavailable', 'Please try again or contact the turf office.') };
  }
};
