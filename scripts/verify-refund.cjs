const {cashfreeRequest,cashfreeConfig} = require('../netlify/functions/_cashfree');
const {createHash} = require('node:crypto');

// Read-only verification after a fresh test booking is cancelled through the app.
async function verify(order) {
  if (cashfreeConfig().env !== 'sandbox' || !/^ltt_[0-9a-f]{32}$/.test(order)) throw new Error();
  const id = 'ltt_' + createHash('sha256').update('lake-town-turf-refund:' + order).digest('hex').slice(0,32);
  const [payment,refund] = await Promise.all([
    cashfreeRequest('/orders/' + order), cashfreeRequest('/orders/' + order + '/refunds/' + id)
  ]);
  if (payment.order_id !== order || refund.order_id !== order || refund.refund_id !== id ||
      !(Number(payment.order_amount)>0) || Number(payment.order_amount)!==Number(refund.refund_amount) ||
      refund.refund_status !== 'SUCCESS') throw new Error();
  console.log('Cashfree confirmed the full sandbox refund.');
}
verify(process.argv[2]).catch(e=>{
  console.error('Full sandbox refund not verified.',e.status || '');
  process.exitCode=1;
});
