import js from '@eslint/js';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist',
      'coverage',
      'contracts/v1',
      'src/contracts/generated',
      'playwright-report',
      'test-results',
      'public/theme-init.js',
    ],
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommended,
      jsxA11y.flatConfigs.recommended,
    ],
    languageOptions: { ecmaVersion: 2023, globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Fast-refresh granularity is a dev nicety; shared helpers live beside their components.
      'react-refresh/only-export-components': 'off',
      // Scrollable table wrappers are focusable regions so keyboard users can scroll them (axe scrollable-region-focusable).
      'jsx-a11y/no-noninteractive-tabindex': ['error', { roles: ['tabpanel', 'region'], tags: [] }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['**/*.{js,mjs}'],
    extends: [js.configs.recommended],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node } },
  },
  {
    // Browser modules of the local voice builder demo (demo/voice-builder/server.mjs stays Node).
    // ES2025 for JSON module imports (`with { type: 'json' }`) of the demo's data files.
    files: ['demo/**/*.{js,mjs}'],
    languageOptions: { ecmaVersion: 2025 },
  },
  {
    files: ['demo/**/*.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['demo/**/mic-worklet.js'],
    languageOptions: { globals: { ...globals.audioWorklet } },
  },
);
