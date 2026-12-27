import { useState, useEffect } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';

const days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

export default function WeeklyClosures() {
  const [saved,setSaved] = useState(null);
  const [draft,setDraft] = useState(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const selected = draft ?? saved;
  useEffect(() => onSnapshot(doc(db,'settings','general'), snap => {
    setSaved(snap.data()?.closedDays ?? [1]);
  }, () => setMessage('Unable to load the schedule. Refresh to retry.')), []);

  async function save() {
    setBusy(true);
    try {
      await setDoc(doc(db,'settings','general'), {closedDays:selected}, {merge:true});
      setDraft(null);
      setMessage('Weekly schedule saved.');
    } catch {
      setMessage('Unable to save. Please retry.');
    } finally { setBusy(false); }
  }

  return <section className="bg-darkNavySurface border border-cardBorder rounded-xl p-6 space-y-4">
    <h2 className="text-lg font-semibold text-textPrimary">Weekly closures</h2>
    <p className="text-sm text-textSecondary">Select the days the turf is closed every week. Leave all unchecked to open daily. Existing bookings stay in place.</p>
    {selected && <div className="flex flex-wrap gap-2">
      {[1,2,3,4,5,6,0].map(day => <label key={day} className="flex gap-2 items-center bg-darkNavy border border-cardBorder text-textPrimary text-sm px-3 py-2 rounded-lg cursor-pointer">
        <input type="checkbox" disabled={busy} checked={selected.includes(day)} onChange={e=>{
          setDraft(e.target.checked ? [...selected,day] : selected.filter(d=>d!==day));
          setMessage('');
        }} />{days[day]}
      </label>)}
    </div>}
    {selected?.length === 7 && <p className="text-amberCTA">All new bookings will be paused.</p>}
    <div className="flex flex-wrap items-center gap-3">
      <button disabled={busy || !draft} onClick={save} className="bg-primaryGreen text-darkNavy font-semibold py-3 px-6 rounded-lg disabled:opacity-50">{busy?'Saving…':'Save Schedule'}</button>
      <span role="status" className="text-sm text-textSecondary">{message}</span>
    </div>
  </section>;
}
