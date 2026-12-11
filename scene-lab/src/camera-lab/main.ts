import { initLabPanel, labPanelEscapeLayers } from '../lab-common/lab-panel.ts';
import { installEscapeReturnPanel } from '../return-panel.ts';
import { createCameraLab } from './lab.ts';

initLabPanel();
installEscapeReturnPanel({
  actions: [{ label: 'В МЕНЮ ↗', href: './index.html' }, { label: 'К БОЮ ↗', href: './fight.html' }],
  layers: labPanelEscapeLayers(),
});
createCameraLab();
