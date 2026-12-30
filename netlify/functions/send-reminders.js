const { dateLabel, timeLabel } = require('./_notificationText.cjs');
const { schedule } = require('@netlify/functions');
const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { FieldValue, getFirestore } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');

// Initialize Firebase Admin SDK once
if (getApps().length === 0) {
  const envVar = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (envVar) {
    try {
      const serviceAccount = JSON.parse(envVar);
      initializeApp({
        credential: cert(serviceAccount)
      });
      console.log('Firebase Admin initialized successfully.');
    } catch (err) {
      console.error('Failed to initialize Firebase Admin:', err.message);
    }
  } else {
    console.warn('FIREBASE_SERVICE_ACCOUNT env variable is not set.');
  }
}

const handler = async (event) => {
  console.log("Running scheduled reminder check...");
  if (getApps().length === 0) {
    console.error('Firebase Admin not initialized. Exiting.');
    return { statusCode: 500 };
  }

  const db = getFirestore();
  const messaging = getMessaging();
  const now = new Date();
  
  try {
    // Generate IST date strings for today and tomorrow to handle timezone overlaps
    const todayStr = new Date(now.getTime() + 5.5 * 60 * 60000).toISOString().split('T')[0];
    const tomorrowStr = new Date(now.getTime() + 29.5 * 60 * 60000).toISOString().split('T')[0];
    
    // Fetch all confirmed bookings for today and tomorrow
    const bookingsSnapshot = await db.collection('bookings')
      .where('date', 'in', [todayStr, tomorrowStr])
      .get();
      
    const profiles = new Map();
    const promises = [];
    
    bookingsSnapshot.forEach(doc => {
      const booking = doc.data();
      if (booking.refundInProgress || booking.paymentStatus?.startsWith('refund') || !['confirmed', 'CONFIRMED'].includes(booking.status)) return;
      
      const remindersSent = booking.remindersSent || {};
      
      // Legacy support: if the old flag is set, assume 30/15 are done to prevent duplicate spam
      if (booking.reminderSent === true && Object.keys(remindersSent).length === 0) {
        remindersSent.thirtyMin = true;
        remindersSent.fifteenMin = true;
      }

      // Current bookings store a local HH:mm startTime. Keep the old ID format
      // as a fallback for records written by earlier app versions.
      let timeMatch = /^(\d{1,2}):(\d{2})$/.exec(booking.startTime || '');
      if (!timeMatch) timeMatch = /-(\d{1,2}):(\d{2})$/.exec(booking.slotId || '');
      if (!timeMatch) {
        const legacyParts = /(?:^|_)slot_(\d{1,2})_(\d{1,2})$/.exec(booking.slotId || '');
        if (legacyParts) timeMatch = [legacyParts[0], legacyParts[1], legacyParts[2]];
      }
      if (!timeMatch) return;
      const hour = Number(timeMatch[1]);
      const min = Number(timeMatch[2]);
      if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(min) || min < 0 || min > 59) return;
      
      const [year, month, day] = booking.date.split('-').map(Number);
      if (![year, month, day].every(Number.isInteger)) return;
      
      // Calculate UTC time of the slot start (assuming the slot time is in IST)
      const slotStartTimeUTC = new Date(Date.UTC(year, month - 1, day, hour - 5, min - 30));
      
      const timeDiffMs = slotStartTimeUTC.getTime() - now.getTime();
      const timeDiffMins = timeDiffMs / 60000;
      
      const left = require('./_memberAlerts.cjs').deadlineMinutes(slotStartTimeUTC.getTime(),booking.timestamp,now.getTime());
      let reminderType = null;
      // Check which time window we are in
      if (left && !remindersSent.deadline) {
        reminderType = 'deadline';
      } else if (timeDiffMins > 0 && timeDiffMins <= 15 && !remindersSent.fifteenMin) {
        reminderType = 'fifteenMin';
      } else if (timeDiffMins > 15 && timeDiffMins <= 30 && !remindersSent.thirtyMin) {
        reminderType = 'thirtyMin';
      } else if (timeDiffMins > 1400 && timeDiffMins <= 1440 && !remindersSent.twentyFourHour) {
        reminderType = 'twentyFourHour';
      }

      if (reminderType) {
        const deadline = reminderType === "deadline";
        const showReceipt = !deadline && timeDiffMins <= 30 && !!booking.cashfreeOrderId;
        const title = deadline ? 'Plans changed?' : timeDiffMins <= 30 ? 'Your match starts soon' : 'Upcoming match';
        const body = deadline ? 'About '+left+' minutes left to cancel your booking for '+dateLabel(booking.date)+' at '+timeLabel(booking.startTime)+'.' : dateLabel(booking.date)+' · '+timeLabel(hour+':'+min)+' IST. ' +
          (showReceipt ? 'Tap to view your receipt.' : 'Tap to view your booking.');
        promises.push((async () => {
          try {
            // Fetch user to get FCM token
            const userRef = db.collection('users').doc(booking.uid);
            if (!profiles.has(booking.uid)) profiles.set(booking.uid, userRef.get());
            const userDoc = await profiles.get(booking.uid);
            if (userDoc.get("authDisabled")) return;
            const token = userDoc.exists ? userDoc.data().fcmToken : null;
            if (!token || userDoc.data().notificationPreferences?.[deadline?'deadline':'match']===false) return;

            await require('./_push.cjs').send(messaging, booking.uid, {
              token,
              notification: { title, body },
              data: { link: 'laketownturf://bookings?bookingId=' + encodeURIComponent((showReceipt ? 'receipt:' : '') + doc.id), kind: deadline?'cancellation_deadline':'booking_reminder' }
            });
            await db.collection('bookings').doc(doc.id).update({
              [`remindersSent.${reminderType}`]: true
            });
            console.log(`[${reminderType}] sent to user ${booking.uid} for slot ${booking.slotId}`);
          } catch (e) {
            if (e.code === 'messaging/registration-token-not-registered' ||
                e.code === 'messaging/invalid-registration-token') {
              await db.collection('users').doc(booking.uid).update({ fcmToken: FieldValue.delete() });
            }
            console.error(`Failed to process ${reminderType} reminder for booking ${doc.id}:`, e);
          }
        })());
      }
    });
    
    await Promise.all(promises);
    return { statusCode: 200 };
  } catch (error) {
    console.error("Error in reminder scheduled function:", error);
    return { statusCode: 500 };
  }
};

exports.handler = schedule('*/5 * * * *', handler);
