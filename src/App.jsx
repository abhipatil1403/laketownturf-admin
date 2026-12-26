import React, { useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from './firebase';
import { useAdminNotifications } from './hooks/useAdminNotifications';

import Login from './pages/Login';
import AdminLayout from './components/AdminLayout';

import UsersPage from './pages/UsersPage';
import SlotsPage from './pages/SlotsPage';
import BookingsPage from './pages/BookingsPage';
import SettingsPage from './pages/SettingsPage';
import FeedbackPage from './pages/FeedbackPage';
import PrivacyPolicy from './pages/PrivacyPolicy';
import TermsOfService from './pages/TermsOfService';
import AppRedirect from './pages/AppRedirect';

const DashboardPage = React.lazy(() => import('./pages/DashboardPage'));

function App() {
  const [user, setUser] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  // Set up background notifications for the admin
  useAdminNotifications(isAdmin);

  useEffect(() => {
    let unsubscribeSnapshot = null;
    const unsubscribeAuth = onAuthStateChanged(auth, (currentUser) => {
      if (currentUser) {
        setUser(currentUser);
        // Verify admin status with realtime listener
        const userDocRef = doc(db, 'users', currentUser.uid);
        unsubscribeSnapshot = onSnapshot(userDocRef, (userDoc) => {
          if (userDoc.exists() && userDoc.data().role === 'admin') {
            setIsAdmin(true);
          } else {
            setIsAdmin(false);
          }
          setLoading(false);
        });
      } else {
        setUser(null);
        setIsAdmin(false);
        if (unsubscribeSnapshot) unsubscribeSnapshot();
        setLoading(false);
      }
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeSnapshot) unsubscribeSnapshot();
    };
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-darkNavy flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-primaryGreen border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <BrowserRouter>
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
    </BrowserRouter>
  );
}

export default App;
