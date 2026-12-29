import React from 'react';
import { FileText } from 'lucide-react';

export default function TermsOfService() {
  return (
    <div className="min-h-screen bg-neutral-950 text-white p-8 md:p-16">
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center space-x-4 mb-8">
          <FileText className="w-10 h-10 text-emerald-500" />
          <h1 className="text-4xl font-bold">Terms of Service</h1>
        </div>
        <p className="text-emerald-400 text-sm">Updated 30 December 2026</p>
        <p className="mt-3 mb-6 text-neutral-300">What to expect when you reserve a slot, pay, cancel or visit the turf.</p>
        <div className="divide-y divide-neutral-800 rounded-3xl bg-neutral-900 px-6">
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">Account and access</h2>
            <p className="leading-relaxed text-neutral-300">By using Lake Town Turf you agree to these terms and the society’s turf rules. Provide accurate details, keep your account private and book only for authorised players. The office reviews eligibility and can restrict access for misuse.</p>
          </section>
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">Booking a slot</h2>
            <p className="leading-relaxed text-neutral-300">Times are in Indian Standard Time. Check the date, time, guest passes and total including applicable fees before paying. Availability can change. A successful payment may still require office approval. Check Bookings for confirmation before visiting.</p>
          </section>
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">Payments</h2>
            <p className="leading-relaxed text-neutral-300">Cashfree handles new payments. If money is deducted while confirmation is pending, check Bookings before paying again. Contact the office with the transaction reference if the status stays unresolved. Never share an OTP or PIN.</p>
          </section>
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">Cancellation window</h2>
            <p className="leading-relaxed text-neutral-300">For eligible bookings, cancellation normally closes four hours before play. If later, the deadline is 15 minutes after booking, capped at the slot start. Cancel before the countdown ends in Bookings. No-shows do not qualify for a refund.</p>
          </section>
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">Refunds and closures</h2>
            <p className="leading-relaxed text-neutral-300">For an eligible Cashfree cancellation, the app requests the paid amount back to the original payment method. A pending refund is still processing. Check Bookings for updates and contact the office if it fails. If the office cancels a booking for maintenance, weather or an event, the full refund policy applies. A closure notice alone does not confirm a refund.</p>
          </section>
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">At the turf</h2>
            <p className="leading-relaxed text-neutral-300">Show your current booking receipt for QR verification. Do not alter receipts or use another person’s booking without permission. Follow staff instructions, supervise guests, protect belongings and report damage or unsafe conditions. Abuse, fraud or damage may result in loss of access.</p>
          </section>
          <section className="py-6">
            <h2 className="text-xl font-semibold mb-2">Questions and changes</h2>
            <p className="leading-relaxed text-neutral-300">Use Profile → Contact office for help with a booking or dispute. You can also visit the society office. Review the latest terms before booking. These terms do not limit rights that cannot be excluded by law.</p>
          </section>
        </div>
      </div>
    </div>
  );
}
