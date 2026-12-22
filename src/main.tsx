import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { EnvironmentProvider } from './hooks/useEnvironment.tsx';
import {
  isNativeMobileShell,
  isDesktopAppShell,
} from './services/androidNative.ts';
import './index.css';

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
    registerSW({ immediate: true });
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <EnvironmentProvider>
      <App />
    </EnvironmentProvider>
  </ErrorBoundary>
);
