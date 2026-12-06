import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configure } from 'mobx';
import { PlayerApp } from './player/app.tsx';
import './style.css';

configure({ enforceActions: 'always' });
createRoot(document.getElementById('app')!).render(<StrictMode><PlayerApp /></StrictMode>);
