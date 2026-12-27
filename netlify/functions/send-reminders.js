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
      
    const promises = [];
    
    bookingsSnapshot.forEach(doc => {
      const booking = doc.data();
      if (!['confirmed', 'CONFIRMED'].includes(booking.status)) return;
      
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
      
      let reminderType = null;
      let title = '';
      let body = '';
      
      const formattedHour = hour > 12 ? hour - 12 : (hour === 0 ? 12 : hour);
      const formattedMin = min === 0 ? '00' : min;
      const amPm = hour >= 12 ? 'PM' : 'AM';
      const timeString = `${formattedHour}:${formattedMin} ${amPm}`;

      // Check which time window we are in
      if (timeDiffMins > 0 && timeDiffMins <= 15 && !remindersSent.fifteenMin) {
        reminderType = 'fifteenMin';
        title = 'Match Starts Soon! ⚽🏃‍♂️';
        body = `Get ready! Your turf slot starts in ${Math.round(timeDiffMins)} minutes!`;
      } else if (timeDiffMins > 15 && timeDiffMins <= 30 && !remindersSent.thirtyMin) {
        reminderType = 'thirtyMin';
        title = 'Turf Slot in 30 Mins ⏰';
        body = `Time to lace up! Your match starts in ${Math.round(timeDiffMins)} minutes.`;
      } else if (timeDiffMins > 1400 && timeDiffMins <= 1440 && !remindersSent.twentyFourHour) {
        reminderType = 'twentyFourHour';
        title = 'Tomorrow\'s Turf Booking 📅';
        body = `Just a heads-up! Your slot is booked for tomorrow at ${timeString}.`;
      }

      if (reminderType) {
        promises.push((async () => {
          try {
            // Fetch user to get FCM token
            const userRef = db.collection('users').doc(booking.uid);
            const userDoc = await userRef.get();
            const token = userDoc.exists ? userDoc.data().fcmToken : null;
            if (!token) return;

            await messaging.send({
              token,
              notification: { title, body: timeDiffMins <= 30 && booking.cashfreeOrderId ? body + ' Tap to have your receipt ready.' : body },
              data: { link: 'laketownturf://bookings?bookingId=' + encodeURIComponent((timeDiffMins <= 30 && booking.cashfreeOrderId ? 'receipt:' : '') + doc.id), kind: "booking_reminder" }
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
