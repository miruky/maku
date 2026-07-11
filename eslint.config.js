import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  // scripts/ は Node 前提の検証ハーネス(アプリ本体の lint 規約の対象外)
  { ignores: ['dist/', 'node_modules/', 'scripts/', 'export-audit/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
);
