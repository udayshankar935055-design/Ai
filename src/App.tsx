import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  BarChart3,
  CalendarClock,
  Download,
  LayoutDashboard,
  Mic,
  Moon,
  Plus,
  Settings,
  Sparkles,
  Sun,
  Timer,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DisciplineProvider } from './context/DisciplineContext';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { DisciplineTask } from './types/discipline';
import { unlockVoiceAudio } from './utils/speechUtils';
import { AuthView } from './components/AuthView';
import {
  BackgroundNotificationSetupModal,
} from './components/BackgroundNotificationSetupModal';
import { CoachView } from './components/CoachView';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FocusView } from './components/FocusView';
import { LiveVoiceModeModal } from './components/LiveVoiceModeModal';
import { ReminderPromptModal } from './components/ReminderPromptModal';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { TaskFormModal } from './components/TaskFormModal';
import { TimetableView } from './components/TimetableView';
import disciplinexEmblem from './assets/images/disciplinex_emblem_1795364226427.jpg';

type AppTab = 'dashboard' | 'timetable' | 'focus' | 'reports' | 'coach' | 'settings';

const DESKTOP_NAV_ITEMS: Array<{
  id: AppTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'timetable', label: 'Timetable', icon: CalendarClock },
  { id: 'focus', label: 'Focus & Habits', icon: Timer },
  { id: 'reports', label: 'Reports & Calendar', icon: BarChart3 },
  { id: 'coach', label: 'Voice & AI', icon: Sparkles },
  { id: 'settings', label: 'Profile & Settings', icon: Settings },
];

const MOBILE_BOTTOM_ITEMS: Array<{
  id: AppTab;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', mobileLabel: 'Home', icon: LayoutDashboard },
  { id: 'timetable', mobileLabel: 'Schedule', icon: CalendarClock },
  { id: 'focus', mobileLabel: 'Focus', icon: Timer },
  { id: 'reports', mobileLabel: 'Reports', icon: BarChart3 },
  { id: 'coach', mobileLabel: 'Voice AI', icon: Sparkles },
];

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const AppWorkspace: React.FC = () => {
  const isNativeApp = Capacitor.isNativePlatform() ||
    Capacitor.getPlatform() !== 'web' ||
    window.location.protocol === 'capacitor:' ||
    (/(Android)/i.test(navigator.userAgent) && /; wv\)/i.test(navigator.userAgent));
  const { user, profile, isGuest, authReady, needsEmailVerification, firestoreOnline } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<DisciplineTask | null>(null);
  const [focusTask, setFocusTask] = useState<DisciplineTask | null>(null);
  const [liveVoiceOpen, setLiveVoiceOpen] = useState(false);
  const [brandImgError, setBrandImgError] = useState(false);
  const [notifSetupOpen, setNotifSetupOpen] = useState(false);
  const [installPromptEvent, setInstallPromptEvent] = useState<InstallPromptEvent | null>(null);
  const [isPwaInstalled, setIsPwaInstalled] = useState(isNativeApp);

  const NOTIFICATION_SETUP_SEEN_KEY = 'disciplinex_notification_setup_seen_v1';

  useEffect(() => {
    if (!authReady) return;
    try {
      setNotifSetupOpen(localStorage.getItem(NOTIFICATION_SETUP_SEEN_KEY) !== '1');
    } catch {
      // If storage is unavailable, show setup for this app session.
      setNotifSetupOpen(true);
    }
  }, [authReady]);

  useEffect(() => {
    // A Capacitor APK is already installed as a native app; never offer the PWA install action inside it.
    if (isNativeApp) {
      setIsPwaInstalled(true);
      setInstallPromptEvent(null);
      return;
    }

    const isStandalone = window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    setIsPwaInstalled(isStandalone);

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPromptEvent(event as InstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setIsPwaInstalled(true);
      setInstallPromptEvent(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [isNativeApp]);

  const handleInstallApp = async () => {
    if (!installPromptEvent) {
      const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
      window.alert(
        isIOS
          ? 'To install: open the Share menu in Safari, then choose “Add to Home Screen”.'
          : 'If the install prompt is not showing yet, open your browser menu and choose “Install app” or “Add to Home screen”.'
      );
      return;
    }

    await installPromptEvent.prompt();
    const choice = await installPromptEvent.userChoice;
    if (choice.outcome === 'accepted') setInstallPromptEvent(null);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#070B19] text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 mx-auto animate-pulse" />
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">Loading DISCIPLINEX AI...</p>
        </div>
      </div>
    );
  }

  if ((!user && !isGuest) || needsEmailVerification) {
    return (
      <>
        {!isPwaInstalled && (
          <button
            type="button"
            onClick={() => void handleInstallApp()}
            className="fixed top-4 right-4 z-50 min-h-[42px] px-3 rounded-xl border border-indigo-500/40 bg-[#111B38] text-indigo-200 text-sm font-semibold inline-flex items-center gap-2 shadow-lg cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Install App
          </button>
        )}
        <AuthView />
        <BackgroundNotificationSetupModal
          open={notifSetupOpen}
          onClose={() => {
            try { localStorage.setItem(NOTIFICATION_SETUP_SEEN_KEY, '1'); } catch { /* Ignore storage errors. */ }
            setNotifSetupOpen(false);
          }}
        />
      </>
    );
  }

  const handleOpenNewTask = () => {
    setEditingTask(null);
    setTaskModalOpen(true);
  };

  const handleEditTask = (task: DisciplineTask) => {
    setEditingTask(task);
    setTaskModalOpen(true);
  };

  const handleStartFocusTask = (task: DisciplineTask) => {
    setFocusTask(task);
    setActiveTab('focus');
  };

  return (
    <div className={`min-h-screen w-full max-w-full overflow-x-hidden bg-slate-50 dark:bg-[#070B19] text-slate-900 dark:text-slate-100 flex flex-col ${isNativeApp ? '' : 'lg:flex-row'}`}>
      
      {/* Desktop Sidebar */}
      <aside className={isNativeApp ? "hidden" : "hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white dark:bg-[#0B1122] border-r border-slate-200 dark:border-slate-800/90 p-5 justify-between z-30"}>
        <div className="space-y-7">
          <div className="flex items-center gap-3 px-1">
            {!brandImgError ? (
              <img
                src={disciplinexEmblem}
                alt="DISCIPLINEX AI"
                referrerPolicy="no-referrer"
                onError={() => setBrandImgError(true)}
                className="w-9 h-9 rounded-xl object-cover border border-indigo-500/30 shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 flex items-center justify-center text-white font-bold font-display text-sm shrink-0">
                DX
              </div>
            )}
            <span className="text-base font-bold font-display tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
              DISCIPLINEX AI
            </span>
          </div>

          <button
            type="button"
            onClick={handleOpenNewTask}
            className="w-full min-h-[44px] rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-blue-600 text-white text-sm font-semibold flex items-center justify-center gap-2 hover:opacity-95 transition-opacity cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            New Task
          </button>

          {!isPwaInstalled && (
            <button
              type="button"
              onClick={() => void handleInstallApp()}
              className="w-full min-h-[42px] mt-2 rounded-xl border border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-indigo-500/15 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Install App
            </button>
          )}

          <nav className="space-y-1" aria-label="Primary Navigation">
            {DESKTOP_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'coach') {
                      unlockVoiceAudio();
                      setActiveTab('coach');
                      setLiveVoiceOpen(true);
                    } else {
                      setActiveTab(item.id);
                    }
                  }}
                  className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-indigo-600/12 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-900/60'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800/80 px-1 flex items-center justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {profile?.displayName || 'Student'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {isGuest ? 'Guest Mode · Local Storage' : profile?.email || 'Firebase Synced'}
            </p>
            {!firestoreOnline && !isGuest && (
              <p className="text-[11px] text-amber-500">Offline cache active</p>
            )}
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-indigo-500/50 hover:text-indigo-600 dark:hover:text-indigo-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </aside>

      {/* Mobile Compact Header (<= 52px) */}
      <header className={`${isNativeApp ? '' : 'lg:hidden'} sticky top-0 z-30 h-13 px-4 bg-white/90 dark:bg-[#0B1122]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between pt-safe`}>
        <span className="text-base font-bold font-display tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
          DISCIPLINEX AI
        </span>
        <div className="flex items-center gap-2 shrink-0">
          {!isPwaInstalled && (
            <button
              type="button"
              onClick={() => void handleInstallApp()}
              aria-label="Install DISCIPLINEX AI"
              className="min-h-[38px] px-2.5 rounded-xl border border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Install
            </button>
          )}
          <button
            type="button"
            onClick={handleOpenNewTask}
            className="min-h-[38px] px-3.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Task
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            aria-label="Profile & Settings"
            className={`min-h-[38px] min-w-[38px] rounded-xl border flex items-center justify-center shrink-0 cursor-pointer ${
              activeTab === 'settings'
                ? 'bg-indigo-600/15 border-indigo-500/40 text-indigo-500'
                : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className={`flex-1 min-w-0 w-full pb-24 ${isNativeApp ? '' : 'lg:pl-64 lg:pb-10'}`}>
        <div className="max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            >
              {activeTab === 'dashboard' && (
                <DashboardView
                  onOpenNewTask={handleOpenNewTask}
                  onOpenVoiceAssistant={() => {
                    unlockVoiceAudio();
                    setLiveVoiceOpen(true);
                  }}
                  onNavigateTab={(tab) => {
                    if (tab === 'coach') {
                      unlockVoiceAudio();
                      setActiveTab('coach');
                      setLiveVoiceOpen(true);
                    } else {
                      setActiveTab(tab);
                    }
                  }}
                  onStartFocusTask={handleStartFocusTask}
                />
              )}
              {activeTab === 'timetable' && (
                <TimetableView
                  onOpenNewTask={handleOpenNewTask}
                  onEditTask={handleEditTask}
                  onStartFocusTask={handleStartFocusTask}
                />
              )}
              {activeTab === 'focus' && <FocusView initialTask={focusTask} />}
              {activeTab === 'reports' && <ReportsView />}
              {activeTab === 'coach' && <CoachView />}
              {activeTab === 'settings' && (
                <SettingsView onOpenNotificationSetup={() => setNotifSetupOpen(true)} />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        className={`${isNativeApp ? '' : 'lg:hidden'} fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#0B1122]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800/90 pb-safe`}
        aria-label="Mobile Bottom Navigation"
      >
        <div className="grid grid-cols-5 items-center h-15">
          {MOBILE_BOTTOM_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'coach') {
                    unlockVoiceAudio();
                    setActiveTab('coach');
                    setLiveVoiceOpen(true);
                  } else {
                    setActiveTab(item.id);
                  }
                }}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                  active
                    ? 'text-indigo-600 dark:text-indigo-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-medium tracking-tight">{item.mobileLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <TaskFormModal
        open={taskModalOpen}
        editingTask={editingTask}
        onClose={() => setTaskModalOpen(false)}
      />
      <ReminderPromptModal />
      <BackgroundNotificationSetupModal
        open={notifSetupOpen}
        onClose={() => {
          try { localStorage.setItem(NOTIFICATION_SETUP_SEEN_KEY, '1'); } catch { /* Ignore storage errors. */ }
          setNotifSetupOpen(false);
        }}
      />

      <LiveVoiceModeModal
        open={liveVoiceOpen}
        onClose={() => setLiveVoiceOpen(false)}
        onOpenFullChat={() => setActiveTab('coach')}
      />

      {/* Floating Voice & AI Assistant Launcher (mobile + desktop, hidden on Coach tab) */}
      {activeTab !== 'coach' && !liveVoiceOpen && (
        <button
          type="button"
          onClick={() => {
            unlockVoiceAudio();
            setLiveVoiceOpen(true);
          }}
          aria-label="Open Live Voice AI Assistant"
          className={`inline-flex fixed ${isNativeApp ? 'bottom-20 right-4' : 'bottom-20 lg:bottom-6 right-4 lg:right-6'} z-40 min-h-[46px] px-4 rounded-2xl bg-gradient-to-r from-indigo-600 via-violet-600 to-blue-600 text-white text-xs font-semibold items-center gap-2 shadow-xl shadow-indigo-950/40 hover:opacity-95 transition-opacity cursor-pointer`}
        >
          <Mic className="w-4 h-4" />
          <span>Voice AI</span>
        </button>
      )}
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <DisciplineProvider>
            <AppWorkspace />
          </DisciplineProvider>
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
