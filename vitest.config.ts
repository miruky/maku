import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // vitest は既定で .css をクエリ付きでも空文字列にスタブする。
    // deco.test.ts が style.css?raw でソース文字列を検査できるよう ?raw だけ実処理する。
    css: { include: /\?raw/ },
  },
});
