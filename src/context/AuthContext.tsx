import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  User,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  testConnection,
} from '../lib/firebase';
import { ReminderSettings, ThemeMode, UserProfile } from '../types/discipline';
import { readStoredTheme, useTheme } from './ThemeContext';

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  startReminderEnabled: true,
  endReminderEnabled: true,
  alarmModeEnabled: false,
  soundEnabled: true,
  vibrationEnabled: true,
  leadMinutes: 0,
  soundTone: 'chime',
};

const GUEST_MODE_FLAG_KEY = 'disciplinex_guest_active_v1';
const GUEST_PROFILE_KEY = 'disciplinex_guest_profile_v1';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  isGuest: boolean;
  authReady: boolean;
  firestoreOnline: boolean;
  needsEmailVerification: boolean;
  signInWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (name: string, email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshVerificationStatus: () => Promise<boolean>;
  enterGuestMode: () => void;
  logout: () => Promise<void>;
  updateUserProfile: (updates: {
    displayName?: string;
    dailyGoalMinutes?: number;
    weeklyGoalTasks?: number;
    monthlyGoalTasks?: number;
    theme?: ThemeMode;
    reminderSettings?: ReminderSettings;
  }) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function createGuestProfile(): UserProfile {
  return {
    uid: 'guest_local',
    displayName: 'Guest Student',
    email: '',
    photoURL: '',
    dailyGoalMinutes: 180,
    weeklyGoalTasks: 20,
    monthlyGoalTasks: 80,
    theme: 'dark',
    reminderSettings: { ...DEFAULT_REMINDER_SETTINGS },
  };
}

function normalizeUserProfile(raw: Partial<UserProfile>, fallbackUid: string): UserProfile {
  return {
    uid: raw.uid || fallbackUid,
    displayName: raw.displayName || 'Student',
    email: raw.email || '',
    photoURL: raw.photoURL || '',
    dailyGoalMinutes: raw.dailyGoalMinutes ?? 180,
    weeklyGoalTasks: raw.weeklyGoalTasks ?? 20,
    monthlyGoalTasks: raw.monthlyGoalTasks ?? 80,
    theme: raw.theme === 'light' ? 'light' : 'dark',
    reminderSettings: {
      ...DEFAULT_REMINDER_SETTINGS,
      ...(raw.reminderSettings || {}),
    },
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function loadGuestProfile(): UserProfile {
  try {
    const raw = localStorage.getItem(GUEST_PROFILE_KEY);
    if (!raw) {
      const fresh = createGuestProfile();
      localStorage.setItem(GUEST_PROFILE_KEY, JSON.stringify(fresh));
      return fresh;
    }
    const parsed = JSON.parse(raw) as Partial<UserProfile>;
    return {
      ...createGuestProfile(),
      ...parsed,
      uid: 'guest_local',
      reminderSettings: {
        ...DEFAULT_REMINDER_SETTINGS,
        ...(parsed.reminderSettings || {}),
      },
    };
  } catch {
    return createGuestProfile();
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [, setUserRevision] = useState<number>(0);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isGuest, setIsGuest] = useState<boolean>(false);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [firestoreOnline, setFirestoreOnline] = useState<boolean>(true);

  useEffect(() => {
    testConnection().then((ok) => setFirestoreOnline(ok && navigator.onLine));
    const handleOnline = () => {
      testConnection().then((ok) => setFirestoreOnline(ok));
    };
    const handleOffline = () => setFirestoreOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const { setTheme } = useTheme();

  // Hydrate theme from user profile only when the browser has no saved localStorage preference yet
  useEffect(() => {
    if (!profile?.theme) return;
    if (readStoredTheme() === null) {
      setTheme(profile.theme);
    }
  }, [profile?.theme, setTheme]);

  useEffect(() => {
    let unsubscribeProfile: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      if (unsubscribeProfile) {
        unsubscribeProfile();
        unsubscribeProfile = null;
      }

      if (firebaseUser) {
        // Authenticated session always exits guest mode so guest and user data never mix
        localStorage.removeItem(GUEST_MODE_FLAG_KEY);
        setIsGuest(false);
        setUser(firebaseUser);

        if (!firebaseUser.emailVerified) {
          setProfile(null);
          setAuthReady(true);
          return;
        }

        const userPath = `users/${firebaseUser.uid}`;
        const userRef = doc(db, 'users', firebaseUser.uid);

        try {
          const snap = await getDoc(userRef);
          if (!snap.exists()) {
            const newProfilePayload = {
              uid: firebaseUser.uid,
              displayName: (firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Student').slice(0, 80),
              email: (firebaseUser.email || '').slice(0, 160),
              photoURL: (firebaseUser.photoURL || '').slice(0, 500),
              dailyGoalMinutes: 180,
              weeklyGoalTasks: 20,
              monthlyGoalTasks: 80,
              theme: 'dark' as ThemeMode,
              reminderSettings: { ...DEFAULT_REMINDER_SETTINGS },
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            await setDoc(userRef, newProfilePayload);
          }
        } catch (err) {
          const code = (err as { code?: string })?.code;
          const msg = err instanceof Error ? err.message : '';
          if (code === 'unavailable' || msg.includes('the client is offline')) {
            // Allow onSnapshot below to populate from offline cache or recover once reconnected
            setFirestoreOnline(false);
          } else {
            handleFirestoreError(err, OperationType.WRITE, userPath);
          }
        }

        unsubscribeProfile = onSnapshot(
          userRef,
          (docSnap) => {
            const isFromCache = docSnap.metadata.fromCache;
            if (docSnap.exists()) {
              setFirestoreOnline(true);
              setProfile(normalizeUserProfile(docSnap.data() as Partial<UserProfile>, firebaseUser.uid));
            } else if (!isFromCache) {
              const recoveredProfile = {
                uid: firebaseUser.uid,
                displayName: (firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Student').slice(0, 80),
                email: (firebaseUser.email || '').slice(0, 160),
                photoURL: (firebaseUser.photoURL || '').slice(0, 500),
                dailyGoalMinutes: 180,
                weeklyGoalTasks: 20,
                monthlyGoalTasks: 80,
                theme: 'dark' as ThemeMode,
                reminderSettings: { ...DEFAULT_REMINDER_SETTINGS },
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              };
              void setDoc(userRef, recoveredProfile).catch((err) =>
                handleFirestoreError(err, OperationType.WRITE, userPath)
              );
            }
            setAuthReady(true);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            const msg = err instanceof Error ? err.message : '';
            if (code === 'unavailable' || msg.includes('the client is offline')) {
              setFirestoreOnline(false);
              setAuthReady(true);
              return;
            }
            handleFirestoreError(err, OperationType.GET, userPath);
          }
        );
      } else {
        setUser(null);
        const guestActive = localStorage.getItem(GUEST_MODE_FLAG_KEY) === 'true';
        if (guestActive) {
          setIsGuest(true);
          setProfile(loadGuestProfile());
        } else {
          setIsGuest(false);
          setProfile(null);
        }
        setAuthReady(true);
      }
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeProfile) unsubscribeProfile();
    };
  }, []);

  const signInWithGoogle = useCallback(async () => {
    localStorage.removeItem(GUEST_MODE_FLAG_KEY);
    await signInWithPopup(auth, googleProvider);
  }, []);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    localStorage.removeItem(GUEST_MODE_FLAG_KEY);
    await signInWithEmailAndPassword(auth, email.trim(), password);
  }, []);

  const registerWithEmail = useCallback(async (name: string, email: string, password: string) => {
    localStorage.removeItem(GUEST_MODE_FLAG_KEY);
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    const cleanName = name.trim().slice(0, 80) || 'Student';
    await updateProfile(cred.user, { displayName: cleanName });
    await sendEmailVerification(cred.user);
    setUser(cred.user);
    setUserRevision((v) => v + 1);
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) return;
    await sendEmailVerification(auth.currentUser);
  }, []);

  const refreshVerificationStatus = useCallback(async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    const refreshed = auth.currentUser;
    if (refreshed.emailVerified) {
      const userPath = `users/${refreshed.uid}`;
      const userRef = doc(db, 'users', refreshed.uid);
      try {
        const snap = await getDoc(userRef);
        if (!snap.exists()) {
          await setDoc(userRef, {
            uid: refreshed.uid,
            displayName: (refreshed.displayName || refreshed.email?.split('@')[0] || 'Student').slice(0, 80),
            email: (refreshed.email || '').slice(0, 160),
            photoURL: (refreshed.photoURL || '').slice(0, 500),
            dailyGoalMinutes: 180,
            weeklyGoalTasks: 20,
            monthlyGoalTasks: 80,
            theme: 'dark' as ThemeMode,
            reminderSettings: { ...DEFAULT_REMINDER_SETTINGS },
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        const loaded = await getDoc(userRef);
        if (loaded.exists()) {
          setProfile(normalizeUserProfile(loaded.data() as Partial<UserProfile>, refreshed.uid));
        }
      } catch (err) {
        const code = (err as { code?: string })?.code;
        const msg = err instanceof Error ? err.message : '';
        if (code === 'unavailable' || msg.includes('the client is offline')) {
          setFirestoreOnline(false);
        } else {
          handleFirestoreError(err, OperationType.WRITE, userPath);
        }
      }
      setUser(refreshed);
      setUserRevision((v) => v + 1);
      return true;
    }
    return false;
  }, []);

  const enterGuestMode = useCallback(() => {
    localStorage.setItem(GUEST_MODE_FLAG_KEY, 'true');
    setIsGuest(true);
    setProfile(loadGuestProfile());
    setAuthReady(true);
  }, []);

  const logout = useCallback(async () => {
    if (isGuest) {
      localStorage.removeItem(GUEST_MODE_FLAG_KEY);
      setIsGuest(false);
      setProfile(null);
      return;
    }
    await signOut(auth);
    setProfile(null);
  }, [isGuest]);

  const updateUserProfile = useCallback(
    async (updates: {
      displayName?: string;
      dailyGoalMinutes?: number;
      weeklyGoalTasks?: number;
      monthlyGoalTasks?: number;
      theme?: ThemeMode;
      reminderSettings?: ReminderSettings;
    }) => {
      if (!profile) return;

      const nextWeekly =
        updates.weeklyGoalTasks !== undefined
          ? Math.max(1, Math.min(200, Math.round(updates.weeklyGoalTasks)))
          : profile.weeklyGoalTasks ?? 20;
      const nextMonthly =
        updates.monthlyGoalTasks !== undefined
          ? Math.max(1, Math.min(1000, Math.round(updates.monthlyGoalTasks)))
          : profile.monthlyGoalTasks ?? 80;

      if (isGuest) {
        const next: UserProfile = {
          ...profile,
          displayName:
            updates.displayName !== undefined
              ? updates.displayName.trim().slice(0, 80) || profile.displayName
              : profile.displayName,
          dailyGoalMinutes:
            updates.dailyGoalMinutes !== undefined
              ? Math.max(15, Math.min(960, Math.round(updates.dailyGoalMinutes)))
              : profile.dailyGoalMinutes,
          weeklyGoalTasks: nextWeekly,
          monthlyGoalTasks: nextMonthly,
          theme: updates.theme || profile.theme,
          reminderSettings: updates.reminderSettings
            ? { ...DEFAULT_REMINDER_SETTINGS, ...updates.reminderSettings }
            : profile.reminderSettings,
        };
        localStorage.setItem(GUEST_PROFILE_KEY, JSON.stringify(next));
        setProfile(next);
        return;
      }

      if (!user || !user.emailVerified) return;
      const userPath = `users/${user.uid}`;
      const userRef = doc(db, 'users', user.uid);

      try {
        // Respect action-based Firestore rule branches: reminderSettings update vs profile fields update
        if (updates.reminderSettings) {
          await updateDoc(userRef, {
            reminderSettings: {
              startReminderEnabled: Boolean(updates.reminderSettings.startReminderEnabled),
              endReminderEnabled: Boolean(updates.reminderSettings.endReminderEnabled),
              alarmModeEnabled: Boolean(updates.reminderSettings.alarmModeEnabled),
              soundEnabled: Boolean(updates.reminderSettings.soundEnabled),
              vibrationEnabled: Boolean(updates.reminderSettings.vibrationEnabled),
              leadMinutes: Math.max(0, Math.min(60, Math.round(updates.reminderSettings.leadMinutes))),
              soundTone: updates.reminderSettings.soundTone || 'chime',
            },
            updatedAt: serverTimestamp(),
          });
        }

        if (
          updates.displayName !== undefined ||
          updates.dailyGoalMinutes !== undefined ||
          updates.weeklyGoalTasks !== undefined ||
          updates.monthlyGoalTasks !== undefined ||
          updates.theme !== undefined
        ) {
          await updateDoc(userRef, {
            displayName:
              updates.displayName !== undefined
                ? updates.displayName.trim().slice(0, 80) || profile.displayName
                : profile.displayName,
            photoURL: profile.photoURL,
            dailyGoalMinutes:
              updates.dailyGoalMinutes !== undefined
                ? Math.max(15, Math.min(960, Math.round(updates.dailyGoalMinutes)))
                : profile.dailyGoalMinutes,
            weeklyGoalTasks: nextWeekly,
            monthlyGoalTasks: nextMonthly,
            theme: updates.theme || profile.theme,
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, userPath);
      }
    },
    [isGuest, profile, user]
  );

  const needsEmailVerification = Boolean(user && !user.emailVerified);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        isGuest,
        authReady,
        firestoreOnline,
        needsEmailVerification,
        signInWithGoogle,
        loginWithEmail,
        registerWithEmail,
        resetPassword,
        resendVerificationEmail,
        refreshVerificationStatus,
        enterGuestMode,
        logout,
        updateUserProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
