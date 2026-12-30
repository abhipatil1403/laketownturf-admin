import { useEffect } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../firebase';

export function useAdminNotifications(isAdmin) {
  useEffect(() => {
    if (!isAdmin) return;

    // Check if browser supports notifications
    if (!('Notification' in window)) {
      console.warn('This browser does not support desktop notifications');
      return;
    }

    // Request permission if not already granted
    if (Notification.permission !== 'granted' && Notification.permission !== 'denied') {
      Notification.requestPermission();
    }

    const showNotification = (title, body) => {
      if (Notification.permission === 'granted') {
        new Notification(title, { body, icon: '/pitch.svg' });
      }
    };

    let isInitialUsersLoad = true;
    let isInitialBookingsLoad = true;

    // Listen for new pending users
    const usersQuery = query(collection(db, 'users'), where('status','==','pending'));
    const unsubscribeUsers = onSnapshot(usersQuery, (snapshot) => {
      if (isInitialUsersLoad) {
        isInitialUsersLoad = false;
        return;
      }

      snapshot.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const user = change.doc.data();
          if (user.status === 'pending') {
            showNotification('New User Registration', `${user.name || 'A user'} has registered and is pending approval.`);
          }
        }
      });
    });

    // Listen for new or cancelled bookings
    const today = new Date(Date.now()+330*60000).toISOString().slice(0,10);
    const statuses = new Map();
    const bookingsQuery = query(collection(db, 'bookings'), where('date','>=',today));
    const unsubscribeBookings = onSnapshot(bookingsQuery, (snapshot) => {
      if (isInitialBookingsLoad) {
        snapshot.docs.forEach(d=>statuses.set(d.id,d.get("status")));
        isInitialBookingsLoad = false;
        return;
      }

      snapshot.docChanges().forEach((change) => {
        const booking = change.doc.data();
        if (change.type==='removed') { statuses.delete(change.doc.id); return; }
        const prior=statuses.get(change.doc.id);
        statuses.set(change.doc.id,booking.status);
        if(prior===booking.status) return;
        
        if (change.type === 'added' || prior==='cancelled') {
          if (booking.status === 'pending_verification') {
            showNotification('New Booking Request', `A new booking needs verification for ${booking.date}.`);
          } else if (booking.status === 'confirmed') {
            showNotification('New Booking Confirmed', `A new booking was confirmed for ${booking.date}.`);
          }
        } else if (change.type === 'modified') {
          if (booking.status === 'cancelled') {
            showNotification('Booking Cancelled', `A booking on ${booking.date} was cancelled.`);
          }
        }
      });
    });

    return () => {
      unsubscribeUsers();
      unsubscribeBookings();
    };
  }, [isAdmin]);
}
