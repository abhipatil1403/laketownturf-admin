import React, { useEffect, useState } from 'react';
import { collection, onSnapshot, orderBy, query, doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { Check, MessageSquare, AlertTriangle } from 'lucide-react';

function formatDate(value) {
  if (!value?.toDate) return 'Just now';
  return value.toDate().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

export default function FeedbackPage() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingId, setSavingId] = useState('');

  useEffect(() => {
    const unsubscribe = onSnapshot(query(collection(db, 'feedback'), orderBy('createdAt', 'desc')), (snapshot) => {
      setItems(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      setLoading(false);
      setError('');
    }, (err) => {
      console.error(err);
      setError('Could not load feedback. Check your admin access and connection.');
      setLoading(false);
    });
    return unsubscribe;
  }, []);

  const [drafts, setDrafts] = useState({});
  const respond = async id => {
    if (savingId || !drafts[id]?.trim()) return;
    setSavingId(id);
    setError('');
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch('/.netlify/functions/member-updates', {
        method:'POST', headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({action:'reply', id, reply:drafts[id].trim()})
      });
      if (!res.ok) throw new Error();
      if ((await res.json()).deliveryFailed) setError('Reply saved. Push notification could not be delivered.');
      setDrafts(prev=>({...prev,[id]:''}));
    } catch { setError('Could not confirm the reply. Check the thread before retrying.'); }
    finally { setSavingId(''); }
  };

  const markReviewed = async (item) => {
    setSavingId(item.id);
    try {
      await updateDoc(doc(db, 'feedback', item.id), { status: 'reviewed', reviewedAt: serverTimestamp() });
    } catch (err) {
      console.error(err);
      setError('Could not update this feedback. Please try again.');
    } finally {
      setSavingId('');
    }
  };

  const newCount = items.filter((item) => item.status === 'new').length;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-bold text-textPrimary">Player feedback</h1><p className="text-textSecondary mt-1">Review suggestions and issues submitted from the app.</p></div>
        <div className="rounded-lg border border-cardBorder bg-darkNavySurface px-4 py-2 text-sm text-textSecondary"><span className="font-semibold text-primaryGreen">{newCount}</span> new</div>
      </div>
      {error && <div className="p-4 bg-dangerRed/10 border border-dangerRed/20 rounded-lg flex gap-3 text-dangerRed"><AlertTriangle size={20} />{error}</div>}
      {loading ? <div className="py-16 text-center text-textSecondary">Loading feedback…</div> : items.length === 0 ? (
        <div className="rounded-xl border border-cardBorder bg-darkNavySurface p-10 text-center"><MessageSquare className="mx-auto mb-3 text-textSecondary" /><p className="text-textPrimary font-medium">No feedback yet</p><p className="mt-1 text-sm text-textSecondary">New messages from players will appear here.</p></div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <article key={item.id} className="rounded-xl border border-cardBorder bg-darkNavySurface p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="mb-2 flex flex-wrap items-center gap-2"><span className="rounded-full bg-primaryGreen/10 px-2.5 py-1 text-xs font-semibold text-primaryGreen">{item.category || 'Other'}</span><span className={`rounded-full px-2.5 py-1 text-xs font-medium ${item.status === 'new' ? 'bg-amber-400/10 text-amber-300' : 'bg-white/5 text-textSecondary'}`}>{item.status || 'new'}</span><span className="text-xs text-textSecondary">{formatDate(item.createdAt)}</span></div>
                  <p className="whitespace-pre-wrap break-words text-textPrimary">{item.message}</p>
                  <p className="mt-3 text-sm text-textSecondary">{item.name || 'Player'}{item.flatNo ? ` · ${item.flatNo}` : ''}{item.email ? ` · ${item.email}` : ''}</p>
                </div>
                {item.status === 'new' && <button onClick={() => markReviewed(item)} disabled={!!savingId} className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-cardBorder px-3 py-2 text-sm text-textPrimary hover:border-primaryGreen disabled:opacity-50"><Check size={16} />{savingId === item.id ? 'Saving…' : 'Mark reviewed'}</button>}
              </div>
              <div className="mt-4 border-t border-cardBorder pt-4">
                {item.reply ? <>
                  <p className="text-xs text-primaryGreen font-semibold">Office reply · {formatDate(item.repliedAt)}</p>
                  <p className="mt-2 text-textPrimary whitespace-pre-wrap break-words">{item.reply}</p>
                </> : <form onSubmit={e=>{e.preventDefault();respond(item.id)}}>
                  <textarea aria-label="Office reply" placeholder="Write a reply to this player…" rows={3} maxLength={2000}
                    className="w-full rounded-lg bg-darkNavy border border-cardBorder text-textPrimary p-3 focus:border-primaryGreen"
                    value={drafts[item.id] || ''} onChange={e=>setDrafts({...drafts,[item.id]:e.target.value})}/>
                  <div className="mt-2 flex justify-between items-center">
                    <span className="text-xs text-textSecondary">Replies are visible to the sender and cannot be edited.</span>
                    <button disabled={!!savingId || !drafts[item.id]?.trim()} className="bg-primaryGreen rounded-lg px-4 py-2 font-medium text-darkNavy disabled:opacity-50">Send reply</button>
                  </div>
                </form>}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
