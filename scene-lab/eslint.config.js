import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';
import architecture from './eslint/architecture.ts';

export default tseslint.config(
  { ignores: ['dist/**', 'release/**', '.perf/**', 'test-results/**', 'playwright-report/**', 'tests/fixtures/architecture/**'] },
  ...tseslint.configs.recommended,
  { files: ['src/**/*.tsx', 'src/**/*.ts'], ...reactHooks.configs.flat.recommended },
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    plugins: { architecture },
    rules: { 'architecture/imports': 'error', 'architecture/versus-context': 'error' },
  },
);
