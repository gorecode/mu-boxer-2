import { createCamera } from '../camera-lab/camera.ts';
import { startCameraLab } from '../camera-lab/main.ts';
import { mountTraining } from './training.ts';

export const app = { createCamera, startCameraLab, mountTraining };
