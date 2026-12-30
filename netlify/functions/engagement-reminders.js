const { dateLabel, timeLabel, countLabel } = require('./_notificationText.cjs');
const { schedule } = require('@netlify/functions');
const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { FieldValue, Timestamp, getFirestore } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');

if (getApps().length === 0) {
  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (serviceAccountJson) {
    try {
      initializeApp({ credential: cert(JSON.parse(serviceAccountJson)) });
    } catch (error) {
      console.error('Could not initialize Firebase Admin for engagement reminders:', error.message);
    }
  }
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const PROFILE_REMINDER_AFTER_MS = 2 * 60 * 60 * 1000;
const BADGE_MILESTONES = [
  [1, 'first_booking', 'First Booking'],
  [5, 'bookings_5', 'High Five'],
  [10, 'bookings_10', 'Perfect Ten'],
  [25, 'bookings_25', 'Quarter Century'],
  [50, 'bookings_50', 'Golden Fifty'],
  [100, 'bookings_100', 'Century Booker'],
  [250, 'bookings_250', 'Turf Legend'],
];

function istParts(date) {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

function dateKey(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function weekStartKey(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - mondayOffset);
  return dateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function shiftWeek(key, amount) {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount * 7);
  return dateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function bookingSession(booking, nowMs) {
  if (!['confirmed', 'completed'].includes(String(booking.status || '').toLowerCase())) return null;
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(booking.date || '');
  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(booking.startTime || '');
  const endMatch = /^(\d{1,2}):(\d{2})$/.exec(booking.endTime || '');
  if (!dateMatch || !timeMatch || !endMatch) return null;

  const [, year, month, day] = dateMatch.map(Number);
  const [, startHour, startMinute] = timeMatch.map(Number);
  const [, endHour, endMinute] = endMatch.map(Number);
  let endDay = day;
  if (endHour * 60 + endMinute <= startHour * 60 + startMinute) endDay += 1;
  const endUtcMs = Date.UTC(year, month - 1, endDay, endHour, endMinute) - IST_OFFSET_MS;
  if (endUtcMs > nowMs) return null;
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return {
    date: dateKey(year, month, day),
    week: weekStartKey(year, month, day),
    minutes: (endDay-day)*1440 + endHour*60 + endMinute - startHour*60 - startMinute,
    startHour,
    weekend: dayOfWeek === 0 || dayOfWeek === 6,
    guests: Array.isArray(booking.guests) ? booking.guests.length : 0,
  };
}

function earnedBadges(bookings, nowMs) {
  const counted = bookings.filter((booking) => ['confirmed', 'completed'].includes(String(booking.status || '').toLowerCase()));
  const sessions = counted.map((booking) => bookingSession(booking, nowMs)).filter(Boolean);
  const guestCount = sessions.reduce((sum, session) => sum + session.guests, 0);
  const earned = BADGE_MILESTONES
    .filter(([target]) => counted.length >= target)
    .map(([, id, title]) => ({ id, title }));

  const additional = [
    [sessions.filter((session) => session.weekend).length >= 10, 'weekend_warrior', 'Weekend Warrior'],
    [sessions.filter((session) => session.startHour < 12).length >= 10, 'early_bird', 'Early Bird'],
    [sessions.filter((session) => session.startHour >= 18).length >= 10, 'night_owl', 'Night Owl'],
    [guestCount >= 10, 'team_captain', 'Team Captain'],
    [sessions.length >= 50, 'regular_player', 'Regular Player'],
  ];
  additional.forEach(([unlocked, id, title]) => {
    if (unlocked) earned.push({ id, title });
  });
  return { earned, sessions, counted };
}

async function claimEvent(db, eventId) {
  const ref = db.collection('notification_delivery').doc(eventId);
  const acquired = await db.runTransaction(async (transaction) => {
    const existing = await transaction.get(ref);
    if (existing.exists) return false;
    transaction.create(ref, { state: 'sending', createdAt: Timestamp.now() });
    return true;
  });
  return acquired ? ref : null;
}

async function initializeBadgeBaseline(db, userDoc, earned) {
  return db.runTransaction(async (transaction) => {
    const currentUser = await transaction.get(userDoc.ref);
    if (currentUser.get('engagementNotificationsInitialized') === true) return false;
    transaction.update(userDoc.ref, { engagementNotificationsInitialized: true });
    earned.forEach((badge) => {
      const ref = db.collection('notification_delivery').doc(`badge_${userDoc.id}_${badge.id}`);
      transaction.set(ref, { state: 'baseline', createdAt: Timestamp.now() });
    });
    return true;
  });
}

async function claimNewBadges(db, userId, earned) {
  if (earned.length === 0) return [];
  const candidates = earned.map((badge) => ({
    badge,
    ref: db.collection('notification_delivery').doc(`badge_${userId}_${badge.id}`),
  }));
  return db.runTransaction(async (transaction) => {
    const snapshots = await Promise.all(candidates.map(({ ref }) => transaction.get(ref)));
    const fresh = candidates.filter((_, index) => !snapshots[index].exists);
    fresh.forEach(({ ref }) => transaction.create(ref, { state: 'sending', createdAt: Timestamp.now() }));
    return fresh;
  });
}

async function sendClaimed(db, messaging, eventRefs, message) {
  if (eventRefs.length === 0) return false;
  try {
    await require('./_push.cjs').send(messaging, message.recipientUid, message);
    const batch = db.batch();
    eventRefs.forEach((ref) => batch.set(ref, { state: 'sent', sentAt: Timestamp.now() }, { merge: true }));
    await batch.commit();
    return true;
  } catch (error) {
    const batch = db.batch();
    eventRefs.forEach((ref) => batch.delete(ref));
    await batch.commit();
    if (error.code === 'messaging/registration-token-not-registered' ||
        error.code === 'messaging/invalid-registration-token') {
      console.warn('Removed a stale FCM delivery claim after token rejection.');
    } else {
      console.error('Engagement notification failed:', error.message);
    }
    return false;
  }
}

async function processProfileReminders(db, messaging, nowMs) {
  const targets = await db.collection('profile_reminder_targets').get();
  for (const targetDoc of targets.docs) {
    const target = targetDoc.data();
    const createdAtMs = target.createdAt?.toMillis?.();
    if (!target.fcmToken || target.reminderSentAt || !createdAtMs || nowMs - createdAtMs < PROFILE_REMINDER_AFTER_MS) continue;

    const userDoc = await db.collection('users').doc(targetDoc.id).get();
    if (userDoc.exists) {
      const user = userDoc.data();
      const complete = Boolean(user.name?.trim() && user.phone?.trim() &&
        (user.type === 'outsider' ? user.address?.trim() : user.flatNo?.trim() && user.flatNo !== 'N/A'));
      if (complete) {
        await targetDoc.ref.delete();
        continue;
      }
    }

    const eventRef = await claimEvent(db, `profile_${targetDoc.id}`);
    if (!eventRef) continue;
    const sent = await sendClaimed(db, messaging, [eventRef], {
      recipientUid: targetDoc.id, token: target.fcmToken,
      notification: {
        title: 'Your Lake Town Turf profile is waiting',
        body: 'Complete Player Details to request office approval.',
      },
      data: { link: 'laketownturf://complete_profile', kind: 'profile_reminder' },
    });
    if (sent) await targetDoc.ref.set({ reminderSentAt: FieldValue.serverTimestamp() }, { merge: true });
  }
}

async function processPlayerEngagement(db, messaging, now) {
  const nowMs = now.getTime();
  const local = istParts(now);
  const currentWeek = weekStartKey(local.year, local.month, local.day);
  const previousWeek = shiftWeek(currentWeek, -1);
  const isSundayReminderWindow = local.weekday === 0 && local.hour === 10 && local.minute < 15;

  const today = dateKey(local.year,local.month,local.day);
  const daytime = local.hour >= 9 && local.hour < 21;
  const openings = await db.collection('bookings').where('date','>=',today).get();
  const occupied = new Set(openings?.docs.filter(d=>d.get('status')!=='cancelled').map(d=>d.get('slotId')));
  const general = db.doc('settings/general');
  const settings = (await general.get()).data() ?? {};
  const { windows } = require('./_schedule');
  const history = settings.streakDays ?? {};
  const startMs = slot => Date.parse(slot.date+'T'+slot.startTime+':00+05:30');
  const todaySlots = windows(settings,today);
  // Once a slot started on an open day, a later pause cannot erase it.
  const opened = history[today] === true || todaySlots.some(s=>startMs(s)<=nowMs);
  if (history[today] !== opened) {
    history[today] = opened;
    await general.set({streakDays:{[today]:opened}}, {merge:true});
  }
  const nextSlot = isSundayReminderWindow && todaySlots.find(s=>startMs(s)>nowMs+1800000 &&
    !openings.docs.some(d=>d.get('date')===today && d.get('status')!=='cancelled' &&
      d.get('startTime')<s.endTime && d.get('endTime')>s.startTime));
  const closedWeeks = new Map();
  function closedWeek(week) {
    if (closedWeeks.has(week)) return closedWeeks.get(week);
    const closed = Array.from({length:7},(_,i)=>new Date(Date.parse(week)+i*86400000).toISOString().slice(0,10)).every(date=>{
      if (date<today && typeof history[date]==='boolean') return !history[date];
      if (history[date]) return false;
      if (date<currentWeek && !settings.dateOverrides?.[date] &&
          !(settings.maintenanceMode && settings.maintenanceStartDate && settings.maintenanceEndDate &&
            settings.maintenanceStartDate<=date && settings.maintenanceEndDate>=date)) return false;
      return windows(settings,date).length===0;
    });
    closedWeeks.set(week,closed);
    return closed;
  }
  function streakFrom(cursor,weeks,officeWeeks) {
    let count=0;
    const first = [...weeks].sort()[0];
    while (first && cursor>=first) {
      if (weeks.has(cursor)) count++;
      else if (!officeWeeks.has(cursor) && !closedWeek(cursor)) break;
      cursor=shiftWeek(cursor,-1);
    }
    return count;
  }
  const available = openings?.docs.map(d=>d.data()).filter(b=>b.status==='cancelled' && require('./_schedule').scheduledSlot(settings,b.date,b.startTime)?.endTime === b.endTime && !!b.endTime && !openings.docs.some(d=>d.get('date')===b.date && d.get('status')!=='cancelled' && d.get('startTime')<b.endTime && d.get('endTime')>b.startTime) && !occupied.has(b.slotId) &&
    b.slotId && Date.parse(b.date+'T'+b.startTime+':00+05:30') > nowMs+1800000) || [];
  const affected=new Map();
  for (const doc of openings.docs) {
    const b=doc.data();
    if (!['confirmed','pending_verification'].includes(b.status) || !b.endTime ||
        !(Date.parse(b.date+'T'+b.startTime+':00+05:30')>nowMs)) continue;
    if (windows(settings,b.date).some(r=>r.start===b.startTime && r.end===b.endTime)) continue;
    if(!affected.has(b.uid)) affected.set(b.uid,[]);
    affected.get(b.uid).push(doc);
  }
  // Keep closures on the 15 minute cadence. Compute stats hourly or when a
  // new cancellation may trigger a personalised opening alert.
  const statsDue=local.minute<15 || (daytime && available.some(b=>b.cancelledAt>=nowMs-900000));
  const usersSnapshot=statsDue ? await db.collection('users').where('status','==','active').get() :
    {docs:affected.size ? await db.getAll(...[...affected.keys()].filter(Boolean).map(uid=>db.collection('users').doc(uid))) : []};
  const bookingsByUid=new Map();
  if(statsDue){
    const history=await db.collection('bookings')
      .where('status','in',['confirmed','completed','CONFIRMED','COMPLETED','cancelled'])
      .select('uid','date','startTime','endTime','status','cancelledByOffice','guests','players','amount','slotId').get();
    history.forEach(doc=>{
      const booking=doc.data();
      if(!booking.uid) return;
      if(!bookingsByUid.has(booking.uid)) bookingsByUid.set(booking.uid,[]);
      bookingsByUid.get(booking.uid).push(booking);
    });
  }
  const processUser = async (userDoc) => {
    const user = userDoc.data();
    if (!user || user.authDisabled || user.status!=='active') return;
    const bookings = bookingsByUid.get(userDoc.id) || [];
    const prefs = user.notificationPreferences || {};
    if (user.fcmToken) {
      for (const doc of affected.get(userDoc.id) || []) {
        const b=doc.data();
        const ref=await claimEvent(db,'closure_'+doc.id+'_'+b.timestamp);
        if (ref) await sendClaimed(db,messaging,[ref],{recipientUid:userDoc.id,token:user.fcmToken,
          notification:{title:'Your booking needs attention',body:dateLabel(b.date)+' at '+timeLabel(b.startTime)+' is affected by a closure or schedule change. Contact the office.'},
          data:{kind:'closure',link:'laketownturf://bookings?bookingId='+encodeURIComponent(doc.id)}});
      }
    }
    if (!statsDue) return;
    const officeWeeks = new Set(bookings.filter(b=>b.status==='cancelled' && b.cancelledByOffice && b.date)
      .map(b=>weekStartKey(...b.date.split('-').map(Number))));
    const { earned, sessions, counted } = earnedBadges(bookings, nowMs);
    if (user.engagementNotificationsInitialized !== true) {
      // Seed existing achievements as already known so the first deployment does not
      // send a burst of historical badge notifications to every established player.
      await initializeBadgeBaseline(db, userDoc, earned);
    } else if (user.fcmToken) {
      const badgeEventRefs = await claimNewBadges(db, userDoc.id, earned);
      if (prefs.activity!==false && badgeEventRefs.length > 0) {
        const names = badgeEventRefs.map(({ badge }) => badge.title);
        const title = names.length === 1 ? 'New badge unlocked!' : `${names.length} new badges unlocked!`;
        const body = names.length === 1 ? `You earned ${names[0]}. See it in My Activity.`
          : `${names.slice(0, 2).join(' and ')}${names.length > 2 ? `, plus ${names.length - 2} more` : ''}. See your badges in My Activity.`;
        await sendClaimed(db, messaging, badgeEventRefs.map(({ ref }) => ref), {
          recipientUid: userDoc.id, token: user.fcmToken,
          notification: { title, body },
          data: { link: 'laketownturf://analytics', kind: 'badge_unlocked' },
        });
      }
    }

    if (user.fcmToken && daytime && sessions.length) {
      const uid = userDoc.id;
      const send = async (kind,key,title,body,path) => {
        const group = kind==='opening' ? 'opening' : ['recap','comeback'].includes(kind) ? 'engagement' : 'activity';
        if (prefs[group]===false) return;
        const ref = await claimEvent(db,[kind,uid,key].join('_'));
        if (ref) await sendClaimed(db,messaging,[ref],{recipientUid:userDoc.id,token:user.fcmToken,notification:{title,body},data:{kind,link:'laketownturf://'+path}});
      };
      const progress=require('./_memberAlerts.cjs').achievements(sessions,(w,weeks)=>streakFrom(w,weeks,officeWeeks));
      const changes=user.notificationRecords;
      if(!changes || progress.best>changes.best || progress.hours>changes.hours) {
        await userDoc.ref.update({notificationRecords:{
          best:Math.max(changes?.best||0,progress.best), hours:Math.max(changes?.hours||0,progress.hours)
        }});
      }
      if(changes && changes.best>0 && progress.best>changes.best)
        await send('best',progress.best,'A new personal best!', 'You’ve beaten your longest playing streak. '+progress.best+' weeks in a row!','analytics');
      if(changes && changes.hours<50 && progress.hours>=50)
        await send('hours',50,'50 hours on the turf!', 'That’s some serious dedication. See your playing time in My Activity.','analytics');
      const last = sessions.map(s=>s.date).sort().at(-1);
      const idle = (Date.parse(today)-Date.parse(last))/86400000;
      if (local.hour === 11 && local.day === 1) {
        const first = today.slice(0,7)+'-01';
        const month = new Date(Date.parse(first)-86400000).toISOString().slice(0,7);
        const played = sessions.filter(s=>s.date.startsWith(month));
        const weeks = new Set(played.map(s=>s.week));
        let best = 0;
        for (let w of weeks) {
          best=Math.max(best,streakFrom(w,weeks,officeWeeks));
        }
        const before = earnedBadges(counted.filter(b=>b.date<month+'-01'),Date.parse(month+'-01')-IST_OFFSET_MS-1);
        const after = earnedBadges(counted.filter(b=>b.date<first),Date.parse(first)-IST_OFFSET_MS-1);
        if (played.length) await send('recap',month,dateLabel(month+'-01', true)+' recap',
          countLabel(played.length,'match','matches')+' · Best streak of '+countLabel(best,'week')+' · '+countLabel(after.earned.length-before.earned.length,'badge')+' earned.','analytics');
      }
      if (local.hour === 17 && idle >= 14 && !counted.some(b=>b.date>=today))
        await send('comeback',last,'Ready for another match?', 'See what’s open at Lake Town Turf this week.','home');
      const next = BADGE_MILESTONES.find(([n])=>n===counted.length+1);
      if (local.hour===18 && next && idle<=7)
        await send('near_badge',next[1],'One booking away from '+next[2],'See your badge progress in My Activity.','analytics');
      const frequencies = new Map();
      for (const b of counted.filter(b=>b.date<today)) {
        const key = new Date(b.date).getUTCDay()+'_'+b.startTime;
        frequencies.set(key,(frequencies.get(key)||0)+1);
      }
      const favorite = [...frequencies].sort((a,b)=>b[1]-a[1])[0];
      const match = available.find(b=>b.uid!==uid && favorite?.[1]>=2 &&
        favorite[0]===new Date(b.date).getUTCDay()+'_'+b.startTime && !counted.some(c=>c.date===b.date));
      if (match && prefs.opening===true) {
        const daily=await claimEvent(db,'opening_day_'+uid+'_'+today);
        if (daily) await send('opening',match.slotId,'Your usual slot is back!',dateLabel(match.date)+' at '+timeLabel(match.startTime)+' IST. Tap to check availability.',
          'home?date='+match.date+'&slotId='+encodeURIComponent(match.slotId));
      }
    }
    if (prefs.activity===false || !user.fcmToken || !nextSlot || officeWeeks.has(currentWeek)) return;
    const bookedThisWeek = counted.some((booking) => booking.date >= currentWeek && booking.date < shiftWeek(currentWeek, 1));
    if (bookedThisWeek) return;
    const playedWeeks = new Set(sessions.map((session) => session.week));
    const streak = streakFrom(previousWeek,playedWeeks,officeWeeks);
    if (streak === 0) return;

    const eventRef = await claimEvent(db, `streak_${userDoc.id}_${currentWeek}`);
    if (eventRef) {
      await sendClaimed(db, messaging, [eventRef], {
        recipientUid: userDoc.id, token: user.fcmToken,
        notification: {
          title: 'Keep your turf streak going 🔥',
          body: `You’re on a ${streak}-week run. Book a slot for this week to keep it alive.`,
        },
        data: { link: 'laketownturf://home?date='+today+'&slotId='+encodeURIComponent(today+'-'+nextSlot.startTime), kind: 'streak_reminder' },
      });
    }
  };

  // Bound concurrent Firestore reads and FCM sends for larger player lists.
  const concurrency = 8;
  for (let index = 0; index < usersSnapshot.docs.length; index += concurrency) {
    await Promise.all(usersSnapshot.docs.slice(index, index + concurrency).map(processUser));
  }
}

async function handler() {
  if (getApps().length === 0) {
    console.error('Firebase Admin is not initialized; engagement reminders were skipped.');
    return { statusCode: 500 };
  }
  const db = getFirestore();
  const messaging = getMessaging();
  try {
    const now = new Date();
    await processProfileReminders(db, messaging, now.getTime());
    await processPlayerEngagement(db, messaging, now);
    return { statusCode: 200 };
  } catch (error) {
    console.error('Engagement reminder run failed:', error);
    return { statusCode: 500 };
  }
}

exports.handler = schedule('*/15 * * * *', handler);
