import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import disciplinexEmblem from '../assets/images/disciplinex_emblem_1795364226427.jpg';

type AuthMode = 'login' | 'signup' | 'forgot';

function mapFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/operation-not-allowed') {
    return 'Email/Password sign-in is not yet enabled in Firebase Console. Enable it under Authentication -> Sign-in method, or use Continue with Google.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Incorrect email or password. Double-check your credentials or reset your password.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account already exists with this email address. Try signing in instead.';
  }
  if (code === 'auth/weak-password') {
    return 'Please choose a stronger password with at least 6 characters.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Google sign-in window was closed before completing.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Pop-up window was blocked. Allow pop-ups for this site or sign in with Email/Password below.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This app domain is not authorized for Google OAuth in Firebase Console. Sign in with Email/Password or add this origin under Firebase Auth -> Settings -> Authorized domains.';
  }
  if (code === 'auth/operation-not-supported-in-this-environment') {
    return 'Google sign-in popup is not supported in this embedded browser view. Use Email/Password sign-in or Guest Mode below.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network connection error while contacting authentication servers. Check your internet connection and retry.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  return err instanceof Error ? err.message : 'Authentication request failed.';
}

export const AuthView: React.FC = () => {
  const {
    user,
    needsEmailVerification,
    signInWithGoogle,
    loginWithEmail,
    registerWithEmail,
    resetPassword,
    resendVerificationEmail,
    refreshVerificationStatus,
    enterGuestMode,
    logout,
  } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [imgError, setImgError] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    setBusy(true);
    try {
      if (mode === 'login') {
        await loginWithEmail(email, password);
      } else if (mode === 'signup') {
        if (!name.trim()) {
          setErrorMsg('Please enter your name.');
          setBusy(false);
          return;
        }
        await registerWithEmail(name, email, password);
        setInfoMsg('Account created. Check your inbox to verify your email address.');
      } else {
        await resetPassword(email);
        setInfoMsg('Password reset link sent. Check your inbox and spam folder.');
      }
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleGoogle = async () => {
    setErrorMsg('');
    setInfoMsg('');
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCheckVerification = async () => {
    setBusy(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      const verified = await refreshVerificationStatus();
      if (!verified) {
        setErrorMsg('Your email is still unverified. Click the verification link in your email, then tap Refresh.');
      }
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async () => {
    setBusy(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      await resendVerificationEmail();
      setInfoMsg('Verification email resent. Please check your inbox.');
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  if (needsEmailVerification && user) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#070B19] text-slate-900 dark:text-slate-100 flex items-center justify-center p-4 sm:p-8 relative">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          className="fixed top-4 right-4 min-h-[40px] min-w-[40px] rounded-xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shadow-sm cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-6 sm:p-8 space-y-6 shadow-xl">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Mail className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold font-display text-slate-900 dark:text-white">Verify Your Email</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{user.email}</p>
            </div>
          </div>

          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            To protect your personal timetable and discipline data, please click the verification link we sent to your email address before entering your workspace.
          </p>

          {errorMsg && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-600 dark:text-rose-300">
              {errorMsg}
            </div>
          )}
          {infoMsg && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300">
              {infoMsg}
            </div>
          )}

          <div className="space-y-3">
            <button
              type="button"
              disabled={busy}
              onClick={handleCheckVerification}
              className="w-full min-h-[44px] rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-sm font-semibold flex items-center justify-center gap-2 hover:opacity-95 transition-opacity disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              I&apos;ve Verified — Continue
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleResend}
              className="w-full min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 text-sm font-medium flex items-center justify-center gap-2 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Resend Verification Email
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void logout()}
              className="w-full min-h-[44px] rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 text-xs font-medium transition-colors cursor-pointer"
            >
              Use a Different Account
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070B19] text-slate-900 dark:text-slate-100 flex items-center justify-center p-4 sm:p-8 relative">
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        className="fixed top-4 right-4 z-30 min-h-[40px] min-w-[40px] rounded-xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shadow-sm hover:border-indigo-500/50 cursor-pointer"
      >
        {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
      </button>
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Value Overview */}
        <div className="lg:col-span-6 rounded-2xl bg-white dark:bg-gradient-to-br dark:from-[#0F172A] dark:via-[#101935] dark:to-[#0B1226] border border-slate-200 dark:border-slate-800/90 p-7 sm:p-10 flex flex-col justify-between shadow-sm">
          <div className="space-y-6">
            <div className="flex items-center gap-3.5">
              {!imgError ? (
                <img
                  src={disciplinexEmblem}
                  alt="DISCIPLINEX AI emblem"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="w-12 h-12 rounded-xl object-cover border border-indigo-500/30"
                />
              ) : (
                <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 flex items-center justify-center text-white font-bold font-display text-lg">
                  DX
                </div>
              )}
              <div>
                <h1 className="text-xl font-bold font-display tracking-tight text-slate-900 dark:text-white">
                  DISCIPLINEX AI
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">Personal &amp; Student Discipline System</p>
              </div>
            </div>

            <div className="space-y-3 pt-2">
              <h2 className="text-2xl sm:text-3xl font-bold font-display text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
                Build consistent routines with intelligent start &amp; end accountability.
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-lg">
                Structure your daily timetable, receive focused start and end reminders with instant YES/NO check-ins, track streaks and calendar progress, and consult your personal AI Discipline Teacher.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/80 p-4 space-y-1">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">Private User Isolation</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Every account starts clean with personal Firestore storage tied strictly to your UID.
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/80 p-4 space-y-1">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">Android Ready</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Built on Capacitor Local Notifications architecture for native Android alarms &amp; APK builds.
                </p>
              </div>
            </div>
          </div>

          <div className="pt-8 space-y-2">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <ShieldCheck className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
              <span>Protected by Firebase Authentication &amp; strict user-owned Firestore rules</span>
            </div>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 pl-6">
              Created &amp; Developed by <span className="text-slate-700 dark:text-slate-200 font-semibold">Uday Shankar</span>
            </p>
          </div>
        </div>

        {/* Right Auth Panel */}
        <div className="lg:col-span-6 rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800/90 p-7 sm:p-10 flex flex-col justify-center shadow-sm">
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold font-display text-slate-900 dark:text-white">
                  {mode === 'login'
                    ? 'Sign in to your account'
                    : mode === 'signup'
                      ? 'Create your account'
                      : 'Reset your password'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {mode === 'login'
                    ? 'Access your personal timetable and discipline score'
                    : mode === 'signup'
                      ? 'Start fresh with a private personal workspace'
                      : 'We will email you a secure password reset link'}
                </p>
              </div>
            </div>

            {/* Mode Switcher Tabs */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMsg('');
                  setInfoMsg('');
                }}
                className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'login'
                    ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Login
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setErrorMsg('');
                  setInfoMsg('');
                }}
                className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'signup'
                    ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Create Account
              </button>
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-600 dark:text-rose-300 leading-relaxed">
                {errorMsg}
              </div>
            )}
            {infoMsg && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300 leading-relaxed">
                {infoMsg}
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={handleGoogle}
              className="w-full min-h-[46px] rounded-xl bg-white border border-slate-200 dark:border-transparent text-slate-900 font-semibold text-sm flex items-center justify-center gap-3 hover:bg-slate-100 transition-colors disabled:opacity-50 cursor-pointer shadow-xs"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              Continue with Google
            </button>

            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
              <span className="text-xs text-slate-500">or with email</span>
              <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'signup' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Full Name
                  </label>
                  <div className="relative">
                    <UserIcon className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Morgan"
                      className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 pl-10 pr-4 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 pl-10 pr-4 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {mode !== 'forgot' && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Password</label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot');
                          setErrorMsg('');
                          setInfoMsg('');
                        }}
                        className="text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 dark:hover:text-indigo-300 cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 pl-10 pr-4 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-blue-600 text-white font-semibold text-sm flex items-center justify-center gap-2 hover:opacity-95 transition-opacity disabled:opacity-50 cursor-pointer"
              >
                {mode === 'forgot' ? <KeyRound className="w-4 h-4" /> : null}
                <span>
                  {busy
                    ? 'Please wait...'
                    : mode === 'login'
                      ? 'Sign In'
                      : mode === 'signup'
                        ? 'Create Account'
                        : 'Send Reset Link'}
                </span>
                {!busy && <ArrowRight className="w-4 h-4" />}
              </button>

              {mode === 'forgot' && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setErrorMsg('');
                    setInfoMsg('');
                  }}
                  className="w-full text-center text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer py-1"
                >
                  Back to Login
                </button>
              )}
            </form>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Want to explore first? Guest data stays strictly on this device.
              </p>
              <button
                type="button"
                onClick={enterGuestMode}
                className="min-h-[40px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Skip for now (Guest Mode)
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
