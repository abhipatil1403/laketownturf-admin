const {authenticate,json}=require('./_cashfree');
const {legacy}=require('./_legacy.cjs');

exports.handler=async event=>{
  if(event.httpMethod!=='POST') return json(405,{});
  try {
    const actor=await authenticate(event);
    if(!actor) return json(401,{});
    const {paymentId}=JSON.parse(event.body||'{}');
    if(!/^pay_[a-zA-Z0-9]{6,64}$/.test(paymentId)) return json(400,{});
    return await legacy(actor.db,paymentId,actor.uid);
  } catch(e) {
    console.error('Historical refund needs review',e.code);
    return json(503,{reason:'review'});
  }
};
