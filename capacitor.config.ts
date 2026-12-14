import type { CapacitorConfig } from '@capacitor/cli';

const liveServerUrl = process.env.CAPACITOR_SERVER_URL?.trim();

const config: CapacitorConfig = {
  appId: 'com.studielasare.lectorai',
  appName: 'Lector',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: true,
    ...(liveServerUrl ? { url: liveServerUrl } : {}),
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'DEFAULT',
      backgroundColor: '#FFFFFF',
    },
  },
};

export default config;
