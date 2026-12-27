import defaults from '../defaultSchedule.json';
import { useState, useEffect } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';

const days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

export default function WeeklyClosures() {
  const [saved,setSaved] = useState(null);
  const [draft,setDraft] = useState(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [day,setDay] = useState(1);
  const current = draft ?? saved;
  const selected = current?.closedDays;
  const update = patch => { setDraft({...current,...patch}); setMessage(''); };
  const rows = current?.days[day] ?? [];
  const changeRows = next => update({days:{...current.days,[day]:next}});
  useEffect(() => onSnapshot(doc(db,'settings','general'), snap => {
    setSaved({...snap.data()?.schedule ?? defaults, closedDays:snap.data()?.closedDays ?? [1]});
  }, () => setMessage('Unable to load the schedule. Refresh to retry.')), []);

  async function save() {
    const {weekdayPrice,weekendPrice} = current;
    if (![weekdayPrice,weekendPrice].every(p=>/^\d+(\.\d{1,2})?$/.test(String(p)) && Number(p)>0 && Number(p)<=10000000))
      return setMessage('Enter positive prices with up to two decimal places.');
    const sorted = {};
    for (let i=0;i<7;i++) {
      sorted[i] = [...current.days[i]].sort((a,b)=>a.start.localeCompare(b.start));
      if (sorted[i].some(({start,end},j)=>!start || !end || start>=end || (j && start<sorted[i][j-1].end))) {
        setDay(i);
        return setMessage(days[i]+': check the start and end times. Slots must be on the same day and cannot overlap.');
      }
    }
    const schedule = {days:sorted,weekdayPrice:Number(weekdayPrice),weekendPrice:Number(weekendPrice)};
    setBusy(true);
    try {
      await setDoc(doc(db,'settings','general'), {closedDays:selected,schedule}, {merge:true});
      setDraft(null);
      setMessage('Weekly schedule saved.');
    } catch {
      setMessage('Unable to save. Please retry.');
    } finally { setBusy(false); }
  }

  return <section className="bg-darkNavySurface border border-cardBorder rounded-xl p-6 space-y-4">
    <h2 className="text-lg font-semibold text-textPrimary">Weekly schedule</h2>
    <p className="text-sm text-textSecondary">Select the days the turf is closed every week. Open days need at least one slot. Existing bookings stay in place.</p>
    {selected && <fieldset disabled={busy} className="space-y-4">
    <div className="grid sm:grid-cols-2 gap-3">
      {['weekdayPrice','weekendPrice'].map(key=><label key={key} className="text-sm text-textSecondary">
        {key==='weekdayPrice'?'Weekday price (₹)':'Weekend price (₹)'}
        <input type="number" min="0.01" step="0.01" value={current[key]} onChange={e=>update({[key]:e.target.value})}
          className="mt-2 w-full bg-darkNavy border border-cardBorder rounded-lg p-3 text-textPrimary"/>
      </label>)}
    </div>
    <p className="text-sm text-textSecondary">Base price per slot before fees. Custom prices in Time slots apply to matching dates and times.</p>
    <h3 className="font-semibold text-textPrimary">Closed days</h3>
    <div className="flex flex-wrap gap-2">
      {[1,2,3,4,5,6,0].map(day => <label key={day} className="flex gap-2 items-center bg-darkNavy border border-cardBorder text-textPrimary text-sm px-3 py-2 rounded-lg cursor-pointer">
        <input type="checkbox" disabled={busy} checked={selected.includes(day)} onChange={e=>{
          update({closedDays:e.target.checked ? [...selected,day] : selected.filter(d=>d!==day)});
          setMessage('');
        }} />{days[day]}
      </label>)}
    </div>
    <h3 className="font-semibold text-textPrimary">Recurring slots · IST</h3>
    <div className="flex flex-wrap gap-2">
      {[1,2,3,4,5,6,0].map(d=><button type="button" key={d} aria-pressed={day===d} onClick={()=>setDay(d)}
        className={'rounded-lg px-3 py-2 text-sm '+(day===d?'bg-primaryGreen text-darkNavy':'bg-darkNavy text-textSecondary')}>
        {days[d].slice(0,3)} · {selected.includes(d)?'Closed':current.days[d].length}
      </button>)}
    </div>
    <p className="text-sm text-textSecondary">{days[day]} {selected.includes(day)?'is closed. These times will apply when reopened.':!rows.length?'has no slots. Add a time to allow bookings.':''}</p>
    {rows.map((row,index)=><div key={index} className="flex items-end gap-2 flex-wrap">
      {['start','end'].map(key=><label key={key} className="flex-1 text-sm text-textSecondary capitalize">{key}
        <input type="time" step="60" value={row[key]} className="mt-1 block w-full bg-darkNavy text-textPrimary rounded-lg border border-cardBorder p-2"
          onChange={e=>changeRows(rows.map((r,i)=>i===index?{...r,[key]:e.target.value}:r))}/>
      </label>)}
      <button type="button" className="p-2 text-dangerRed text-sm" onClick={()=>changeRows(rows.filter((_,i)=>i!==index))}>Remove</button>
    </div>)}
    <button type="button" className="text-primaryGreen text-sm font-semibold" onClick={()=>changeRows([...rows,{start:rows.at(-1)?.end ?? '',end:''}])}>+ Add slot</button>
    </fieldset>}
    {selected?.length === 7 && <p className="text-amberCTA">All new bookings will be paused.</p>}
    <div className="flex flex-wrap items-center gap-3">
      <button disabled={busy || !draft} onClick={save} className="bg-primaryGreen text-darkNavy font-semibold py-3 px-6 rounded-lg disabled:opacity-50">{busy?'Saving…':'Save Schedule'}</button>
      <span role="status" className="text-sm text-textSecondary">{message}</span>
    </div>
  </section>;
}
