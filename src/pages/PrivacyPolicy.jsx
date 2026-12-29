import React from 'react';
import { Shield } from 'lucide-react';

export default function PrivacyPolicy() {
  return (
    <div className="min-h-screen bg-neutral-950 text-white p-8 md:p-16">
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center space-x-4 mb-8">
          <Shield className="w-10 h-10 text-emerald-500" />
          <h1 className="text-4xl font-bold">Privacy Policy</h1>
        </div>
        <p className="text-emerald-400 text-sm">Updated 30 December 2026</p>
        <p className="mt-3 mb-6 text-neutral-300">How Lake Town Turf uses your information to manage access, bookings and payments.</p>
        <div className="divide-y divide-neutral-800 rounded-3xl bg-neutral-900 px-6">
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">Your account</h2>
            <p className="leading-relaxed text-neutral-300">The society office uses your name, email address, phone number, membership details, flat number and profile photo where provided to identify you, verify eligibility and manage access. Firebase Authentication handles sign-in.</p>
          </section>
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">Players and bookings</h2>
            <p className="leading-relaxed text-neutral-300">We use booking times, player and guest details, saved favourites and attendance-related booking history to manage slots, show activity, suggest times and calculate badges and streaks. Member names and flat details may appear in player selection. Ask players before entering their details.</p>
          </section>
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">Receipts and refunds</h2>
            <p className="leading-relaxed text-neutral-300">Cashfree processes new payments. We use order and transaction references, amounts, payment status and refund records for receipts, reconciliation and cancellations. Refund requests may pass through Make. Authorised staff can scan the receipt QR code to check booking validity. Share receipts only with people you trust.</p>
          </section>
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">Messages and feedback</h2>
            <p className="leading-relaxed text-neutral-300">We use your device notification token and preferences for booking updates, reminders and optional activity alerts. The office can read your feedback and reply. Avoid including passwords, payment credentials or sensitive personal information.</p>
          </section>
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">Services and diagnostics</h2>
            <p className="leading-relaxed text-neutral-300">Google Firebase supports sign-in, database updates and notifications. Analytics and Crashlytics can process app activity, device identifiers, device information and crash reports. Netlify hosts services that handle booking operations and office requests.</p>
          </section>
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">Your choices</h2>
            <p className="leading-relaxed text-neutral-300">Use Profile to edit your name and manage favourites and notification preferences. Android settings control delivery of all notifications. For access, correction, deletion or privacy concerns, contact the society office in person or through Profile → Contact office. Signing out leaves your records intact.</p>
          </section>
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">Records and retention</h2>
            <p className="leading-relaxed text-neutral-300">Booking, payment and support records may be needed after a booking ends for refunds, accounting and dispute resolution. The office can explain retention periods and which records must be kept when you request deletion.</p>
          </section>
        </div>
      </div>
    </div>
  );
}
