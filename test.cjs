const Razorpay = require('razorpay');

const instance = new Razorpay({
  key_id: 'rzp_test_T8LwIc2bfYCGnG',
  key_secret: 'ndkVd6zOwrpzrvWKer58BV44',
});

instance.orders.create({
  amount: 20000,
  currency: "INR",
  receipt: "test_receipt"
}).then(console.log).catch(err => console.error(JSON.stringify(err, null, 2)));
