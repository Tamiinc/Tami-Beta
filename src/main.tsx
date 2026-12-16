import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from '@/src/components/ui/ErrorBoundary';
import './index.css';

const CHUNK_RELOAD_KEY = 'tami_chunk_reload_once';

async function recoverFromStaleChunk() {
  try {
    if (sessionStorage.getItem(CHUNK_RELOAD_KEY) === '1') return;
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k)));
    }
  } catch {
    // Non-fatal
  }
  window.location.reload();
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    void recoverFromStaleChunk();
  });

  window.addEventListener('error', (event) => {
    const msg = String(event?.message || '');
    if (
      msg.includes('Failed to fetch dynamically imported module') ||
      msg.includes('Importing a module script failed') ||
      msg.includes('Loading chunk')
    ) {
      void recoverFromStaleChunk();
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary scope="app">
    <App />
  </ErrorBoundary>
);
