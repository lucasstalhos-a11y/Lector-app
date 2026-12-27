import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { EnvironmentProvider } from './hooks/useEnvironment.tsx';
import {
  isNativeMobileShell,
  isDesktopAppShell,
} from './services/androidNative.ts';
import { ensureNativeTitleSuppressorInstalled } from './services/nativeTitleSuppressor.ts';
import './index.css';

declare global {
  interface Window {
    __lectorApplyPwaUpdate?: () => Promise<void>;
  }
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (isNativeMobileShell() || isDesktopAppShell()) {
    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => {
        for (const registration of registrations) {
          void registration.unregister().catch(() => undefined);
        }
      })
      .catch(() => undefined);
  } else {
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        window.__lectorApplyPwaUpdate = () => updateSW(true);
        window.dispatchEvent(new CustomEvent('lector:pwa-update-available'));
      },
    });
    window.__lectorApplyPwaUpdate = () => updateSW(true);
  }
}

if (isNativeMobileShell()) {
  ensureNativeTitleSuppressorInstalled();
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <EnvironmentProvider>
      <App />
    </EnvironmentProvider>
  </ErrorBoundary>
);
