import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configure } from 'mobx';
import { I18nextProvider } from 'react-i18next';
import { GameApp } from './app.tsx';
import { i18n } from '../i18n/index.ts';
import './style.css';

configure({ enforceActions: 'always' });
createRoot(document.getElementById('app')!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <GameApp />
    </I18nextProvider>
  </StrictMode>,
);
