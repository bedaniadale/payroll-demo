import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import { AppStoreProvider } from './store/AppStore';
import './styles/global.css';

// The second click of a double click would land on whatever took the button's place, such as the
// next request in a list or a link behind a closed form. After a button that decides something, ignore it.
let decided = false;
document.addEventListener('click', (e) => {
  if (e.detail > 1 && decided) { e.preventDefault(); e.stopPropagation(); return; }
  decided = !!(e.target as Element).closest('.btn.primary, .btn.danger, .request .btn, .fix-actions .btn');
}, true);

const container = document.getElementById('root');
if (!container) throw new Error('Root container missing from index.html');

createRoot(container).render(
  <React.StrictMode>
    <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AppStoreProvider>
        <App />
      </AppStoreProvider>
    </HashRouter>
  </React.StrictMode>,
);
