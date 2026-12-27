import { useEffect, useState } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';

const defaults = { gatewayPercent: 1.95, gstPercent: 18, guestPass: 100 };
const fields = [
  ['gatewayPercent', 'Gateway fee (%)', 100],
  ['gstPercent', 'GST on fee (%)', 100],
  ['guestPass', 'Guest pass (₹)', 100000],
];

export default function PricingSettings() {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => onSnapshot(doc(db,'settings','general'), snap => {
    setDraft(old => old ?? {...defaults, ...snap.data()?.pricing});
  }, () => setMessage('Unable to load pricing. Refresh to retry.')), []);
  if (!draft) return <p>{message || 'Loading pricing…'}</p>;
  const validFields = fields.every(([key,,max]) => /^\d+(\.\d{1,2})?$/.test(String(draft[key])) && Number(draft[key]) <= max);
  const rate = Math.round(draft.gatewayPercent * 100) * (10000 + Math.round(draft.gstPercent * 100));
  const subtotal = 30000 + Math.round(draft.guestPass * 100);
  const valid = validFields && rate < 100000000;
  const fee = valid ? Math.round(subtotal * 100000000 / (100000000 - rate)) - subtotal : 0;
  const money = n => '₹' + (n / 100).toFixed(2);

  async function save(e) {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    try {
      const pricing = Object.fromEntries(fields.map(([key]) => [key, Number(draft[key])]));
      await setDoc(doc(db,'settings','general'), {pricing}, {merge:true});
      setMessage('Pricing saved for all new checkouts.');
    } catch {
      setMessage('Could not save pricing. Please try again.');
    } finally { setBusy(false); }
  }

  return <form onSubmit={save} className="bg-darkNavySurface border border-cardBorder rounded-xl p-6 space-y-5">
    <div>
      <h2 className="text-lg font-semibold text-textPrimary">Booking pricing</h2>
      <p className="text-sm text-textSecondary mt-1">Applies to every slot, including custom prices. The player total covers the gateway deduction on the full payment, including passes. GST applies only to the fee.</p>
    </div>
    <div className="grid sm:grid-cols-3 gap-4">
      {fields.map(([key,label,max]) => <label key={key} className="text-sm text-textSecondary">{label}
        <input className="mt-2 w-full bg-darkNavy border border-cardBorder rounded-lg p-3 text-textPrimary focus:border-primaryGreen"
          type="number" min="0" max={max} step="0.01" required disabled={busy} value={draft[key]}
          onChange={e=>{setMessage('');setDraft({...draft,[key]:e.target.value});}}/>
      </label>)}
    </div>
    {valid ? <div className="rounded-lg bg-darkNavy p-4 text-sm text-textSecondary space-y-2">
      <div className="flex justify-between"><span>Effective deduction</span><strong className="text-primaryGreen">{rate / 1000000}%</strong></div>
      <div>Example · ₹300 slot + one {money(Math.round(draft.guestPass*100))} guest pass</div>
      <div className="flex justify-between"><span>Included fee and GST</span><span>{money(fee)}</span></div>
      <div className="flex justify-between text-textPrimary font-semibold"><span>Player pays</span><span>{money(subtotal+fee)}</span></div>
      <div className="flex justify-between text-primaryGreen font-semibold"><span>Expected society net</span><span>{money(subtotal)}</span></div>
    </div> : <p className="text-dangerRed">Combined deduction must be below 100%. Use up to two decimals. Rates must be 0–100% and guest passes ₹0–100,000.</p>}
    <div className="flex flex-wrap items-center gap-3">
      <button disabled={!valid || busy} className="bg-primaryGreen text-darkNavy font-semibold py-3 px-6 rounded-lg disabled:opacity-50">{busy ? 'Saving…' : 'Save Pricing'}</button>
      <span role="status" className="text-sm text-textSecondary">{message}</span>
    </div>
  </form>;
}
