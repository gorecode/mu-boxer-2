import { i18n } from '../i18n/index.ts';
import { pad } from '../input/gamepad.ts';
import { keyboardLabels, padLabels, type GuideDevice, type RecipeLabels } from './move-guide.ts';

/** The same media query that shows the touch controls under the arena. */
const touchLayout = (): boolean => matchMedia('(pointer: coarse), (max-width: 900px)').matches;

/** The device whose labels the recipes print: a ready pad, else the touch layout, else the keyboard. */
export function activeGuideDevice(): GuideDevice {
  return pad.snapshot.status === 'ready' ? 'pad' : touchLayout() ? 'touch' : 'keyboard';
}

/** Button and direction names of one device; arrows follow the current side. */
export function guideDeviceLabels(device: GuideDevice, facing: 1 | -1): RecipeLabels {
  if (device === 'pad') return padLabels(facing);
  if (device === 'keyboard') return keyboardLabels(facing);
  return {
    directions: keyboardLabels(facing).directions,
    buttons: {
      light: i18n.t('hud:guide.buttons.light'),
      heavy: i18n.t('hud:guide.buttons.heavy'),
      leadKick: i18n.t('hud:guide.buttons.leadKick'),
      rearKick: i18n.t('hud:guide.buttons.rearKick'),
      block: i18n.t('hud:guide.buttons.block'),
    },
  };
}
