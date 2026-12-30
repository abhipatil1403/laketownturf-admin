// Per warm instance. Only non-mutating gateway reads pass through this guard.
function readBreaker(now = Date.now) {
  let failures = 0, retryAfter = 0, probing = false;
  return async read => {
    if (now() < retryAfter || probing) {
      throw Object.assign(new Error('Payment status temporarily unavailable. Try again shortly.'), {status:503});
    }
    if (retryAfter) probing = true;
    try {
      const response = await read();
      if (response.status >= 500) {
        if (++failures >= 5) retryAfter = now()+5000;
      } else {
        failures = 0;
        retryAfter = 0;
      }
      return response;
    } catch (error) {
      if (++failures >= 5) retryAfter = now()+5000;
      throw error;
    } finally { probing = false; }
  };
}
module.exports = {readBreaker};
