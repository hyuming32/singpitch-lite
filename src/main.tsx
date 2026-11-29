import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installGlobalErrorHandlers } from './state/errlog';
import { initServiceWorkerUpdates } from './state/swUpdate';
import './ui/app.css';

installGlobalErrorHandlers();
initServiceWorkerUpdates();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
