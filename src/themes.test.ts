import { describe, expect, it } from 'vitest';
import {
  THEMES,
  themeById,
  themeOverrides,
  varContrast,
  DEFAULT_THEME_ID,
  parseHsl,
  contrastRatio,
  COLOR_FAMILIES,
  FONT_KEYS,
  FONT_LABELS,
  composeThemeId,
  themeParts,
} from './themes';

describe('themeOverrides', () => {
  it('accent を妥当な色のときだけ --accent に上書きする', () => {
    expect(themeOverrides({ accent: '#e23' })).toEqual({ '--accent': '#e23' });
    expect(themeOverrides({ accent: '#ee2233' })).toEqual({ '--accent': '#ee2233' });
    expect(themeOverrides({ accent: 'rgb(10, 20, 30)' })).toEqual({ '--accent': 'rgb(10, 20, 30)' });
    expect(themeOverrides({ accent: 'hsl(200 50% 40%)' })).toEqual({ '--accent': 'hsl(200 50% 40%)' });
    expect(themeOverrides({ accent: 'rebeccapurple' })).toEqual({ '--accent': 'rebeccapurple' });
  });
  it('色でない/注入を狙う値は無視する', () => {
    expect(themeOverrides({})).toEqual({});
    expect(themeOverrides({ accent: '' })).toEqual({});
    expect(themeOverrides({ accent: 'red; background:url(x)' })).toEqual({});
    expect(themeOverrides({ accent: '#ax' })).toEqual({});
    expect(themeOverrides({ accent: 'expression(alert(1))' })).toEqual({});
  });
});

describe('THEMES', () => {
  it('ちょうど264種類ある(44系統 × 昼夜 × 3書体)', () => {
    expect(THEMES).toHaveLength(264);
  });

  it('idは一意', () => {
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(264);
  });

  it('名前も一意', () => {
    expect(new Set(THEMES.map((t) => t.name)).size).toBe(264);
  });

  it('昼夜が半々', () => {
    expect(THEMES.filter((t) => t.dark)).toHaveLength(132);
  });

  it('各テーマに必須のCSS変数が揃う', () => {
    const required = ['--bg', '--fg', '--accent', '--rule', '--heading-font', '--body-font'];
    for (const t of THEMES) {
      for (const key of required) {
        expect(t.vars[key], `${t.id} に ${key}`).toBeTruthy();
      }
    }
  });

  it('既定テーマは存在する', () => {
    expect(THEMES.some((t) => t.id === DEFAULT_THEME_ID)).toBe(true);
  });

  it('themeByID は未知idで既定に落ちる', () => {
    expect(themeById('no-such-theme').id).toBe(DEFAULT_THEME_ID);
  });

  it('全テーマで本文・リンク・小見出しの色がWCAG AAを満たす', () => {
    // --accent はリンク、--muted は小見出し(h4-h6)に本文サイズで使うため 4.5 を要求する。
    for (const t of THEMES) {
      expect(varContrast(t, '--fg'), `${t.id} fg/bg`).toBeGreaterThanOrEqual(4.5);
      expect(varContrast(t, '--accent'), `${t.id} accent/bg`).toBeGreaterThanOrEqual(4.5);
      expect(varContrast(t, '--muted'), `${t.id} muted/bg`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('全テーマで本文色が accent-soft 上でも AA(対比バッジ等の文字用)', () => {
    for (const t of THEMES) {
      expect(varContrast(t, '--fg', '--accent-soft'), `${t.id} fg/accent-soft`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('引用(blockquote)の本文(fg)が薄いアクセント地(6%)の上でも AA を保つ', () => {
    // .slide blockquote は background: color-mix(in srgb, accent 6%, transparent) を --bg の上に重ね、
    // 文字色は --fg。sRGB 合成での実効地色 = bg*0.94 + accent*0.06。その上で fg が 4.5 を割らないことを担保する。
    // (--muted だと koke-hiru-mincho 等で 4.5 を割るため、引用は --fg を使う。)
    const mix = (a: [number, number, number], b: [number, number, number], t: number) =>
      [a[0] * (1 - t) + b[0] * t, a[1] * (1 - t) + b[1] * t, a[2] * (1 - t) + b[2] * t] as [
        number,
        number,
        number,
      ];
    for (const t of THEMES) {
      const eff = mix(parseHsl(t.vars['--bg']!), parseHsl(t.vars['--accent']!), 0.06);
      expect(contrastRatio(parseHsl(t.vars['--fg']!), eff), `${t.id} blockquote fg/tint`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('全テーマで deco の本文域ウォッシュ(accent 8%)の上でも本文(fg)が AA を保つ', () => {
    // deco(デザイン済み背景)は「本文が乗る領域のアクセント被せは 8% アルファ以下」が規律。
    // その上限いっぱいの合成地色 = bg*0.92 + accent*0.08 に対して --fg が 4.5 を割らないことを
    // 全264テーマで数値検証し、アルファ予算の根拠にする(style.css の deco セクションと対)。
    const mix = (a: [number, number, number], b: [number, number, number], t: number) =>
      [a[0] * (1 - t) + b[0] * t, a[1] * (1 - t) + b[1] * t, a[2] * (1 - t) + b[2] * t] as [
        number,
        number,
        number,
      ];
    for (const t of THEMES) {
      const eff = mix(parseHsl(t.vars['--bg']!), parseHsl(t.vars['--accent']!), 0.08);
      expect(contrastRatio(parseHsl(t.vars['--fg']!), eff), `${t.id} fg/deco-wash`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('全テーマでコード配色(ハイライトのトークン色)が --code-bg 上で AA を満たす', () => {
    const tokens = [
      '--hl-keyword', '--hl-string', '--hl-number', '--hl-function',
      '--hl-type', '--hl-literal', '--hl-deleted', '--hl-comment', '--hl-punctuation',
    ];
    for (const t of THEMES) {
      for (const key of tokens) {
        expect(t.vars[key], `${t.id} に ${key}`).toBeTruthy();
        expect(varContrast(t, key, '--code-bg'), `${t.id} ${key}/code-bg`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

// テーマ選択UIを「色系統・書体・昼夜」の3ファセットに分解して選べるようにするための
// composeThemeId / themeParts が、実際の THEMES(264件)と過不足なく対応することを担保する。
describe('composeThemeId / themeParts(テーマ選択の3ファセット分解)', () => {
  it('COLOR_FAMILIES は44件、id は THEMES 側の色系統と完全一致する', () => {
    expect(COLOR_FAMILIES.length).toBe(44);
    const idsFromThemes = new Set(THEMES.map((t) => t.id.split('-')[0]));
    expect(new Set(COLOR_FAMILIES.map((f) => f.id))).toEqual(idsFromThemes);
  });

  it('FONT_KEYS は3件で、それぞれに日本語ラベルがある', () => {
    expect(FONT_KEYS).toEqual(['mincho', 'gothic', 'maru']);
    for (const k of FONT_KEYS) expect(FONT_LABELS[k]).toBeTruthy();
  });

  it('composeThemeId は THEMES に実在するIDを組み立てる(44×2×3を全数往復)', () => {
    for (const f of COLOR_FAMILIES) {
      for (const dark of [false, true]) {
        for (const font of FONT_KEYS) {
          const id = composeThemeId(f.id, dark, font);
          expect(THEMES.some((t) => t.id === id), id).toBe(true);
          expect(themeById(id).id).toBe(id);
        }
      }
    }
  });

  it('themeParts は composeThemeId の逆変換になっている(全264テーマで往復一致)', () => {
    for (const t of THEMES) {
      const parts = themeParts(t.id);
      expect(composeThemeId(parts.familyId, parts.dark, parts.font)).toBe(t.id);
    }
  });

  it('themeParts は壊れたIDを既定(藍・昼・明朝)へフォールバックする', () => {
    expect(themeParts('')).toEqual({ familyId: 'ai', dark: false, font: 'mincho' });
    expect(themeParts('no-such-theme')).toEqual({ familyId: 'ai', dark: false, font: 'mincho' });
    expect(themeParts('ai-hiru-madeup')).toEqual({ familyId: 'ai', dark: false, font: 'mincho' });
    expect(themeParts('unknown-hiru-mincho')).toEqual({ familyId: 'ai', dark: false, font: 'mincho' });
  });

  it('themeParts(DEFAULT_THEME_ID) は藍・昼・明朝になる', () => {
    expect(themeParts(DEFAULT_THEME_ID)).toEqual({ familyId: 'ai', dark: false, font: 'mincho' });
  });
});
