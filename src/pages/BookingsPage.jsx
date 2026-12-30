import FinanceReview from './FinanceReview';
import React, { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { collection, query, onSnapshot, doc, runTransaction, orderBy } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { Calendar, Search, AlertTriangle, IndianRupee, Users, CheckCircle, XCircle, CreditCard, Copy, Download } from 'lucide-react';
import { format, parseISO, isBefore, startOfToday } from 'date-fns';

function needsReview(b) {
  return (b.status === 'cancelled' && ['paid','refund_failed'].includes(b.paymentStatus)) ||
    (b.status === 'pending_verification' && Date.parse(b.date + 'T' + b.endTime + ':00+05:30') < Date.now());
}

export default function BookingsPage() {
  const location = useLocation();
  const [bookings, setBookings] = useState([]);
  const [usersMap, setUsersMap] = useState({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all'); // 'pending_verification', 'upcoming', 'past', 'all'
  const [searchQuery, setSearchQuery] = useState(location.state?.searchQuery || '');
  const [filterText, setQuery] = useState(searchQuery);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(searchQuery.trim().toLowerCase()), 160);
    return () => clearTimeout(timer);
  }, [searchQuery]);
  const [expandedBookingId, setExpandedBookingId] = useState(null);

  // Cancellation Modal State
  const [cancellingBookingId, setCancellingBookingId] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelOtherReason, setCancelOtherReason] = useState('');

  const PREDEFINED_REASONS = [
    'Maintenance dues not cleared',
    'Not a verified resident of the society',
    'Turf under maintenance / Slot unavailable',
    'Other'
  ];

  const formatTime12hr = (time24) => {
    try {
      const [h, m] = time24.split(':');
      let hour = parseInt(h, 10);
      const ampm = hour >= 12 ? 'PM' : 'AM';
      hour = hour % 12;
      hour = hour ? hour : 12; 
      return `${hour}:${m} ${ampm}`;
    } catch {
      return time24;
    }
  };

  useEffect(() => {
    setIsLoading(true);
    
    // 1. Listen to Users
    const unsubscribeUsers = onSnapshot(collection(db, 'users'), (usersSnap) => {
      const uMap = {};
      usersSnap.forEach(doc => {
        uMap[doc.data().uid] = doc.data();
      });
      setUsersMap(uMap);
    }, (err) => {
      console.error(err);
      setError('Failed to load users.');
    });

    // 2. Listen to Bookings
    const bookingsQ = query(collection(db, 'bookings'), orderBy('timestamp', 'desc'));
    const unsubscribeBookings = onSnapshot(bookingsQ, (bookingsSnap) => {
      const bList = [];
      bookingsSnap.forEach(doc => {
        const b = doc.data();
        if (b.refundStatus === 'SUCCESS' && b.amount > 0 && Number(b.refundAmount) === Number(b.amount)) b.paymentStatus = 'refunded';
        if (['refunded','refund_pending'].includes(b.paymentStatus)) b.status = 'cancelled';
        bList.push({ ...b, id: doc.id });
      });
      setBookings(bList);
      setIsLoading(false);
    }, (err) => {
      console.error(err);
      setError('Failed to load bookings.');
      setIsLoading(false);
    });

    return () => {
      unsubscribeUsers();
      unsubscribeBookings();
    };
  }, []);

  const updateBookingStatus = async (bookingId, newStatus, reason = null) => {
    try {
      const updateData = { status: newStatus };
      if (newStatus === 'cancelled') Object.assign(updateData, {cancelledByOffice:true,cancelledAt:Date.now()});
      if (reason) {
        updateData.cancellationReason = reason;
      }
      
      const booking = bookings.find(b => b.id === bookingId);
      if (!booking) throw new Error('Booking no longer exists. Refresh the list.');
      if (newStatus === 'confirmed' && (booking.status === 'cancelled' || booking.paymentStatus?.startsWith('refund'))) {
        throw new Error('A cancelled or refunded booking cannot be approved.');
      }
      if (newStatus === 'cancelled' && booking.status === 'cancelled') {
        throw new Error('This booking is already cancelled.');
      }

      // Request the Cashfree refund through the admin-authenticated server endpoint.
      if (newStatus === 'cancelled' && booking?.cashfreeOrderId) {
        try {
          const idToken = await auth.currentUser?.getIdToken();
          const res = await fetch('/.netlify/functions/refund-cashfree-payment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
            body: JSON.stringify({ order_id: booking.cashfreeOrderId, reason }),
          });
          if (!res.ok) throw new Error(`Refund API returned ${res.status}`);
          const refund = await res.json();
          updateData.paymentStatus = String(refund.refund_status).toUpperCase() === 'SUCCESS' ? 'refunded' : 'refund_pending';
        } catch (err) {
          console.error('Cashfree refund failed', err);
          alert('Could not request the Cashfree refund. Check the Cashfree dashboard before refunding manually.');
          return;
        }
      } else if (newStatus === 'cancelled' && booking?.razorpayPaymentId) {
        try {
          const res = await fetch('/.netlify/functions/refund-razorpay-payment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer '+await auth.currentUser.getIdToken() },
            body: JSON.stringify({ 
              paymentId: booking.razorpayPaymentId, 
              amount: booking.amount 
            })
          });
          if (!res.ok) throw new Error('Refund API returned ' + res.status);
          updateData.paymentStatus = 'refunded';
        } catch (err) {
          console.error("Refund failed", err);
          alert("Refund unconfirmed. Check the gateway before taking further action.");
          return;
        }
      }

      let targetId = bookingId;
      if (newStatus === 'cancelled' && (booking?.cashfreeOrderId || booking?.razorpayPaymentId)) {
        // The server has already atomically recorded the cancellation.
      } else if (newStatus === 'cancelled' && bookingId.startsWith('booking_')) {
        // Copy to a new auto-ID document to free up the "lock" document for the slot
        const cancelledRef = doc(collection(db, 'bookings'));
        targetId = cancelledRef.id;
        await runTransaction(db, async tx => {
          const ref = doc(db, 'bookings', bookingId);
          const current = (await tx.get(ref)).data();
          if (!current || current.uid !== booking.uid || current.timestamp !== booking.timestamp ||
              current.cashfreeOrderId !== booking.cashfreeOrderId || current.status === 'cancelled') {
            throw new Error('Booking changed. Refresh before continuing.');
          }
          const archived = {...current, ...updateData, bookingId:targetId};
          if (current.paymentStatus === 'refunded') archived.paymentStatus = 'refunded';
          tx.set(cancelledRef, archived);
          tx.delete(ref);
          tx.delete(doc(db, 'slot_occupancy', bookingId));
        });
      } else {
        await runTransaction(db,async tx=>{
          const ref=doc(db,'bookings',bookingId);
          const current=(await tx.get(ref)).data();
          if(!current || current.refundInProgress || current.status!==booking.status || current.uid!==booking.uid ||
             current.timestamp!==booking.timestamp || current.cashfreeOrderId!==booking.cashfreeOrderId ||
             current.status==='cancelled' || ['refund_pending','refunded'].includes(current.paymentStatus))
            throw new Error('Booking changed');
          tx.update(ref,updateData);
        });
      }
      
      // Send Push Notification
      if (booking) {
        const user = usersMap[booking.uid];
        if (user && user.fcmToken) {
          let title = 'Booking update';
          let body = 'Your booking status has been updated.';
          
          if (newStatus === 'confirmed') {
            title = 'Booking confirmed';
            body = `Your turf booking on ${format(parseISO(booking.date), 'd MMM yyyy')} at ${formatTime12hr(booking.startTime)} IST is confirmed. Tap to view your ${booking.cashfreeOrderId ? 'receipt' : 'booking'}.`;
          } else if (newStatus === 'cancelled') {
            title = 'Booking cancelled';
            body = `Your turf booking on ${format(parseISO(booking.date), 'd MMM yyyy')} at ${formatTime12hr(booking.startTime)} IST was cancelled by the office.`;
            if (reason) {
              body += ` Reason: ${reason}`;
            }
          }
          
          fetch('/.netlify/functions/notify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer '+await auth.currentUser.getIdToken() },
            body: JSON.stringify({ token: user.fcmToken, recipientUid: booking.uid, title, body, data: { link: 'laketownturf://bookings?bookingId=' + encodeURIComponent((newStatus === 'confirmed' && booking.cashfreeOrderId ? 'receipt:' : '') + targetId) } })
          }).catch(err => console.error('Notification error:', err));
        }
      }
      
      // Notify Waitlist Users if cancelled
      if (newStatus === 'cancelled' && booking?.slotId && !booking.cashfreeOrderId && !booking.razorpayPaymentId) {
        fetch('/.netlify/functions/notify-waitlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer '+await auth.currentUser.getIdToken() },
          body: JSON.stringify({
            slotId: booking.slotId,
            date: booking.date,
            startTime: booking.startTime,
            endTime: booking.endTime
          })
        }).catch(err => console.error('Waitlist Notification error:', err));
      }
    } catch (err) {
      console.error(err);
      setError("Failed to update booking.");
    }
  };

  const getFilteredBookings = () => {
    let filtered = bookings;
    
    // Search filter
    if (filterText) {
      const lowerQuery = filterText;
      filtered = filtered.filter(b => {
        const user = usersMap[b.uid];
        const name = user?.name?.toLowerCase() || '';
        const flat = user?.flatNo?.toLowerCase() || '';
        const paymentId = (b.cashfreePaymentId || b.razorpayPaymentId || '').toLowerCase();
        const orderId = (b.cashfreeOrderId || b.razorpayOrderId || '').toLowerCase();
        const amountStr = b.amount?.toString() || '';
        
        return name.includes(lowerQuery) || 
               flat.includes(lowerQuery) || 
               b.date.includes(lowerQuery) ||
               paymentId.includes(lowerQuery) ||
               orderId.includes(lowerQuery) ||
               [b.refundId,b.gatewayRefundId,b.refundReference,b.cancellationReason].some(v=>String(v || '').toLowerCase().includes(lowerQuery)) ||
               amountStr.includes(lowerQuery);
      });
    }

    // Time filter
    const today = startOfToday();
    if (filter === 'cancelled') {
      filtered = filtered.filter(b => b.status === 'cancelled');
    } else if (filter === 'review') {
      filtered = filtered.filter(needsReview);
    } else if (filter === 'refunds') {
      filtered = filtered.filter(b => ['refund_failed','refund_pending'].includes(b.paymentStatus));
    } else if (filter === 'pending_verification') {
      filtered = filtered.filter(b => b.status === 'pending_verification');
    } else if (filter === 'upcoming') {
      filtered = filtered.filter(b => {
        try {
          return !isBefore(parseISO(b.date), today) && !['pending_verification','cancelled'].includes(b.status);
        } catch { return true; }
      });
    } else if (filter === 'past') {
      filtered = filtered.filter(b => {
        try {
          return isBefore(parseISO(b.date), today) && b.status !== 'pending_verification';
        } catch { return false; }
      });
    }

    // Sort: pending_verification first (newest first within group), then rest by timestamp desc
    filtered.sort((a, b) => {
      const isAPending = a.status === 'pending_verification';
      const isBPending = b.status === 'pending_verification';
      
      if (isAPending && !isBPending) return -1;
      if (!isAPending && isBPending) return 1;
      
      // Within the same priority group, sort by booking creation time (newest first)
      return (b.timestamp || 0) - (a.timestamp || 0);
    });

    return filtered;
  };

  const filteredBookings = getFilteredBookings();

  const exportToCSV = () => {
    if (filteredBookings.length === 0) return;
    const headers = ['Booking ID', 'User Name', 'Flat No', 'Date', 'Slot ID', 'Amount (INR)', 'Status', 'Payment ID'];
    const csvRows = [headers.join(',')];
    
    filteredBookings.forEach(b => {
      const user = usersMap[b.uid] || {};
      const row = [
        b.id,
        user.name || 'Unknown',
        user.flatNo || 'Unknown',
        b.date,
        b.slotId,
        b.amount || 0,
        b.status,
        b.cashfreePaymentId || b.razorpayPaymentId || 'N/A'
      ];
      csvRows.push(row.map(value => {
        const raw = String(value ?? '');
        const safe = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
        return '"' + safe.replaceAll('"','""') + '"';
      }).join(','));
    });
    
    const csvString = csvRows.join('\n');
    const blob = new Blob([csvString], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bookings_export_${format(new Date(), 'yyyy-MM-dd')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-textPrimary">Bookings</h1>
        <p className="text-textSecondary mt-1">Manage, verify, and track all turf reservations.</p>
      </div>

      {error && (
        <div className="p-4 bg-dangerRed/10 border border-dangerRed/20 rounded-lg flex items-start space-x-3 text-dangerRed">
          <AlertTriangle size={20} className="mt-0.5 shrink-0" />
          <div>{error}</div>
        </div>
      )}

      <FinanceReview />
      {bookings.some(needsReview) && (
        <button type="button" className="text-amberCTA underline" onClick={() => setFilter('review')}>
          Review {bookings.filter(needsReview).length} unresolved bookings
        </button>
      )}
      {/* Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-wrap bg-darkNavySurface border border-cardBorder rounded-lg p-1 gap-1">
          {(() => {
            const pendingCount = bookings.filter(b => b.status === 'pending_verification').length;
            return (
              <>
                <button 
                  onClick={() => setFilter('all')}
                  className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${filter === 'all' ? 'bg-primaryGreen text-darkNavy' : 'text-textSecondary hover:text-textPrimary'}`}
                >
                  All
                </button>
                <button 
                  onClick={() => setFilter('pending_verification')}
                  className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${filter === 'pending_verification' ? 'bg-amberCTA text-darkNavy' : 'text-textSecondary hover:text-textPrimary'}`}
                >
                  Pending Verification {pendingCount > 0 ? `(${pendingCount})` : ''}
                </button>
                <button 
                  onClick={() => setFilter('upcoming')}
                  className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${filter === 'upcoming' ? 'bg-primaryGreen text-darkNavy' : 'text-textSecondary hover:text-textPrimary'}`}
                >
                  Upcoming
                </button>
                {['cancelled','refunds'].map(value => (
                  <button key={value} onClick={()=>setFilter(value)}
                    className={`px-4 py-2 rounded-md text-sm font-medium whitespace-nowrap ${filter===value?'bg-primaryGreen text-darkNavy':'text-textSecondary hover:text-textPrimary'}`}>
                    {value==='cancelled'?'Cancelled':'Pending & failed refunds'}
                  </button>
                ))}
                <button 
                  onClick={() => setFilter('past')}
                  className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${filter === 'past' ? 'bg-primaryGreen text-darkNavy' : 'text-textSecondary hover:text-textPrimary'}`}
                >
                  Past
                </button>
              </>
            );
          })()}
        </div>

        <div className="flex items-center space-x-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-textSecondary" size={18} />
            <input 
              type="search" aria-label="Search bookings"
              placeholder="Search bookings, payments or refunds"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full xl:w-64 bg-darkNavySurface border border-cardBorder rounded-lg pl-10 pr-4 py-2.5 text-sm text-textPrimary focus:outline-none focus:border-primaryGreen transition-colors"
            />
          </div>
          
          <button 
            aria-label="Export CSV" onClick={exportToCSV}
            className="flex items-center space-x-2 px-4 py-2.5 bg-darkNavySurface border border-cardBorder text-primaryGreen rounded-lg hover:bg-primaryGreen/10 transition-colors shadow-sm"
          >
            <Download size={18} />
            <span className="hidden md:inline font-medium">Export CSV</span>
          </button>
        </div>
      </div>

      {/* Bookings Table */}
      <div className="bg-darkNavySurface border border-cardBorder rounded-xl overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-darkNavy border-b border-cardBorder text-xs uppercase tracking-wider text-textSecondary">
                <th className="py-4 px-6 font-semibold">Booked By</th>
                <th className="py-4 px-6 font-semibold">Slot Info</th>
                <th className="py-4 px-6 font-semibold">Booked On</th>
                <th className="py-4 px-6 font-semibold">Payment</th>
                <th className="py-4 px-6 font-semibold">Status</th>
                <th className="py-4 px-6 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cardBorder">
              {isLoading ? (
                <tr>
                  <td colSpan="6" className="py-20 text-center">
                    <div className="flex justify-center">
                      <div className="w-8 h-8 border-4 border-primaryGreen border-t-transparent rounded-full animate-spin"></div>
                    </div>
                  </td>
                </tr>
              ) : filteredBookings.length === 0 ? (
                <tr>
                  <td colSpan="6" className="py-16 text-center text-textSecondary">
                    <Calendar size={48} className="mx-auto text-textSecondary/50 mb-4" />
                    No bookings found matching your criteria.
                  </td>
                </tr>
              ) : (
                filteredBookings.map((booking) => {
                  const user = usersMap[booking.uid];
                  const isExpanded = expandedBookingId === booking.id;
                  
                  return (
                    <React.Fragment key={booking.id}>
                      <tr className="hover:bg-darkNavy/30 transition-colors">
                        <td data-label="Booked by" className="py-4 px-6">
                          <div className="font-medium text-textPrimary">{user?.name || 'Unknown User'}</div>
                          <div className="text-xs text-textSecondary mt-0.5">{user?.flatNo || '-'}</div>
                        </td>
                        <td data-label="Slot" className="py-4 px-6">
                          <div className="font-medium text-textPrimary">
                            {format(parseISO(booking.date), 'dd-MM-yyyy')}
                          </div>
                          <div className="text-sm text-textSecondary">
                            {formatTime12hr(booking.startTime)} - {formatTime12hr(booking.endTime)}
                          </div>
                        </td>
                        <td data-label="Booked on" className="py-4 px-6">
                          <div className="text-textPrimary text-sm">
                            {booking.timestamp ? format(new Date(booking.timestamp), 'dd MMM yyyy') : '-'}
                          </div>
                          <div className="text-xs text-textSecondary">
                            {booking.timestamp ? format(new Date(booking.timestamp), 'hh:mm a') : ''}
                          </div>
                        </td>
                        <td data-label="Payment" className="py-4 px-6">
                          <div className="flex items-center text-textPrimary font-bold">
                            <IndianRupee size={14} className="mr-0.5" />
                            {booking.amount}
                          </div>
                          <span className={`text-xs font-medium uppercase tracking-wide ${booking.paymentStatus==='refund_failed'?'text-dangerRed':booking.paymentStatus==='refund_pending'?'text-amberCTA':'text-primaryGreen'}`}>
                            {booking.paymentStatus?.replaceAll('_',' ')}
                          </span>
                        </td>
                        <td data-label="Status" className="py-4 px-6">
                          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium uppercase ${
                            booking.status === 'confirmed' 
                              ? 'bg-primaryGreen/10 text-primaryGreen border border-primaryGreen/20'
                              : booking.status === 'cancelled'
                              ? 'bg-dangerRed/10 text-dangerRed border border-dangerRed/20'
                              : booking.status === 'pending_verification'
                              ? 'bg-amberCTA/10 text-amberCTA border border-amberCTA/20'
                              : 'bg-darkNavy text-textSecondary border border-cardBorder'
                          }`}>
                            {booking.status === 'pending_verification' ? 'Pending' : booking.status}
                          </span>
                        </td>
                        <td data-label="Actions" className="py-4 px-6 text-right">
                          <button
                            onClick={() => setExpandedBookingId(isExpanded ? null : booking.id)}
                            className="text-sm text-primaryGreen hover:underline font-medium transition-colors"
                          >
                            {isExpanded ? 'Hide Details' : 'View details'}
                          </button>
                        </td>
                      </tr>
                      
                      {/* Expanded Roster View */}
                      {isExpanded && (
                        <tr className="bg-darkNavy/50">
                          <td colSpan="6" className="py-6 px-6 border-b border-cardBorder">
                            {(booking.status === 'cancelled' || booking.refundId || booking.paymentStatus?.startsWith('refund')) && (
                              <section className="mb-6 rounded-xl border border-cardBorder p-4">
                                <h4 className="font-bold text-textPrimary mb-3">Cancellation and refund</h4>
                                <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
                                  {[
                                    ['Cancelled by',booking.status === 'cancelled' ? (booking.cancelledByOffice?'Office':'Member') : null],
                                    ['Cancelled at',booking.cancelledAt && new Date(booking.cancelledAt).toLocaleString('en-IN')],
                                    ['Reason',booking.cancellationReason],
                                    ['Payment status',booking.paymentStatus?.replaceAll('_',' ')],
                                    ['Refund amount',booking.refundAmount ? 'INR '+Number(booking.refundAmount).toFixed(2):null],
                                    ['Cashfree status',booking.refundStatus],
                                    ['Requested',booking.refundRequestedAt],['Processed',booking.refundProcessedAt],
                                    ['Refund ID',booking.refundId],['Cashfree refund ID',booking.gatewayRefundId],
                                    ['Bank reference',booking.refundReference],['Order ID',booking.cashfreeOrderId],
                                    ['Payment ID',booking.cashfreePaymentId || booking.razorpayPaymentId]
                                  ].filter(([,v])=>v).map(([label,v])=>(
                                    <div key={label}><dt className="text-xs text-textSecondary">{label}</dt>
                                      <dd className="break-all text-textPrimary mt-1">{v}</dd></div>
                                  ))}
                                </dl>
                              </section>
                            )}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                              <div>
                                <h4 className="flex items-center text-sm font-bold text-textPrimary mb-3 uppercase tracking-wider">
                                  <Users size={16} className="mr-2" /> Resident Players
                                </h4>
                                <div className="space-y-2">
                                  {booking.players?.length > 0 ? (
                                    booking.players.map((p, i) => (
                                      <div key={i} className="flex justify-between bg-darkNavySurface p-2 rounded border border-cardBorder">
                                        <span className="text-sm text-textPrimary">{p.name}</span>
                                        <span className="text-xs text-textSecondary mt-0.5">{p.blockNo ? `${p.blockNo}-${p.flatNo}` : `Flat ${p.flatNo}`}</span>
                                      </div>
                                    ))
                                  ) : (
                                    <div className="text-sm text-textSecondary italic">No additional players.</div>
                                  )}
                                </div>
                              </div>
                              
                              <div>
                                <h4 className="flex items-center text-sm font-bold text-textPrimary mb-3 uppercase tracking-wider">
                                  <Users size={16} className="mr-2" /> Guest Passes
                                </h4>
                                <div className="space-y-2">
                                  {booking.guests?.length > 0 ? (
                                    booking.guests.map((g, i) => (
                                      <div key={i} className="flex justify-between bg-darkNavySurface p-2 rounded border border-cardBorder">
                                        <span className="text-sm text-textPrimary">{g.name}</span>
                                        <span className="text-xs font-bold text-primaryGreen mt-0.5">₹{Number(g.fee ?? 100).toFixed(2)}</span>
                                      </div>
                                    ))
                                  ) : (
                                    <div className="text-sm text-textSecondary italic">No guests.</div>
                                  )}
                                </div>
                              </div>
                            </div>
                            
                            {/* Payment Transaction Details */}
                            {(booking.cashfreePaymentId || booking.razorpayPaymentId) && (
                              <div className="mt-6 pt-6 border-t border-cardBorder">
                                <h4 className="flex items-center text-sm font-bold text-textPrimary mb-4 uppercase tracking-wider">
                                  <CreditCard size={16} className="mr-2" /> {booking.cashfreePaymentId ? 'Cashfree Transaction Details' : 'Razorpay Transaction Details'}
                                </h4>
                                <div className="bg-darkNavySurface p-4 rounded-lg border border-cardBorder grid grid-cols-1 md:grid-cols-2 gap-4">
                                  <div>
                                    <p className="text-xs text-textSecondary uppercase tracking-wide mb-1">Payment ID</p>
                                    <div className="flex items-center">
                                      <p className="font-mono text-sm text-textPrimary">{booking.cashfreePaymentId || booking.razorpayPaymentId}</p>
                                      <button 
                                        onClick={() => navigator.clipboard.writeText(booking.cashfreePaymentId || booking.razorpayPaymentId)}
                                        className="ml-2 text-textSecondary hover:text-primaryGreen transition-colors"
                                        title="Copy to clipboard"
                                      >
                                        <Copy size={14} />
                                      </button>
                                    </div>
                                  </div>
                                  <div>
                                    <p className="text-xs text-textSecondary uppercase tracking-wide mb-1">Order ID</p>
                                    <div className="flex items-center">
                                      <p className="font-mono text-sm text-textPrimary">{booking.cashfreeOrderId || booking.razorpayOrderId}</p>
                                      <button 
                                        onClick={() => navigator.clipboard.writeText(booking.cashfreeOrderId || booking.razorpayOrderId)}
                                        className="ml-2 text-textSecondary hover:text-primaryGreen transition-colors"
                                        title="Copy to clipboard"
                                      >
                                        <Copy size={14} />
                                      </button>
                                    </div>
                                  </div>
                                  <div>
                                    <p className="text-xs text-textSecondary uppercase tracking-wide mb-1">Amount Paid</p>
                                    <p className="text-sm font-bold text-primaryGreen">₹{Number(booking.amount).toFixed(2)}</p>
                                    {booking.pricing && <div className="text-xs text-textSecondary mt-2 space-y-1">
                                      <p>Slot ₹{booking.pricing.base.toFixed(2)} · Passes ₹{booking.pricing.passes.toFixed(2)}</p>
                                      <p>Gateway ({booking.pricing.gatewayPercent}%) ₹{booking.pricing.fee.toFixed(2)}</p>
                                      <p>GST on fee ({booking.pricing.gstPercent}%) ₹{booking.pricing.tax.toFixed(2)}</p>
                                    </div>}
                                  </div>
                                  <div>
                                    <p className="text-xs text-textSecondary uppercase tracking-wide mb-1">Transaction Time</p>
                                    <p className="text-sm text-textPrimary">
                                      {new Date(booking.timestamp).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                                    </p>
                                  </div>
                                </div>
                              </div>
                            )}
                            
                            {/* Verification Actions */}
                            {needsReview(booking) && <p>Check payment history and attendance with the office before taking action.</p>}
                            {booking.refundInProgress && <span>Refund being verified</span>}
                            {!booking.refundInProgress && booking.status === 'pending_verification' && (
                              <div className="mt-8 pt-4 border-t border-cardBorder flex justify-end space-x-4">
                                <button
                                  onClick={() => {
                                    setCancellingBookingId(booking.id);
                                    setCancelReason(PREDEFINED_REASONS[0]);
                                    setCancelOtherReason('');
                                  }}
                                  className="flex items-center px-4 py-2 bg-darkNavy border border-dangerRed text-dangerRed rounded hover:bg-dangerRed hover:text-darkNavy transition-colors"
                                >
                                  <XCircle size={16} className="mr-2" />
                                  Reject Booking
                                </button>
                                <button
                                  onClick={() => {
                                    if(window.confirm("Approve this booking? Receipts will be generated.")) updateBookingStatus(booking.id, 'confirmed');
                                  }}
                                  className="flex items-center px-4 py-2 bg-primaryGreen text-darkNavy font-bold rounded hover:bg-opacity-90 transition-colors"
                                >
                                  <CheckCircle size={16} className="mr-2" />
                                  Approve Booking
                                </button>
                              </div>
                            )}
                            
                            {!booking.refundInProgress && booking.status === 'confirmed' && (
                              <div className="mt-8 pt-4 border-t border-cardBorder flex justify-end">
                                <button
                                  onClick={() => {
                                    setCancellingBookingId(booking.id);
                                    setCancelReason(PREDEFINED_REASONS[0]);
                                    setCancelOtherReason('');
                                  }}
                                  className="text-sm text-dangerRed hover:underline font-medium transition-colors"
                                >
                                  Force Cancel Booking
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Cancellation Modal */}
      {cancellingBookingId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-darkNavySurface border border-cardBorder rounded-xl p-6 w-full max-w-md shadow-2xl">
            <h3 className="text-xl font-bold text-textPrimary mb-2 flex items-center">
              <AlertTriangle className="text-dangerRed mr-2" size={24} />
              Cancel Booking
            </h3>
            <p className="text-textSecondary text-sm mb-4">
              Please provide a reason for cancelling this booking. This will be sent to the user.
            </p>
            
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-textSecondary mb-1">Reason</label>
                <select
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="w-full bg-darkNavy border border-cardBorder rounded-lg p-2.5 text-textPrimary focus:outline-none focus:border-dangerRed transition-colors"
                >
                  {PREDEFINED_REASONS.map(r => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>

              {cancelReason === 'Other' && (
                <div>
                  <label className="block text-sm font-medium text-textSecondary mb-1">Specific Reason</label>
                  <textarea
                    value={cancelOtherReason}
                    onChange={(e) => setCancelOtherReason(e.target.value)}
                    placeholder="Enter the specific reason for denial..."
                    className="w-full bg-darkNavy border border-cardBorder rounded-lg p-2.5 text-textPrimary focus:outline-none focus:border-dangerRed transition-colors min-h-[80px] resize-y"
                  />
                </div>
              )}
            </div>

            <div className="mt-6 flex justify-end space-x-3">
              <button
                onClick={() => setCancellingBookingId(null)}
                className="px-4 py-2 text-textSecondary hover:text-textPrimary transition-colors"
              >
                Go Back
              </button>
              <button
                onClick={() => {
                  const finalReason = cancelReason === 'Other' ? cancelOtherReason.trim() : cancelReason;
                  if (cancelReason === 'Other' && !finalReason) {
                    alert("Please enter a specific reason.");
                    return;
                  }
                  if (window.confirm("CAUTION: Once you cancel this booking, a refund will be requested through the original payment provider and cannot be undone. Are you sure you want to proceed?")) {
                    updateBookingStatus(cancellingBookingId, 'cancelled', finalReason);
                    setCancellingBookingId(null);
                  }
                }}
                className="px-4 py-2 bg-dangerRed text-darkNavy font-bold rounded hover:bg-opacity-90 transition-colors"
              >
                Confirm Cancellation
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
