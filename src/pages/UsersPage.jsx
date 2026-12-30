import React, { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { collection, query, onSnapshot, doc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { CheckCircle, XCircle, Search, MoreVertical, ShieldOff, ShieldCheck, Trash2, Eraser, RotateCcw } from 'lucide-react';
import { auth } from '../firebase';
import { format } from 'date-fns';

export default function UsersPage() {
  const location = useLocation();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState(location.state?.searchQuery || '');
  const [filterText, setQuery] = useState(searchQuery);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(searchQuery.trim().toLowerCase()), 160);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Revocation Modal State
  const [revokingUserId, setRevokingUserId] = useState(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revokeOtherReason, setRevokeOtherReason] = useState('');
  const [actionUser, setActionUser] = useState(null);
  const [actionType, setActionType] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);

  const PREDEFINED_REVOKE_REASONS = [
    'Maintenance dues not cleared',
    'Not a verified resident of the society',
    'Violation of turf rules',
    'Other'
  ];

  useEffect(() => {
    const q = query(collection(db, 'users'));
    const unsubscribe = onSnapshot(q, (querySnapshot) => {
      const usersData = [];
      querySnapshot.forEach((doc) => {
        usersData.push({ id: doc.id, ...doc.data() });
      });
      setUsers(usersData);
      setLoading(false);
    }, (error) => {
      console.error("Error fetching users: ", error);
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const handleUpdateStatus = async (userId, newStatus, reason = null) => {
    try {
      if (!window.confirm((newStatus === 'active' ? 'Approve access for ' : 'Revoke access for ')+(users.find(u=>u.id===userId)?.email || userId)+'?')) return;
      const userRef = doc(db, 'users', userId);
      const updateData = { status: newStatus };
      if (reason && newStatus === 'rejected') {
        updateData.revocationReason = reason;
      }
      await updateDoc(userRef, updateData);

      // Send Push Notification
      const user = users.find(u => u.id === userId);
      if (user && user.fcmToken) {
        const title = newStatus === 'active' ? 'Account approved' : 'Access revoked';
        let body = newStatus === 'active' 
          ? 'Your Lake Town Turf account has been approved. You can now book slots!'
          : 'Contact the society office about your account access.';
        
        if (reason && newStatus === 'rejected') {
          body += ` Reason: ${reason}`;
        }
          
        fetch('/.netlify/functions/notify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer '+await auth.currentUser.getIdToken() },
          body: JSON.stringify({ token: user.fcmToken, recipientUid: userId, title, body, data: { link: newStatus === 'active' ? 'laketownturf://home' : 'laketownturf://profile' } })
        }).catch(err => console.error('Notification error:', err));
      }
    } catch (error) {
      console.error("Error updating user status: ", error);
      alert("Failed to update user status.");
    }
  };

  const runUserAction = async () => {
    if (!actionUser || !actionType || actionBusy) return;
    if (!window.confirm(actionCopy[actionType][0]+' '+(actionUser.email || actionUser.name)+'\n'+actionCopy[actionType][1])) return;
    setActionBusy(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch('/.netlify/functions/admin-user-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ userId: actionUser.id, action: actionType }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Action failed');
      alert(result.submitted ? 'Action completed. Notification submitted.' : 'Action completed. No notification could be submitted.');
      setActionUser(null);
      setActionType(null);
    } catch (error) {
      alert(error.message || 'The user action could not be completed.');
    } finally {
      setActionBusy(false);
    }
  };

  const actionCopy = {
    delete_account: ['Delete account and all data?', 'This removes the account, profile and booking history. Payment records are retained for reconciliation.'],
    clear_data: ['Clear user data?', 'This clears profile details, booking history and waitlists. Payment records are retained. The member must complete their profile again.'],
    disable_auth: ['Disable sign-in?', 'The user will be unable to sign in until access is enabled again.'],
    enable_auth: ['Enable sign-in?', 'This allows the user to sign in again.'],
    reset_profile: ['Reset profile?', 'This clears the profile fields and returns the user to pending approval.'],
  };

  if (loading) {
    return <div className="text-textSecondary">Loading users...</div>;
  }

  const getFilteredUsers = () => {
    let filtered = users.filter(u => u.role !== 'admin');

    if (filterText) {
      const q = filterText;
      filtered = filtered.filter(u => {
        return (u.name?.toLowerCase().includes(q) ||
                u.email?.toLowerCase().includes(q) ||
                u.phone?.toLowerCase().includes(q) ||
                u.flatNo?.toLowerCase().includes(q) ||
                u.address?.toLowerCase().includes(q) ||
                u.type?.toLowerCase().includes(q) ||
                (u.status || 'pending').toLowerCase().includes(q));
      });
    }

    // Sort: pending users first (newest createdAt first within group),
    // then all other statuses (also newest createdAt first)
    filtered.sort((a, b) => {
      const isAPending = (a.status || 'pending').toLowerCase() === 'pending';
      const isBPending = (b.status || 'pending').toLowerCase() === 'pending';

      if (isAPending && !isBPending) return -1;
      if (!isAPending && isBPending) return 1;

      // Within the same group, newest first
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

    return filtered;
  };

  const filteredUsers = getFilteredUsers();

  return (
    <div>
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 mb-8">
        <div>
          <h2 className="text-2xl font-bold text-textPrimary">Users</h2>
          <p className="text-textSecondary mt-1">Approve or reject turf registrations.</p>
        </div>
        <div className="relative w-full xl:w-64">
          <input
            type="search" aria-label="Search users"
            placeholder="Search users..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-darkNavySurface border border-cardBorder rounded-lg text-textPrimary focus:outline-none focus:border-primaryGreen transition-colors"
          />
          <Search className="absolute left-3 top-2.5 text-textSecondary" size={18} />
        </div>
      </div>

      <div className="bg-darkNavySurface border border-cardBorder rounded-xl overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-darkNavy/50 border-b border-cardBorder text-textSecondary text-sm uppercase tracking-wider">
              <th className="py-4 px-6 font-medium">Name</th>
              <th className="py-4 px-6 font-medium">Contact</th>
              <th className="py-4 px-6 font-medium">Residence</th>
              <th className="py-4 px-6 font-medium">Joined</th>
              <th className="py-4 px-6 font-medium">Status</th>
              <th className="py-4 px-6 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-cardBorder">
            {filteredUsers.length === 0 ? (
              <tr>
                <td colSpan="6" className="py-8 text-center text-textSecondary">No users found matching your search.</td>
              </tr>
            ) : (
              filteredUsers.map((user) => {
                const statusStr = (user.status || 'pending').toLowerCase();
                return (
              <tr key={user.id} className="hover:bg-darkNavy/30 transition-colors">
                <td data-label="Name" className="py-4 px-6">
                  <div className="font-medium text-textPrimary">{user.name}</div>
                  <div className="text-sm text-textSecondary">{user.email}</div>
                </td>
                <td data-label="Contact" className="py-4 px-6 text-textSecondary">{user.phone}</td>
                <td data-label="Residence" className="py-4 px-6">
                  <div className="text-textPrimary">
                    {user.type === 'OUTSIDER' ? (user.address || 'No Address') : (user.flatNo || 'N/A')}
                  </div>
                  <div className="text-xs text-textSecondary px-2 py-0.5 bg-darkNavy inline-block rounded border border-cardBorder mt-1">
                    {user.type}
                  </div>
                </td>
                <td data-label="Joined" className="py-4 px-6">
                  <div className="text-sm text-textPrimary">
                    {user.createdAt ? format(new Date(user.createdAt), 'dd MMM yyyy') : '-'}
                  </div>
                  <div className="text-xs text-textSecondary">
                    {user.createdAt ? format(new Date(user.createdAt), 'hh:mm a') : ''}
                  </div>
                </td>
                <td data-label="Status" className="py-4 px-6">
                  <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium uppercase ${
                    statusStr === 'active' 
                      ? 'bg-primaryGreen/10 text-primaryGreen border border-primaryGreen/20'
                      : statusStr === 'rejected'
                      ? 'bg-dangerRed/10 text-dangerRed border border-dangerRed/20'
                      : 'bg-amberCTA/10 text-amberCTA border border-amberCTA/20'
                  }`}>
                    {statusStr}
                  </span>
                </td>
                <td data-label="Actions" className="py-4 px-6 text-right">
                  {statusStr === 'pending' && (
                    <div className="flex justify-end space-x-2">
                      <button
                        onClick={() => handleUpdateStatus(user.id, 'active')}
                        className="p-2 text-primaryGreen hover:bg-primaryGreen/10 rounded-lg transition-colors tooltip-trigger"
                        title="Approve"
                      >
                        <CheckCircle size={20} />
                      </button>
                      <button
                        onClick={() => {
                          setRevokingUserId(user.id);
                          setRevokeReason(PREDEFINED_REVOKE_REASONS[0]);
                          setRevokeOtherReason('');
                        }}
                        className="p-2 text-dangerRed hover:bg-dangerRed/10 rounded-lg transition-colors"
                        title="Reject"
                      >
                        <XCircle size={20} />
                      </button>
                    </div>
                  )}
                  {statusStr === 'active' && (
                    <button
                      onClick={() => {
                        setRevokingUserId(user.id);
                        setRevokeReason(PREDEFINED_REVOKE_REASONS[0]);
                        setRevokeOtherReason('');
                      }}
                      className="text-sm text-dangerRed hover:underline"
                    >
                      Revoke Access
                    </button>
                  )}
                  {statusStr === 'rejected' && (
                    <button
                      onClick={() => handleUpdateStatus(user.id, 'active')}
                      className="text-sm text-primaryGreen hover:underline"
                    >
                      Grant Access
                    </button>
                  )}
                  <button
                    onClick={() => { setActionUser(user); setActionType(user.authDisabled ? 'enable_auth' : 'disable_auth'); }}
                    className="p-2 text-textSecondary hover:text-textPrimary rounded-lg"
                    title={user.authDisabled ? 'Enable sign-in' : 'Disable sign-in'}
                  >
                    {user.authDisabled ? <ShieldCheck size={18} /> : <ShieldOff size={18} />}
                  </button>
                  <button
                    onClick={() => { setActionUser(user); setActionType('delete_account'); }}
                    className="p-2 text-dangerRed hover:bg-dangerRed/10 rounded-lg"
                    title="Delete account and data"
                  >
                    <Trash2 size={18} />
                  </button>
                </td>
              </tr>
                );
              })
            )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Revocation Modal */}
      {revokingUserId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-darkNavySurface border border-cardBorder rounded-xl p-6 w-full max-w-md shadow-2xl">
            <h3 className="text-xl font-bold text-textPrimary mb-2 flex items-center">
              <XCircle className="text-dangerRed mr-2" size={24} />
              Revoke User Access
            </h3>
            <p className="text-textSecondary text-sm mb-4">
              Please provide a reason for rejecting or revoking this user. This will be shown to them in the app.
            </p>
            
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-textSecondary mb-1">Reason</label>
                <select
                  value={revokeReason}
                  onChange={(e) => setRevokeReason(e.target.value)}
                  className="w-full bg-darkNavy border border-cardBorder rounded-lg p-2.5 text-textPrimary focus:outline-none focus:border-dangerRed transition-colors"
                >
                  {PREDEFINED_REVOKE_REASONS.map(r => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>

              {revokeReason === 'Other' && (
                <div>
                  <label className="block text-sm font-medium text-textSecondary mb-1">Specific Reason</label>
                  <textarea
                    value={revokeOtherReason}
                    onChange={(e) => setRevokeOtherReason(e.target.value)}
                    placeholder="Enter the specific reason for revocation..."
                    className="w-full bg-darkNavy border border-cardBorder rounded-lg p-2.5 text-textPrimary focus:outline-none focus:border-dangerRed transition-colors min-h-[80px] resize-y"
                  />
                </div>
              )}
            </div>

            <div className="mt-6 flex justify-end space-x-3">
              <button
                onClick={() => setRevokingUserId(null)}
                className="px-4 py-2 text-textSecondary hover:text-textPrimary transition-colors"
              >
                Go Back
              </button>
              <button
                onClick={() => {
                  const finalReason = revokeReason === 'Other' ? revokeOtherReason.trim() : revokeReason;
                  if (revokeReason === 'Other' && !finalReason) {
                    alert("Please enter a specific reason.");
                    return;
                  }
                  handleUpdateStatus(revokingUserId, 'rejected', finalReason);
                  setRevokingUserId(null);
                }}
                className="px-4 py-2 bg-dangerRed text-darkNavy font-bold rounded hover:bg-opacity-90 transition-colors"
              >
                Revoke Access
              </button>
            </div>
          </div>
        </div>
      )}

      {actionUser && actionType && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-darkNavySurface border border-cardBorder rounded-xl p-6 w-full max-w-md shadow-2xl">
            <h3 className="text-xl font-bold text-textPrimary mb-2">{actionCopy[actionType][0]}</h3>
            <p className="text-textSecondary text-sm mb-4">
              {actionCopy[actionType][1]}<br />
              <span className="text-textPrimary font-medium">{actionUser.name || actionUser.email}</span>
            </p>
            {!actionType.endsWith("_auth") && <div className="grid grid-cols-2 gap-2 mb-5">
              {[
                ['clear_data', 'Clear data', Eraser],
                ['reset_profile', 'Reset profile', RotateCcw],
              ].map(([type, label, Icon]) => (
                <button key={type} onClick={() => setActionType(type)} className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm ${actionType === type ? 'border-primaryGreen text-primaryGreen' : 'border-cardBorder text-textSecondary'}`}>
                  <Icon size={16} /> {label}
                </button>
              ))}
            </div>}
            <div className="flex justify-end gap-3">
              <button onClick={() => { setActionUser(null); setActionType(null); }} className="px-4 py-2 text-textSecondary">Cancel</button>
              <button disabled={actionBusy} onClick={runUserAction} className={`px-4 py-2 rounded font-bold ${actionType === 'delete_account' ? 'bg-dangerRed text-darkNavy' : 'bg-primaryGreen text-darkNavy'}`}>
                {actionBusy ? 'Working…' : actionType === 'delete_account' ? 'Delete permanently' : actionCopy[actionType][0].replace('?', '')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
