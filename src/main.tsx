import { Capacitor } from '@capacitor/core';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initializeNotificationChannels } from './services/notificationService';

if (Capacitor.isNativePlatform()) {
  void initializeNotificationChannels();
} else if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service worker registration may be unavailable in restricted preview iframes
    });
  });
}

createRoot(document.getElementById('root')!).render(<App />);
