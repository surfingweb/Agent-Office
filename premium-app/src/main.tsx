import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { useOffice } from './store/useOffice';
import { DEBUG, EXPOSE_STORE } from './scene/debug';

// The store as window.__office, for automated checks and capture (dev, ?debug, ?render or ?perf only).
if (EXPOSE_STORE) (window as unknown as { __office: typeof useOffice }).__office = useOffice;

// ?debug=props: the prop test bench, loaded only when asked for.
const DebugProps = lazy(() => import('./scene/DebugProps').then((m) => ({ default: m.DebugProps })));

createRoot(document.getElementById('root')!).render(
  // No StrictMode: drei <Html> labels create their own React roots and StrictMode's
  // double mount makes them log harmless unmount warnings.
  DEBUG === 'props' ? <Suspense fallback={null}><DebugProps /></Suspense> : <App />,
);
