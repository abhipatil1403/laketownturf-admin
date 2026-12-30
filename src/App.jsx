import React, { useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from './firebase';
import { useAdminNotifications } from './hooks/useAdminNotifications';

import Login from './pages/Login';
import AdminLayout from './components/AdminLayout';

const UsersPage = React.lazy(() => import('./pages/UsersPage'));
const SlotsPage = React.lazy(() => import('./pages/SlotsPage'));
const BookingsPage = React.lazy(() => import('./pages/BookingsPage'));
const SettingsPage = React.lazy(() => import('./pages/SettingsPage'));
const FeedbackPage = React.lazy(() => import('./pages/FeedbackPage'));
import PrivacyPolicy from './pages/PrivacyPolicy';
import TermsOfService from './pages/TermsOfService';
import AppRedirect from './pages/AppRedirect';

const DashboardPage = React.lazy(() => import('./pages/DashboardPage'));

function App() {
  // Public pages need neither a Firebase session nor admin listeners.
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path === '/privacy') return <PrivacyPolicy />;
  if (path === '/terms') return <TermsOfService />;
  return <AdminApp />;
}

function AdminApp() {
  const [issue, setIssue] = useState('');
  const [offline, setOffline] = useState(!navigator.onLine);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  const [user, setUser] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  // Set up background notifications for the admin
  useAdminNotifications(isAdmin);

  useEffect(() => {
    let unsubscribeSnapshot = null;
    let previousUid;
    const unsubscribeAuth = onAuthStateChanged(auth, (currentUser) => {
      unsubscribeSnapshot?.();
      unsubscribeSnapshot = null;
      setIsAdmin(false);
      setUser(currentUser);
      setIssue('');
      setLoading(!!currentUser);
      if (!currentUser) {
        if (previousUid && window.location.pathname !== '/login') setIssue('Your session ended. Sign in again.');
        previousUid = null;
        return;
      }
      previousUid = currentUser.uid;
      const denied = message => {
        setIsAdmin(false);
        setLoading(false);
        setIssue(message);
      };
      unsubscribeSnapshot = onSnapshot(doc(db, 'users', currentUser.uid), {includeMetadataChanges:true}, snapshot => {
        if (auth.currentUser?.uid !== currentUser.uid || snapshot.metadata.fromCache) return;
        if (snapshot.data()?.role !== 'admin') return denied('This account does not have administrator access.');
        setIssue('');
        setIsAdmin(true);
        setLoading(false);
      }, error => {
        if (auth.currentUser?.uid !== currentUser.uid) return;
        denied(error.code === 'permission-denied' ? 'Administrator access denied.' :
          error.code === 'unauthenticated' ? 'Your session expired. Sign in again.' : 'Could not verify access. Please retry.');
      });
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeSnapshot) unsubscribeSnapshot();
    };
  }, []);

  useEffect(() => {
    if (!loading) { setSlow(false); return; }
    const timer = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(timer);
  }, [loading]);

  if (loading || issue) return (
    <main className="min-h-screen bg-darkNavy text-textPrimary flex flex-col gap-4 items-center justify-center p-6 text-center">
      {loading && !offline && <div className="w-8 h-8 border-4 border-primaryGreen border-t-transparent rounded-full animate-spin" />}
      <p role="status">{issue || (offline ? 'Offline. Reconnect to verify access.' : slow ? 'Still checking access. Check your connection.' : 'Checking access…')}</p>
      {(slow || issue) && <button className="text-primaryGreen" onClick={() => window.location.reload()}>Retry</button>}
      {issue && <button className="text-primaryGreen" onClick={async () => {
        try { await auth.signOut(); window.location.replace('/login'); }
        catch { setIssue('Could not sign out. Please retry.'); }
      }}>Sign in again</button>}
    </main>
  );

  return (
    <BrowserRouter>
      {offline && <div role="alert" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 bg-darkNavy text-white rounded-xl p-3 shadow-lg">
        Offline. Data may be out of date. Reconnect before making changes.
      </div>}
      <React.Suspense fallback={<p role="status" className="p-6 text-textSecondary">Loading…</p>}>
      <Routes>
        <Route 
          path="/login" 
          element={!user ? <Login /> : (isAdmin ? <Navigate to="/users" /> : <div className="min-h-screen bg-darkNavy flex items-center justify-center text-textSecondary">Configuring admin access... Please wait.</div>)} 
        />
        
        {/* Public Legal Routes */}
        <Route path="/privacy" element={<PrivacyPolicy />} />
        <Route path="/terms" element={<TermsOfService />} />

        {/* Deep Link Redirect Routes */}
        <Route path="/invite" element={<AppRedirect />} />
        <Route path="/booking/:bookingId" element={<AppRedirect />} />
        
        {/* Protected Admin Routes */}
        <Route 
          path="/" 
          element={user && isAdmin ? <AdminLayout /> : <Navigate to="/login" />}
        >
          <Route index element={<React.Suspense fallback={<p role="status">Loading overview…</p>}><DashboardPage /></React.Suspense>} />
          <Route path="users" element={<UsersPage />} />
          <Route path="slots" element={<SlotsPage />} />
          <Route path="bookings" element={<BookingsPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="feedback" element={<FeedbackPage />} />
        </Route>
      </Routes>
      </React.Suspense>
    </BrowserRouter>
  );
}

export default App;
