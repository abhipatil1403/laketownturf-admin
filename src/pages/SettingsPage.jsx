import React, { useState, useEffect } from 'react';
import { collection, onSnapshot, getDocs, doc, runTransaction } from 'firebase/firestore';
import { auth, db } from '../firebase';
import WeeklyClosures from './WeeklyClosures';
import PricingSettings from './PricingSettings';
import { Save, AlertTriangle } from 'lucide-react';

export default function SettingsPage() {
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [settings, setSettings] = useState({
    maintenanceMode: false,
    maintenanceMessage: '',
    maintenanceStartDate: '',
    maintenanceEndDate: '',
    officePhone: '',
    officeEmail: ''
  });
  
  const [initialSettings, setInitialSettings] = useState(null);

  useEffect(() => {
    setIsLoading(true);
    setError('');
    
    const docRef = doc(db, 'settings', 'general');
    const unsubscribe = onSnapshot(docRef, (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setSettings({
          maintenanceMode: data.maintenanceMode || false,
          maintenanceMessage: data.maintenanceMessage || '',
          maintenanceStartDate: data.maintenanceStartDate || '',
          maintenanceEndDate: data.maintenanceEndDate || '',
          officePhone: data.officePhone || '',
          officeEmail: data.officeEmail || ''
        });
        setInitialSettings({
          maintenanceMode: data.maintenanceMode || false,
          maintenanceMessage: data.maintenanceMessage || '',
          maintenanceStartDate: data.maintenanceStartDate || '',
          maintenanceEndDate: data.maintenanceEndDate || '',
          officePhone: data.officePhone || '',
          officeEmail: data.officeEmail || ''
        });
      } else {
        // Fallback or empty if not exists
        setInitialSettings({
          maintenanceMode: false,
          maintenanceMessage: '',
          maintenanceStartDate: '',
          maintenanceEndDate: '',
          officePhone: '',
          officeEmail: ''
        });
      }
      setIsLoading(false);
    }, (err) => {
      console.error(err);
      setError('Failed to fetch settings.');
      setIsLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const handleSave = async () => {
    if (isSaving) return;
    if (initialSettings && initialSettings.maintenanceMode !== settings.maintenanceMode &&
        !window.confirm(settings.maintenanceMode ? 'Pause new bookings and notify members?' : 'Resume bookings and notify members?')) return;
    setIsSaving(true);
    setError('');
    setSuccess('');
    try {
      const docRef = doc(db, 'settings', 'general');
      const changed = await runTransaction(db, async tx => {
        const previous = (await tx.get(docRef)).data() || {};
        if (Object.keys(settings).some(k => (previous[k] ?? (k==='maintenanceMode' ? false : '')) !== initialSettings?.[k]))
          throw new Error('Settings changed in another window. Reload before saving.');
        tx.set(docRef, settings, {merge:true});
        return Boolean(previous.maintenanceMode) !== settings.maintenanceMode;
      });
      
      // If maintenance mode toggled, send notification
      if (changed) {
        const usersSnap = await getDocs(collection(db, 'users'));
        const unique = new Set();
        usersSnap.forEach(docSnap => {
          const data = docSnap.data();
          if (data.fcmToken && !data.authDisabled) unique.add(data.fcmToken);
        });

        const tokens = [...unique];
        if (tokens.length > 0) {
          const title = settings.maintenanceMode ? 'Turf maintenance update' : 'Turf maintenance ended';
          const body = settings.maintenanceMode 
              ? (settings.maintenanceMessage || 'Turf bookings are temporarily paused. Open the app for details.') 
              : 'Check Home for available slots.';
              
          // Send in chunks of 500
          for (let i = 0; i < tokens.length; i += 500) {
             const chunk = tokens.slice(i, i + 500);
             await fetch('/.netlify/functions/notify', {
               method: 'POST',
               headers: { 'Content-Type': 'application/json', Authorization: 'Bearer '+await auth.currentUser.getIdToken() },
               body: JSON.stringify({ tokens: chunk, title, body, data: { link: 'laketownturf://home' } })
             }).catch(console.error);
          }
        }
      }
      
      setInitialSettings({ ...settings });
      setSuccess('Settings saved successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      console.error(err);
      setError('Failed to save settings.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setSettings(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value
    }));
  };

  if (isLoading) {
    return (
      <div className="py-20 flex justify-center">
        <div className="w-8 h-8 border-4 border-primaryGreen border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold text-textPrimary flex items-center">
          Settings
        </h1>
        <p className="text-textSecondary mt-1">Manage pricing, maintenance and office contact details.</p>
      </div>

      <PricingSettings />
      <WeeklyClosures />

      {error && (
        <div className="p-4 bg-dangerRed/10 border border-dangerRed/20 rounded-lg flex items-start space-x-3 text-dangerRed">
          <AlertTriangle size={20} className="mt-0.5 shrink-0" />
          <div>{error}</div>
        </div>
      )}

      {success && (
        <div className="p-4 bg-primaryGreen/10 border border-primaryGreen/20 rounded-lg text-primaryGreen">
          {success}
        </div>
      )}

      <div className="bg-darkNavySurface border border-cardBorder rounded-xl overflow-hidden">
        <div className="p-6 border-b border-cardBorder">
          <h2 className="text-xl font-bold text-textPrimary mb-4">Maintenance</h2>
          
          <div className="space-y-6">
            {/* Toggle */}
            <label className="flex items-center space-x-4 cursor-pointer">
              <div className="relative">
                <input 
                  type="checkbox" 
                  name="maintenanceMode"
                  checked={settings.maintenanceMode}
                  onChange={handleChange}
                  className="sr-only" 
                />
                <div className={`block w-14 h-8 rounded-full transition-colors ${settings.maintenanceMode ? 'bg-dangerRed' : 'bg-darkNavy border border-cardBorder'}`}></div>
                <div className={`dot absolute left-1 top-1 bg-white w-6 h-6 rounded-full transition-transform ${settings.maintenanceMode ? 'transform translate-x-6' : ''}`}></div>
              </div>
              <div>
                <div className="text-textPrimary font-medium">Pause new bookings</div>
                <div className="text-textSecondary text-sm">Players will see your message instead of available slots.</div>
              </div>
            </label>

            {/* Config Fields */}
            {settings.maintenanceMode && (
              <div className="space-y-4 pt-5 border-t border-cardBorder mt-4">
                <div>
                  <label htmlFor="maintenanceMessage" className="block text-sm font-medium text-textSecondary mb-1">Maintenance Message</label>
                  <textarea
                    id="maintenanceMessage" name="maintenanceMessage"
                    value={settings.maintenanceMessage}
                    onChange={handleChange}
                    rows="3"
                    className="w-full bg-darkNavy border border-cardBorder rounded-lg p-3 text-textPrimary focus:outline-none focus:border-primaryGreen transition-colors"
                    placeholder="e.g., Turf is currently closed for a tournament. We will resume bookings on Monday."
                  ></textarea>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="maintenanceStartDate" className="block text-sm font-medium text-textSecondary mb-1">Start Date (Optional)</label>
                    <input
                      type="date"
                      id="maintenanceStartDate" name="maintenanceStartDate"
                      value={settings.maintenanceStartDate}
                      onChange={handleChange}
                      className="w-full bg-darkNavy border border-cardBorder rounded-lg p-3 text-textPrimary focus:outline-none focus:border-primaryGreen transition-colors"
                    />
                  </div>
                  <div>
                    <label htmlFor="maintenanceEndDate" className="block text-sm font-medium text-textSecondary mb-1">End Date (Optional)</label>
                    <input
                      type="date"
                      id="maintenanceEndDate" name="maintenanceEndDate"
                      value={settings.maintenanceEndDate}
                      onChange={handleChange}
                      className="w-full bg-darkNavy border border-cardBorder rounded-lg p-3 text-textPrimary focus:outline-none focus:border-primaryGreen transition-colors"
                    />
                  </div>
                </div>
                <p className="text-xs text-textSecondary">
                  If dates are provided, maintenance mode will only apply between these dates. If left blank, it applies immediately and indefinitely.
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="p-4 bg-darkNavy/30 flex justify-end">
          <button
            onClick={handleSave}
            disabled={isSaving}
            className="flex items-center bg-primaryGreen text-darkNavy font-semibold py-3 px-6 rounded-lg hover:bg-emerald-300 transition-colors disabled:opacity-50"
          >
            <Save size={18} className="mr-2" />
            {isSaving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>

      <div className="bg-darkNavySurface border border-cardBorder rounded-xl overflow-hidden">
        <div className="p-6 border-b border-cardBorder">
          <h2 className="text-xl font-bold text-textPrimary mb-2">Office contact</h2>
          <p className="text-textSecondary text-sm mb-5">These details appear under Contact Office in the app profile.</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="officePhone" className="block text-sm font-medium text-textSecondary mb-1">Office phone</label>
              <input id="officePhone" name="officePhone" type="tel" value={settings.officePhone} onChange={handleChange} className="w-full bg-darkNavy border border-cardBorder rounded-lg p-3 text-textPrimary focus:outline-none focus:border-primaryGreen" placeholder="Add office phone number" />
            </div>
            <div>
              <label htmlFor="officeEmail" className="block text-sm font-medium text-textSecondary mb-1">Office email</label>
              <input id="officeEmail" name="officeEmail" type="email" value={settings.officeEmail} onChange={handleChange} className="w-full bg-darkNavy border border-cardBorder rounded-lg p-3 text-textPrimary focus:outline-none focus:border-primaryGreen" placeholder="Add office email address" />
            </div>
          </div>
        </div>
        <div className="p-4 bg-darkNavy/30 flex justify-end">
          <button onClick={handleSave} disabled={isSaving} className="flex items-center bg-primaryGreen text-darkNavy font-semibold py-3 px-6 rounded-lg hover:bg-emerald-300 transition-colors disabled:opacity-50">
            <Save size={18} className="mr-2" />{isSaving ? 'Saving...' : 'Save Office Contact'}
          </button>
        </div>
      </div>
    </div>
  );
}
