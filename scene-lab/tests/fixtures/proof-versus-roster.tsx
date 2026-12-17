import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { VersusSelectScreen } from '../../src/game/versus-select-screen.tsx';
import { i18n } from '../../src/i18n/index.ts';
import { installLongRosterNames, longRosterRegistry } from './long-roster.ts';
import '../../src/style.css';
import '../../src/game/style.css';

/**
 * Test-only Versus-roster host (#900): the real select screen against a longer
 * fighter registry, so the roster strip has to navigate more fighters than the
 * shipped four. No production page imports this file.
 */
installLongRosterNames();
const lang = new URLSearchParams(location.search).get('lang');
if (lang === 'ru' || lang === 'en') void i18n.changeLanguage(lang);

createRoot(document.getElementById('app')!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <div className="game-root">
        <VersusSelectScreen fighters={longRosterRegistry()} />
      </div>
    </I18nextProvider>
  </StrictMode>,
);
