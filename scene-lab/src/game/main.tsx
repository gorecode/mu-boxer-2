import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configure } from 'mobx';
import { I18nextProvider } from 'react-i18next';
import { GameApp } from './app.tsx';
import { VersusSelectScreen } from './versus-select-screen.tsx';
import { legacySceneRedirect } from './legacy.ts';
import { parseMenuFocus } from './navigation.ts';
import { i18n } from '../i18n/index.ts';
import './style.css';

configure({ enforceActions: 'always' });
const legacy = legacySceneRedirect(location.pathname, location.hash);
if (legacy) {
  // An old documented stand link lands the viewer page with its hash intact.
  location.replace(legacy);
} else if (new URLSearchParams(location.search).get('versusSelect') === '1') {
  // Roster fixture for tests and the later host. Not a menu item and not a fight.
  const lang = new URLSearchParams(location.search).get('lang');
  if (lang === 'ru' || lang === 'en') void i18n.changeLanguage(lang);
  createRoot(document.getElementById('app')!).render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <div className="game-root">
          <VersusSelectScreen />
        </div>
      </I18nextProvider>
    </StrictMode>,
  );
} else {
  // The practice exit names its menu item; no other query value starts a screen.
  const menuFocus = parseMenuFocus(location.search);
  // Browser tests that measure logic or input may opt into the reduced arena raster: only the
  // standalone-supported 0.25 reaches the fight, nothing is persisted, and an ordinary URL keeps
  // the full backing store.
  const renderScaleParam = new URLSearchParams(location.search).get('renderScale');
  const renderScale = renderScaleParam === null ? undefined : Number(renderScaleParam);
  createRoot(document.getElementById('app')!).render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <GameApp
          initialMenuFocus={menuFocus ?? undefined}
          renderScale={Number.isFinite(renderScale) ? renderScale : undefined}
        />
      </I18nextProvider>
    </StrictMode>,
  );
}
