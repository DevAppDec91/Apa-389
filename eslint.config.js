'use strict';
/* Analyse statique : npm run lint (exécutée aussi par la CI avant la construction) */
const js = require('@eslint/js');
const globals = require('globals');

// objets partagés entre les scripts de l'interface (chargés à la suite dans index.html, sans modules)
const PARTAGES = ['api', 'App', 'UI', 'Calc', 'Droits', 'Rapport', '$', '$$', 'esc'];

module.exports = [
  { ignores: ['node_modules/**', 'dist/**', 'src/renderer/embed/**', 'src/shared/*.html', 'sources/**'] },
  js.configs.recommended,
  {
    rules: {
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-control-regex': 'off',
      'no-useless-escape': 'off',
      'no-cond-assign': ['error', 'except-parens']
    }
  },
  {
    files: ['src/main/**/*.js', 'tools/**/*.js', 'test/**/*.js', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: { ...globals.node } }
  },
  {
    files: ['src/renderer/**/*.js', 'src/shared/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023, sourceType: 'script',
      globals: { ...globals.browser, ...Object.fromEntries(PARTAGES.map(g => [g, 'writable'])), module: 'readonly', require: 'readonly' }
    },
    // fonctions déclarées dans un script et utilisées par un autre : pas « inutilisées »
    rules: { 'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', vars: 'local' }], 'no-redeclare': 'off' }
  },
  {
    // fonctions passées à win.evaluate() : exécutées dans la page
    files: ['test/ui_smoke.js'],
    languageOptions: { globals: { ...globals.browser, App: 'readonly', Ref: 'readonly', api: 'readonly', UI: 'readonly' } }
  }
];
