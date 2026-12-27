import DateSchedule from './DateSchedule';
import defaults from '../defaultSchedule.json';
import React, { useState, useEffect } from 'react';
import { collection, query, where, onSnapshot, doc, setDoc, deleteDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { Clock, IndianRupee, AlertTriangle, CheckCircle, XCircle } from 'lucide-react';
import { format, addDays, startOfDay, getDay } from 'date-fns';

export default function SlotsPage() {
  const [selectedDate, setSelectedDate] = useState(startOfDay(new Date()));
  const [exceptions,setExceptions] = useState(null);
  const [bookings,setBookings] = useState([]);
  const key = format(selectedDate,'yyyy-MM-dd');
  const exception = exceptions?.[key];
  const [schedule,setSchedule] = useState(defaults);
  const [closedDays, setClosedDays] = useState([1]);
  useEffect(() => onSnapshot(doc(db,'settings','general'), snap => {
    setSchedule(snap.data()?.schedule ?? defaults);
    setClosedDays(snap.data()?.closedDays ?? [1]);
    setExceptions(snap.data()?.dateOverrides ?? {});
  },()=>setError('Unable to load the weekly schedule.')), []);
  const [slots, setSlots] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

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

  // Fetch slots whenever the date changes
  useEffect(() => {
    setIsLoading(true);
    setError('');

    const dateStr = format(selectedDate, 'yyyy-MM-dd');
    const dayOfWeek = getDay(selectedDate);
    
    const price = [0,6].includes(dayOfWeek) ? schedule.weekendPrice : schedule.weekdayPrice;
    const windows = exception?.slots ?? (closedDays.includes(dayOfWeek) ? [] : schedule.days[dayOfWeek]);
    const virtualSlots = windows.map(({start,end}) => ({
      slotId: dateStr+'-'+start, date: dateStr, startTime:start, endTime:end, price
    }));

    let currentOverrides = {};
    let currentBookings = {};
    setBookings([]);
    let ready = false;

    const updateFinalSlots = () => {
      if (!ready) return;
      const finalSlots = virtualSlots.map(vSlot => {
        const custom = currentOverrides[vSlot.slotId];
        const override = custom?.endTime === vSlot.endTime ? custom : null;
        const booking = currentBookings[vSlot.slotId] ?? Object.values(currentBookings).find(b=>b.startTime<vSlot.endTime && b.endTime>vSlot.startTime);
        
        return {
          ...vSlot,
          price: override?.price !== undefined ? override.price : vSlot.price,
          isBooked: !!booking,
          bookedBy: booking ? booking.uid : null,
          hasOverride: !!override
        };
      });
      
      finalSlots.sort((a, b) => a.startTime.localeCompare(b.startTime));
      setSlots(finalSlots);
      setIsLoading(false);
    };

    const overridesQ = query(collection(db, 'slots'), where('date', '==', dateStr));
    const unsubOverrides = onSnapshot(overridesQ, (snap) => {
      currentOverrides = {};
      snap.forEach(doc => currentOverrides[doc.id] = doc.data());
      updateFinalSlots();
    }, (err) => {
      console.error(err);
      setError('Failed to fetch overrides.');
      setIsLoading(false);
    });

    const bookingsQ = query(collection(db, 'bookings'), where('date', '==', dateStr));
    const unsubBookings = onSnapshot(bookingsQ, (snap) => {
      currentBookings = {};
      snap.forEach(doc => {
        const data = doc.data();
        if (data.status !== 'cancelled') {
          currentBookings[data.slotId] = data;
        }
      });
      setBookings(Object.values(currentBookings));
      ready = true;
      updateFinalSlots();
    }, (err) => {
      console.error(err);
      setError('Failed to fetch bookings.');
      setIsLoading(false);
    });

    return () => {
      unsubOverrides();
      unsubBookings();
    };
  }, [selectedDate, closedDays, schedule, exception]);

  const handleUpdatePrice = async (slot, newPrice) => {
    if (!/^\d+(\.\d{1,2})?$/.test(newPrice) || Number(newPrice)<=0 || Number(newPrice)>10000000) {
      setError('Enter a positive price with up to two decimal places.');
      return;
    }
    try {
      // Save an override document to Firestore
      const docRef = doc(db, 'slots', slot.slotId);
      await setDoc(docRef, {
        slotId: slot.slotId,
        date: slot.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        price: parseFloat(newPrice)
      }, { merge: true });
      

    } catch (err) {
      console.error(err);
      setError("Failed to update price.");
    }
  };
  
  const handleResetPrice = async (slotId) => {
      try {
        await deleteDoc(doc(db, 'slots', slotId));

      } catch (err) {
        console.error(err);
        setError("Failed to reset price.");
      }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-textPrimary">Time slots</h1>
        <p className="text-textSecondary mt-1">View turf availability and override pricing.</p>
      </div>

      {error && (
        <div className="p-4 bg-dangerRed/10 border border-dangerRed/20 rounded-lg flex items-start space-x-3 text-dangerRed">
          <AlertTriangle size={20} className="mt-0.5 shrink-0" />
          <div>{error}</div>
        </div>
      )}

      <div className="week" role="group" aria-label="Select a date">
        {Array.from({length: 7}, (_, i) => {
          const date = addDays(startOfDay(new Date()), i);
          return <button key={date.getTime()} aria-pressed={date.getTime() === selectedDate.getTime()}
            aria-label={format(date,'EEEE, d MMMM')} onClick={() => setSelectedDate(date)}>
            <span>{i === 0 ? 'Today' : format(date,'EEE')}</span>
            <strong>{format(date,'dd')}</strong>
            <span>{format(date,'MMM')}</span>
          </button>;
        })}
      </div>

      <label className="block text-sm text-textSecondary">Choose another date
        <input type="date" value={key} min={format(new Date(),'yyyy-MM-dd')}
          onChange={e=>{if(e.target.value) setSelectedDate(new Date(e.target.value+'T00:00:00'));}}
          className="ml-3 bg-darkNavySurface text-textPrimary border border-cardBorder p-2 rounded-lg"/>
      </label>
      {exceptions && <DateSchedule key={key} date={key} saved={exception} bookings={bookings}
        regular={closedDays.includes(getDay(selectedDate)) ? [] : schedule.days[getDay(selectedDate)]}/>}
      {/* Actions */}
      <div className="flex justify-between items-center">
        <div>
          {(exception ? !exception.slots.length : closedDays.includes(getDay(selectedDate))) ? (
             <span className="text-amberCTA text-sm font-medium flex items-center"><AlertTriangle size={16} className="mr-2"/> Turf closed · {format(selectedDate, 'd MMM yyyy')}</span>
          ) : (
             <span className="text-textSecondary text-sm">
               {format(selectedDate,'EEEE')} · {slots.length} slots · Default ₹{[0,6].includes(getDay(selectedDate)) ? schedule.weekendPrice : schedule.weekdayPrice}
             </span>
          )}
        </div>
      </div>

      {/* Slots Grid */}
      {isLoading ? (
        <div className="py-20 flex justify-center">
          <div className="w-8 h-8 border-4 border-primaryGreen border-t-transparent rounded-full animate-spin"></div>
        </div>
      ) : slots.length === 0 ? (
        <div className="py-20 text-center bg-darkNavySurface border border-cardBorder rounded-xl">
          <Clock size={48} className="mx-auto text-textSecondary/50 mb-4" />
          <h3 className="text-lg font-medium text-textPrimary">Turf Closed</h3>
          <p className="text-textSecondary mt-1">There are no slots scheduled for this day.</p>
        </div>
      ) : (
        <div className="slot-grid">
          {slots.map(slot => (
            <div 
              key={slot.slotId} 
              className={`bg-darkNavySurface border rounded-xl overflow-hidden transition-all ${
                slot.isBooked ? 'border-cardBorder' : 'border-primaryGreen/30 hover:border-primaryGreen'
              }`}
            >
              <div className={`p-4 border-b ${slot.isBooked ? 'border-cardBorder bg-darkNavy/30' : 'border-primaryGreen/10 bg-primaryGreen/5'}`}>
                <div className="flex justify-between items-start">
                  <div>
                    <h3 className="text-base font-semibold text-textPrimary">{formatTime12hr(slot.startTime)} - {formatTime12hr(slot.endTime)}</h3>
                    <div className="flex items-center mt-1 text-sm text-textSecondary">
                      <IndianRupee size={14} className="mr-1" />
                      {slot.price}
                      {slot.hasOverride && <span className="ml-2 text-xs text-amberCTA bg-amberCTA/10 px-1.5 py-0.5 rounded">Custom Price</span>}
                    </div>
                  </div>
                  {slot.isBooked ? (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-dangerRed/10 text-dangerRed border border-dangerRed/20">
                      <XCircle size={14} className="mr-1" /> Booked
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-primaryGreen/10 text-primaryGreen border border-primaryGreen/20">
                      <CheckCircle size={14} className="mr-1" /> Available
                    </span>
                  )}
                </div>
              </div>
              
              <div className="p-4 bg-darkNavySurface space-y-4">
                {slot.isBooked ? (
                  <div className="text-sm">
                    <span className="text-textSecondary">Booked by UID: </span>
                    <span className="text-textPrimary font-medium break-all font-mono bg-darkNavy px-2 py-1 rounded text-xs">{slot.bookedBy}</span>
                  </div>
                ) : (
                  <div className="text-sm text-textSecondary">No booking yet</div>
                )}
                
                <div className="flex items-center justify-between pt-2 border-t border-cardBorder">
                  <div className="flex items-center space-x-2">
                    <span className="text-xs text-textSecondary">Edit Price:</span>
                    <input 
                      type="number" 
                      key={slot.price}
                      aria-label={`Price for ${slot.startTime}`}
                      defaultValue={slot.price}
                      onBlur={(e) => {
                        if (e.target.value && parseFloat(e.target.value) !== slot.price) {
                          handleUpdatePrice(slot, e.target.value);
                        }
                      }}
                      className="w-20 bg-darkNavy border border-cardBorder rounded px-2 py-1 text-sm text-textPrimary focus:outline-none focus:border-primaryGreen"
                    />
                  </div>
                  
                  {slot.hasOverride && (
                    <button 
                      onClick={() => handleResetPrice(slot.slotId)}
                      className="text-xs text-amberCTA hover:underline"
                    >
                      Reset Price
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
