import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configure } from 'mobx';
import { GameApp } from './app.tsx';
import './style.css';

configure({ enforceActions: 'always' });
createRoot(document.getElementById('app')!).render(
  <StrictMode>
    <GameApp />
  </StrictMode>,
);
