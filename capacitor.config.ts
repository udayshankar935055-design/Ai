import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.disciplinex.ai',
  appName: 'DISCIPLINEX AI',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_disciplinex',
      iconColor: '#6366F1',
    },
  },
};

export default config;
