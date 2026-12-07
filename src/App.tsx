import { useCallback, useEffect, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User,
} from 'firebase/auth';
import { auth, googleProvider } from './firebase';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ActiveRoute, TopBar } from './components/TopBar';
import { AdminPortal } from './components/AdminPortal';
import { TeacherPortal } from './components/TeacherPortal';
import { StudentPortal } from './components/StudentPortal';

function resolveRouteFromPath(pathname: string): ActiveRoute {
  const clean = pathname.toLowerCase();
  if (clean.startsWith('/admin')) return 'admin';
  if (clean.startsWith('/teacher')) return 'teacher';
  return 'student';
}

export default function App() {
  const [route, setRoute] = useState<ActiveRoute>(() =>
    resolveRouteFromPath(window.location.pathname),
  );
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [examActive, setExamActive] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string>('');

  useEffect(() => {
    getRedirectResult(auth).catch(() => {});
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(resolveRouteFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleNavigate = useCallback((next: ActiveRoute) => {
    setRoute(next);
    const targetPath = next === 'admin' ? '/Admin' : next === 'teacher' ? '/teacher' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  }, []);

  const handleSignIn = useCallback(async () => {
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (
        code === 'auth/network-request-failed' ||
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
        msg.includes('network-request-failed') ||
        msg.includes('popup')
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          const redMsg =
            redirectErr instanceof Error ? redirectErr.message : 'Redirect sign-in failed.';
          setAuthError(redMsg);
          return;
        }
      }
      setAuthError(msg);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    setAuthError('');
    await signOut(auth);
  }, []);

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        <TopBar
          route={route}
          onNavigate={handleNavigate}
          user={user}
          onSignIn={handleSignIn}
          onSignOut={handleSignOut}
          examActive={examActive}
        />

        {authError && !examActive && (
          <div className="no-print max-w-7xl mx-auto w-full px-4 sm:px-6 pt-4">
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg px-4 py-2.5 flex items-center justify-between">
              <span>{authError}</span>
              <button
                type="button"
                onClick={() => setAuthError('')}
                className="underline font-medium ml-4 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <div className="flex-1">
          {route === 'admin' && (
            <AdminPortal
              user={user}
              authReady={authReady}
              onSignIn={handleSignIn}
              onSignOut={handleSignOut}
            />
          )}
          {route === 'teacher' && <TeacherPortal />}
          {route === 'student' && (
            <StudentPortal
              user={user}
              authReady={authReady}
              onSignIn={handleSignIn}
              onExamStateChange={setExamActive}
            />
          )}
        </div>

        {!examActive && (
          <footer className="no-print border-t border-slate-200 bg-white mt-12">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
              <span>EduExam Pro · College MCQ Examination Portal</span>
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => handleNavigate('student')}
                  className="hover:text-slate-900 cursor-pointer"
                >
                  Student Portal
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => handleNavigate('teacher')}
                  className="hover:text-slate-900 cursor-pointer"
                >
                  Teacher Portal
                </button>
              </div>
            </div>
          </footer>
        )}
      </div>
    </ErrorBoundary>
  );
}
