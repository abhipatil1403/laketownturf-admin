import React, { useState } from 'react';
import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { LayoutDashboard, Users, Calendar, Clock, LogOut, Settings, Menu, X, MessageSquare } from 'lucide-react';
import { auth } from '../firebase';
import { signOut } from 'firebase/auth';

export default function AdminLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();
  const opener = React.useRef(null);
  const closeButton = React.useRef(null);
  React.useLayoutEffect(() => {
    if (!sidebarOpen) return;
    const desktop = window.matchMedia('(min-width: 768px)');
    const reset = () => { if (desktop.matches) setSidebarOpen(false); };
    desktop.addEventListener('change', reset);
    closeButton.current?.focus();
    return () => desktop.removeEventListener('change', reset);
  }, [sidebarOpen]);
  const dismiss = React.useCallback(() => {
    setSidebarOpen(false);
    requestAnimationFrame(() => opener.current?.focus());
  }, []);
  React.useEffect(() => {
    if (!sidebarOpen) return;
    const close = e => { if (e.key === 'Escape') dismiss(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [sidebarOpen, dismiss]);
  const navigate = useNavigate();

  const handleLogout = async () => {
    if (window.confirm("Are you sure you want to log out?")) {
      await signOut(auth);
      navigate('/login');
    }
  };

  const navItems = [
    { name: 'Dashboard', path: '/', icon: <LayoutDashboard size={20} />, exact: true },
    { name: 'Users', path: '/users', icon: <Users size={20} /> },
    { name: 'Slots', path: '/slots', icon: <Clock size={20} /> },
    { name: 'Bookings', path: '/bookings', icon: <Calendar size={20} /> },
    { name: 'Feedback', path: '/feedback', icon: <MessageSquare size={20} /> },
    { name: 'Settings', path: '/settings', icon: <Settings size={20} /> },
  ];

  return (
    <div className="flex flex-col md:flex-row h-dvh bg-darkNavy text-textPrimary overflow-hidden">
      
      {/* Mobile Header */}
      <div inert={sidebarOpen} className="md:hidden flex items-center justify-between p-4 border-b border-cardBorder bg-darkNavySurface shrink-0 z-20">
        <div className="flex items-center">
          <img src="/pitch.svg" width="38" height="38" decoding="async" alt="" />
            <div className="ml-3"><strong>Lake Town Turf</strong><div className="eyebrow">Admin</div></div>
        </div>
        <button ref={opener} aria-expanded={sidebarOpen} aria-controls="admin-nav" aria-label="Open navigation" onClick={() => setSidebarOpen(true)} className="p-2 text-textSecondary hover:text-textPrimary">
          <Menu size={24} />
        </button>
      </div>

      {/* Overlay for mobile sidebar */}
      {sidebarOpen && (
        <div 
          className="md:hidden fixed inset-0 bg-black/50 z-30" 
          onClick={dismiss}
        />
      )}

      {/* Sidebar */}
      <aside id="admin-nav" aria-label="Admin navigation" role={sidebarOpen ? 'dialog' : undefined} aria-modal={sidebarOpen || undefined} className={`
        fixed md:static inset-y-0 left-0 z-40 w-60 bg-darkNavySurface border-r border-cardBorder flex flex-col
        transition-transform duration-300 ease-in-out shrink-0
        ${sidebarOpen ? 'translate-x-0' : '-translate-x-full invisible md:visible md:translate-x-0'}
      `}>
        <div className="h-24 flex items-center justify-between px-5 border-b border-cardBorder shrink-0">
          <div className="flex items-center">
            <img src="/pitch.svg" width="38" height="38" decoding="async" alt="" />
            <div className="ml-3"><strong>Lake Town Turf</strong><div className="eyebrow">Admin</div></div>
          </div>
          <button ref={closeButton} aria-label="Close navigation" className="md:hidden p-2 text-textSecondary" onClick={dismiss}>
            <X size={20} />
          </button>
        </div>
        
        <nav className="flex-1 overflow-y-auto px-4 py-6 space-y-2">
          {navItems.map((item) => (
            <NavLink
              key={item.name}
              to={item.path}
              end={item.exact}
              onClick={sidebarOpen ? dismiss : undefined}
              className={({ isActive }) =>
                `flex items-center space-x-3 px-4 py-3 rounded-lg transition-colors ${
                  isActive
                    ? 'bg-primaryGreen text-darkNavy'
                    : 'text-textSecondary hover:bg-darkNavy hover:text-textPrimary'
                }`
              }
            >
              {item.icon}
              <span className="font-medium">{item.name}</span>
            </NavLink>
          ))}
        </nav>
        
        <div className="p-4 border-t border-cardBorder shrink-0">
          <button
            onClick={handleLogout}
            className="flex items-center space-x-3 px-4 py-3 w-full text-left text-textSecondary hover:text-dangerRed hover:bg-dangerRed/10 rounded-lg transition-colors"
          >
            <LogOut size={20} />
            <span className="font-medium">Sign out</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main inert={sidebarOpen} className="flex-1 flex flex-col min-w-0 overflow-hidden relative z-10">
        <div key={location.pathname} className="flex-1 overflow-y-auto p-4 md:p-8 xl:p-10">
          <div className="page mx-auto max-w-[1440px]"><Outlet /></div>
        </div>
      </main>
    </div>
  );
}
