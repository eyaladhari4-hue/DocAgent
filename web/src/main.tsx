import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyA11y } from './lib/a11y/apply';
import { useA11y } from './lib/a11y/settings';
import './index.css';

applyA11y(useA11y.getState().settings);

const root = document.getElementById('root');
if (!root) throw new Error('#root introuvable');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
