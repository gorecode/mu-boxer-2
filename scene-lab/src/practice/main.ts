import '../fight/style.css';
import { i18n } from '../i18n/index.ts';
import { createFightApp } from '../fight/app.ts';
import { mountPractice } from '../fight/practice.ts';

createFightApp({
  page: true,
  // This page owns the lesson harness; the game host never mounts it.
  practice: mountPractice,
  startLabel: i18n.t('practice:start'),
});
