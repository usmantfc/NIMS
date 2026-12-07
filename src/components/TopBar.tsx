import React from 'react';
import { User } from 'firebase/auth';
import { LogIn, LogOut } from 'lucide-react';
import { ADMIN_EMAIL } from '../firebase';

export type ActiveRoute = 'student' | 'teacher' | 'admin';

interface TopBarProps {
  route: ActiveRoute;
  onNavigate: (route: ActiveRoute) => void;
  user: User | null;
  onSignIn: () => void;
  onSignOut: () => void;
  examActive: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({
  route,
  onNavigate,
  user,
  onSignIn,
  onSignOut,
  examActive,
}) => {
  if (examActive) {
    return null;
  }

  const isAdminUser =
    Boolean(user?.emailVerified) &&
    user?.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase();

  return (
    <header className="no-print sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Logo & Wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('student')}
          className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity cursor-pointer"
        >
          <span className="w-10 h-11 overflow-hidden flex items-center justify-center shrink-0">
            <img
              src="/assets/aistudio/Logos-removebg-preview_7bf6cac8.png"
              alt="NIMS Exam Portal Logo"
              className="w-10 h-auto max-w-none -translate-y-[4%]"
            />
          </span>
          <span className="font-display text-lg font-bold tracking-tight text-slate-900">
            NIMS Exam Portal
          </span>
        </button>

        {/* Zone 2: Clean single-line text navigation links */}
        <nav className="flex items-center gap-6 text-sm font-medium">
          <button
            type="button"
            onClick={() => onNavigate('student')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
              route === 'student'
                ? 'border-blue-700 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Student Portal
          </button>
          <button
            type="button"
            onClick={() => onNavigate('teacher')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
              route === 'teacher'
                ? 'border-blue-700 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Teacher Portal
          </button>
          {(isAdminUser || route === 'admin') && (
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                route === 'admin'
                  ? 'border-blue-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Admin Console
            </button>
          )}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center gap-4 shrink-0">
          {user ? (
            <div className="flex items-center gap-3">
              <span className="hidden md:inline text-xs text-slate-500 truncate max-w-[180px]">
                {user.email}
              </span>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          ) : route !== 'teacher' ? (
            <button
              type="button"
              onClick={onSignIn}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              Sign In with Gmail
            </button>
          ) : (
            <span className="text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
              Faculty Access
            </span>
          )}
        </div>
      </div>
    </header>
  );
};
