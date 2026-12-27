import { useState } from 'react';
import { doc, setDoc, deleteField } from 'firebase/firestore';
import { db } from '../firebase';

export default function DateSchedule({date, regular, saved, bookings}) {
  const [draft,setDraft] = useState(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [error,setError] = useState('');
  const value = draft ?? saved ?? {kind:'special',message:'',slots:regular};
  const rows = value.slots;
  const custom = value.kind === 'special';
  const input = 'rounded-lg bg-darkNavy border border-cardBorder p-2 w-full text-textPrimary';
  function change(patch) {
    setMessage('');
    setError('');
    setDraft({...value,...patch});
  }
  async function save(reset) {
    setError('');
    setMessage('');
    const slots = custom ? [...rows].sort((a,b)=>a.start.localeCompare(b.start)) : [];
    if (!reset && custom) {
      if (!slots.length) return setError('Add a time or choose a full-day closure.');
      if (slots.some(({start,end},i)=>!start || !end || start>=end || (i && start<slots[i-1].end)))
        return setError('Use same-day times with a later end and no overlaps.');
    }
    setBusy(true);
    try {
      const entry = reset ? deleteField() : {kind:value.kind,message:value.message.trim(),slots};
      await setDoc(doc(db,'settings','general'),{dateOverrides:{[date]:entry}},{merge:true});
      setDraft(null);
      setMessage(reset?'Weekly schedule restored.':'Saved for this date only.');
    } catch { setError('Could not save this date. Please retry.'); }
    finally { setBusy(false); }
  }
  return <section className="p-5 space-y-4 rounded-xl bg-darkNavySurface border border-cardBorder">
    <div className="flex flex-wrap gap-2 items-center justify-between">
      <h2 className="text-textPrimary font-semibold">One-day schedule · {date}</h2>
      <span className="text-primaryGreen text-sm">{saved ? 'Date override active' : 'Following weekly schedule'}</span>
    </div>
    <fieldset disabled={busy} className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {[['special','Edit slots'],['holiday','Holiday · closed'],['event','Society event · closed']].map(([kind,label])=>
          <button key={kind} type="button" aria-pressed={value.kind===kind}
            className={'px-3 py-2 rounded-lg text-sm '+(value.kind===kind?'bg-primaryGreen text-darkNavy':'bg-darkNavy text-textSecondary')}
            onClick={()=>change({kind,slots:kind==='special' && !rows.length ? regular : rows})}>{label}</button>)}
      </div>
      {custom && <>
        <p className="text-sm text-textSecondary">These times replace the weekly slots for this date only. Remove a time to reserve it for an event. All times are IST.</p>
        {rows.map((r,i)=><div className="flex flex-wrap items-end gap-3" key={i}>
          {['start','end'].map(key=><label key={key} className="flex-1 capitalize text-sm text-textSecondary">{key}
            <input type="time" className={input} value={r[key]} onChange={e=>change({slots:rows.map((row,j)=>j===i?{...row,[key]:e.target.value}:row)})}/>
          </label>)}
          <button type="button" className="text-dangerRed text-sm p-2" onClick={()=>change({slots:rows.filter((_,j)=>i!==j)})}>Remove</button>
        </div>)}
        <button type="button" className="text-sm font-semibold text-primaryGreen" onClick={()=>change({slots:[...rows,{start:rows.at(-1)?.end??'',end:''}]})}>+ Add slot</button>
      </>}
      <label className="block text-sm text-textSecondary">Message for players (optional)
        <input maxLength={180} className={input} value={value.message} onChange={e=>change({message:e.target.value})}
          placeholder="e.g. Society sports day until 4 pm"/>
      </label>
      {bookings.length>0 && <p className="text-amberCTA text-sm">Existing bookings stay valid. Review them before closing the turf. {bookings.map(b=>b.startTime+'–'+b.endTime).join(', ')}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={!draft} onClick={()=>save(false)} className="bg-primaryGreen text-darkNavy rounded-lg font-semibold px-4 py-2 disabled:opacity-50">{busy?'Saving…':'Save this date'}</button>
        {saved && <button type="button" onClick={()=>save(true)} className="text-primaryGreen px-3">Restore weekly schedule</button>}
      </div>
    </fieldset>
    <p role="status" className={error?'text-dangerRed':'text-textSecondary'}>{error||message}</p>
  </section>;
}
