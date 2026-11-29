import '../fight/style.css';
import { i18n } from '../i18n/index.ts';
import { createFightApp } from '../fight/app.ts';

createFightApp({ page: true, practice: true, startLabel: i18n.t('practice:start') });
