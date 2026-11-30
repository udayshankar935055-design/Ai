import { Capacitor } from '@capacitor/core';

const rawBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return rawBase ? `${rawBase}${normalizedPath}` : normalizedPath;
}

export function isNativeBackendUnconfigured(): boolean {
  return Capacitor.isNativePlatform() && rawBase.length === 0;
}
