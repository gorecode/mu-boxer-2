import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configure } from 'mobx';
import { I18nextProvider } from 'react-i18next';
import { GameApp } from './app.tsx';
import { legacySceneRedirect } from './legacy.ts';
import { i18n } from '../i18n/index.ts';
import './style.css';

configure({ enforceActions: 'always' });
const legacy = legacySceneRedirect(location.pathname, location.hash);
if (legacy) {
  // An old documented stand link lands the viewer page with its hash intact.
  location.replace(legacy);
} else {
  createRoot(document.getElementById('app')!).render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <GameApp />
      </I18nextProvider>
    </StrictMode>,
  );
}
