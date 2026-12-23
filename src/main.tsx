import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './style.css';

if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
      .catch((error) => console.warn('VicPro Phone could not register its background notification worker.', error));
  });
}

// Installable browser sessions use this worker for the app shell and future Web Push alerts.
class AppRenderErrorBoundary extends React.Component<React.PropsWithChildren, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('VicPro Phone could not render its screen.', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="startup-error" id="main-content" role="alert">
          <h1>VicPro Phone could not finish opening</h1>
          <p>The app window opened, but its sign-in screen could not be displayed.</p>
          <p>Close VicPro Phone and open it again. If this message returns, contact VicPro Phone support and include the startup diagnostic log.</p>
        </main>
      );
    }
    return this.props.children;
  }
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('VicPro Phone could not find its main display area.');
}
createRoot(rootElement).render(
  <React.StrictMode>
    <AppRenderErrorBoundary>
      <App />
    </AppRenderErrorBoundary>
  </React.StrictMode>
);
