import { describe, expect, it } from 'vitest';
import { DECO_STYLES } from './deck';
// ?raw は Vite のクエリなので CSS スタブを迂回し、ソース文字列がそのまま届く。
import css from './style.css?raw';

// deco セクションは書き出しエンジン(html2canvas系)が確実に描ける機能だけで書く約束。
// マーカーで区切られた区画を抜き出し、禁止機能が混入していないことを機械検証する。
const START = '── デザイン済み背景(deco): html2canvas安全域のみで描く ──';
const END = '── deco ここまで ──';

function decoSection(): string {
  const start = css.indexOf(START);
  const end = css.indexOf(END);
  expect(start, 'deco セクションの開始マーカー').toBeGreaterThanOrEqual(0);
  expect(end, 'deco セクションの終了マーカー').toBeGreaterThan(start);
  return css.slice(start, end);
}

describe('deco CSS の書き出し安全 lint', () => {
  it('セクションマーカーが1組だけ存在する', () => {
    expect(css.indexOf(START)).toBe(css.lastIndexOf(START));
    expect(css.indexOf(END)).toBe(css.lastIndexOf(END));
    decoSection();
  });

  it('禁止機能(書き出しに乗らないCSS)を含まない', () => {
    // conic-gradient / backdrop-filter / mask / *-blend-mode / filter: / clip-path /
    // box-shadow はラスタ書き出しで欠落・崩れの実績があるため deco では全面禁止。
    const banned = /conic-gradient|backdrop-filter|mask|blend-mode|filter:|clip-path|box-shadow/;
    const section = decoSection();
    const hit = banned.exec(section);
    expect(hit, `禁止機能が混入: ${hit?.[0] ?? ''}`).toBeNull();
  });

  it('影の変数(--elev)も流用しない', () => {
    expect(decoSection()).not.toMatch(/--elev/);
  });

  it('DECO_STYLES の全id(none除く)に [data-deco] ルールが存在する', () => {
    const section = decoSection();
    for (const id of DECO_STYLES) {
      if (id === 'none') continue;
      expect(section.includes(`[data-deco='${id}']`), `deco: ${id} のCSSルール`).toBe(true);
    }
  });

  it('擬似要素レイヤの土台(本文を z-index:1 に上げる)がある', () => {
    // .stage のスタッキング文脈の中で装飾擬似要素を本文の下に敷くための前提。
    expect(decoSection()).toMatch(/\.slide\[data-deco\] \.slide-body \{[^}]*z-index: 1/);
  });

  it('全面レイアウトでは装飾を無効化する', () => {
    expect(decoSection()).toMatch(/\.slide\.layout-full\[data-deco\] \{[^}]*background-image: none/);
  });

  it('装飾の擬似要素は背景画像スライドのスクリムを乗っ取らない', () => {
    // ::before を使う装飾ルールは data-bg='image' を除外し、画像上の可読用スクリムを守る。
    const section = decoSection();
    const beforeRules = section.match(/^[^\n@]*::before/gm) ?? [];
    for (const sel of beforeRules) {
      expect(sel, `::before ルールに画像背景ガードがない: ${sel}`).toContain(":not([data-bg='image'])");
    }
  });
});
