import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../store';
import { useWebSocket } from '../hooks/useWebSocket';
import { Bell, Search, LogOut, Train } from 'lucide-react';

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  useWebSocket();

  return (
    <div className="min-h-screen bg-rail-900 text-white">
      {/* Top nav */}
      <header className="border-b border-rail-700 bg-rail-800/80 backdrop-blur-sm sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 font-semibold text-white">
            <Train size={20} className="text-rail-300" />
            <span>TrainWatch</span>
          </div>

          <nav className="flex items-center gap-1">
            <NavLink to="/search" className={({ isActive }) =>
              `flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm transition-colors
               ${isActive ? 'bg-rail-700 text-white' : 'text-rail-400 hover:text-white hover:bg-rail-700/50'}`}>
              <Search size={15} /> Search
            </NavLink>
            <NavLink to="/alerts" className={({ isActive }) =>
              `flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm transition-colors
               ${isActive ? 'bg-rail-700 text-white' : 'text-rail-400 hover:text-white hover:bg-rail-700/50'}`}>
              <Bell size={15} /> My Alerts
            </NavLink>
          </nav>

          <div className="flex items-center gap-3">
            <span className="text-rail-400 text-sm hidden sm:block">
              {user?.name}
            </span>
            <button onClick={() => { logout(); navigate('/auth'); }}
              className="p-2 text-rail-400 hover:text-red-400 hover:bg-red-900/20 rounded-lg transition-colors">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-8">
        <Outlet />
      </main>
    </div>
  );
}
