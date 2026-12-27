# Lake Town Turf Admin

## Cashfree sandbox setup

Android checkout is configured for Cashfree Sandbox. Add these values to the Netlify site's environment variables before deploying payment functions:

- `CASHFREE_CLIENT_ID`: Cashfree test App ID
- `CASHFREE_CLIENT_SECRET`: Cashfree test Secret Key
- `CASHFREE_ENV`: `sandbox`
- `CASHFREE_WEBHOOK_SECRET`: webhook secret from the Cashfree sandbox webhook configuration
- `FIREBASE_SERVICE_ACCOUNT`: the existing Firebase service-account JSON used by admin functions

Register this URL in Cashfree sandbox for successful payment and refund status events:

`https://lake-town-turf-admin.netlify.app/.netlify/functions/cashfree-webhook`

Keep the Cashfree secrets in Netlify only. Never put them in Android, the browser bundle, or source control. The app requests a payment session from the server. The server checks the Cashfree order and successful payment before creating a booking.

The receipt QR opens the server verifier at `/.netlify/functions/verify-receipt?token=…`. It checks a random receipt token against server-only records and shows the booking details stored by the system.

## Deploy after adding the keys

1. Build the admin site with `npm run build`.
2. Deploy the Netlify site and functions.
3. Deploy the Firestore rules from `firestore.rules`.
4. Build and install the Android release APK.
5. In Cashfree sandbox, run a successful payment, a failed/cancelled payment, and a refund. Scan the generated receipt QR and compare the date, slot, player, flat, and amount with the printed receipt.
