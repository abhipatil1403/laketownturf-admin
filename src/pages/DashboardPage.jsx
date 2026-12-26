import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { subDays, format } from 'date-fns';
import { db } from '../firebase';
import { Users, Calendar, IndianRupee, Clock } from 'lucide-react';

export default function DashboardPage() {
  const [stats, setStats] = useState({
    totalUsers: 0,
    pendingUsers: 0,
    todayBookings: 0,
    todayRevenue: 0,
  });
  const [chartData, setChartData] = useState([]);
  const [metric, setMetric] = useState('revenue');
  const [error, setError] = useState('');
  const [today, setToday] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const navigate = useNavigate();

  useEffect(() => {
    const timer = setInterval(() => setToday(format(new Date(), 'yyyy-MM-dd')), 30000);
    const failed = () => setError('Could not load the dashboard. Check your connection and reload.');

    const unsubUsers = onSnapshot(collection(db, 'users'), (snapshot) => {
      let total = 0;
      let pending = 0;
      snapshot.forEach(doc => {
        const data = doc.data();
        if (data.role !== 'admin') {
          total++;
          if ((data.status || 'pending').toLowerCase() === 'pending') pending++;
        }
      });
      setStats(s => ({ ...s, totalUsers: total, pendingUsers: pending }));
    }, failed);

    const last7Days = Array.from({ length: 7 }, (_, i) => format(subDays(new Date(today + 'T00:00'), i), 'yyyy-MM-dd')).reverse();
    const q = query(collection(db, 'bookings'), where('date', 'in', last7Days));
    const unsubBookings = onSnapshot(q, snap => {
      
      const revenueMap = {};
      const bookingsCountMap = {};
      last7Days.forEach(date => {
        revenueMap[date] = 0;
        bookingsCountMap[date] = 0;
      });
      
      snap.forEach(doc => {
        const data = doc.data();
        if (data.status?.toLowerCase() === 'confirmed' && revenueMap[data.date] !== undefined) {
          revenueMap[data.date] += (data.amount || 0);
          bookingsCountMap[data.date] += 1;
        }
      });
      
      setChartData(last7Days.map(date => ({
        name: format(new Date(date + 'T00:00'), 'EEE'),
        revenue: revenueMap[date],
        bookings: bookingsCountMap[date]
      })));
      setStats(s => ({ ...s, todayBookings: bookingsCountMap[today], todayRevenue: revenueMap[today] }));
    }, failed);

    return () => {
      clearInterval(timer);
      unsubUsers();
      unsubBookings();
    };
  }, [today]);

  if (error) return <p role="alert" className="text-dangerRed">{error}</p>;
  if (!chartData.length) {
    return (
      <div className="flex justify-center items-center h-full">
        <div className="w-8 h-8 border-4 border-primaryGreen border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  const money = amount => '₹' + amount.toLocaleString('en-IN');
  const statCards = [
    ["Bookings today", stats.todayBookings, Calendar, '/bookings', today],
    ["Registered users", stats.totalUsers, Users, '/users'],
    ["Pending approvals", stats.pendingUsers, Clock, '/users', 'pending']
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2 justify-between items-center">
        <h1 className="text-2xl font-bold">Overview</h1>
        <p className="text-textSecondary">{format(new Date(), 'EEEE, d MMMM yyyy')}</p>
      </div>
      <div className="metrics">
        <div className="pitch">
          <IndianRupee size={20} />
          <p>Revenue today</p><strong>{money(stats.todayRevenue)}</strong>
        </div>
        {statCards.map(([label, value, Icon, path, searchQuery]) => (
          <button key={label} onClick={() => navigate(path, { state: { searchQuery } })}>
            <Icon size={20} className={label === "Pending approvals" ? 'text-amberCTA' : 'text-primaryGreen'}/>
            <p>{label}</p><strong>{value}</strong>
          </button>
        ))}
      </div>
      <div className="bg-darkNavySurface border border-cardBorder rounded-xl p-4 sm:p-6 h-96 flex flex-col">
        <div className="flex flex-wrap justify-between gap-3 mb-6 items-center">
          <div><h2 className="text-lg font-semibold">Last 7 days</h2>
            <p className="text-sm text-textSecondary">Confirmed bookings only</p></div>
          <div className="flex gap-1">
            {['revenue','bookings'].map(key => <button key={key} aria-pressed={metric === key}
              className="capitalize px-3 py-2 rounded-lg aria-pressed:bg-primaryGreen/10 aria-pressed:text-primaryGreen text-textSecondary"
              onClick={() => setMetric(key)}>{key}</button>)}
          </div>
        </div>
        <div className="flex-1 min-h-0">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#75E9A4" stopOpacity={0.32}/>
                <stop offset="95%" stopColor="#75E9A4" stopOpacity={0}/>
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#2B433A" vertical={false} />
            <XAxis dataKey="name" stroke="#A8BEB4" axisLine={false} tickLine={false} />
            <YAxis stroke="#A8BEB4" axisLine={false} tickLine={false} width={52} allowDecimals={false} tickFormatter={val => metric === "revenue" ? money(val) : val} />
            <Tooltip 
              content={({ active, payload, label }) => {
                if (active && payload && payload.length) {
                  const data = payload[0].payload;
                  return (
                    <div className="bg-[#10231D] border border-[#2B433A] p-3 rounded-lg shadow-xl">
                      <p className="text-[#A8BEB4] mb-1 text-sm font-medium">{label}</p>
                      <p className="text-[#75E9A4] font-bold">Revenue: {money(data.revenue)}</p>
                      <p className="text-textPrimary font-bold mt-1">Bookings: {data.bookings}</p>
                    </div>
                  );
                }
                return null;
              }}
            />
            <Area isAnimationActive={false} type="monotone" dataKey={metric} stroke="#75E9A4" strokeWidth={3} fillOpacity={1} fill="url(#colorRevenue)" />
          </AreaChart>
        </ResponsiveContainer>
        </div>
      </div>

    </div>
  );
}
