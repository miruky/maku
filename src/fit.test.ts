// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { clearFit, fitSlideBody } from './fit';

// jsdom はレイアウトを持たない(clientHeight/scrollHeight が 0)。実際の縮小率は
// Playwright の目視で検証する。ここでは「落ちない」「0サイズ時は何もしない」安全弁を担保する。
function slide(): HTMLElement {
  const el = document.createElement('div');
  el.className = 'slide';
  el.innerHTML = '<div class="slide-body"><p>x</p></div>';
  return el;
}

describe('fitSlideBody / clearFit', () => {
  it('レイアウト0の環境では transform を設定しない(NaN スケールを焼かない)', () => {
    const s = slide();
    fitSlideBody(s);
    const body = s.querySelector<HTMLElement>('.slide-body')!;
    expect(body.style.transform).toBe('');
  });

  it('.slide-body が無くても落ちない', () => {
    const el = document.createElement('div');
    el.className = 'slide';
    expect(() => fitSlideBody(el)).not.toThrow();
    expect(() => clearFit(el)).not.toThrow();
  });

  it('clearFit は transform を消す', () => {
    const s = slide();
    const body = s.querySelector<HTMLElement>('.slide-body')!;
    body.style.transform = 'scale(0.5)';
    body.style.transformOrigin = 'top center';
    clearFit(s);
    expect(body.style.transform).toBe('');
    expect(body.style.transformOrigin).toBe('');
  });
});

// jsdom はレイアウトを持たないため、clientWidth/clientHeight(枠)・scrollWidth/scrollHeight
// (本文の自然な大きさ)を defineProperty で差し替えて「はみ出している」状態を模擬する
// (export.test.ts が getClientRects を差し替えるのと同じ手法)。
function overrideSize(el: HTMLElement, prop: string, value: number): void {
  Object.defineProperty(el, prop, { value, configurable: true });
}

// toc+layout:center のようにスライド本文が枠を大きく超える場合、flex の
// justify-content:center は縮小前の自然な高さで位置を決めるため、本文の「中心」は
// 枠の中心と一致するが天地は大きくはみ出た位置になる。transform-origin を
// 'top center' のまま縮めると、はみ出た上端がそのままスライド物理上端より上に
// 取り残されて上半分が切れる(lecture p2 で確認)。'center center' を起点にすれば
// 天地とも対称に縮み、枠内に正しく収まる。
describe('fitSlideBody: 中央寄せレイアウトでの transform-origin', () => {
  it('justify-content:center の .slide では center center を起点に縮小する', () => {
    const s = slide();
    s.style.justifyContent = 'center';
    const body = s.querySelector<HTMLElement>('.slide-body')!;
    overrideSize(s, 'clientWidth', 1280);
    overrideSize(s, 'clientHeight', 720);
    overrideSize(body, 'scrollWidth', 1280);
    overrideSize(body, 'scrollHeight', 1440); // 枠の2倍(縦にはみ出す)
    fitSlideBody(s);
    expect(body.style.transformOrigin).toBe('center center');
    expect(body.style.transform).toBe('scale(0.5000)');
  });

  it('既定(justify-content:flex-start)の .slide では従来通り top center を起点にする', () => {
    const s = slide();
    // justify-content を明示しない = 既定の flex-start
    const body = s.querySelector<HTMLElement>('.slide-body')!;
    overrideSize(s, 'clientWidth', 1280);
    overrideSize(s, 'clientHeight', 720);
    overrideSize(body, 'scrollWidth', 1280);
    overrideSize(body, 'scrollHeight', 1440);
    fitSlideBody(s);
    expect(body.style.transformOrigin).toBe('top center');
    expect(body.style.transform).toBe('scale(0.5000)');
  });

  it('はみ出しがごく僅か(scale>=0.995)なら transform を焼かない(center 判定に関わらず)', () => {
    const s = slide();
    s.style.justifyContent = 'center';
    const body = s.querySelector<HTMLElement>('.slide-body')!;
    overrideSize(s, 'clientWidth', 1280);
    overrideSize(s, 'clientHeight', 720);
    overrideSize(body, 'scrollWidth', 1280);
    overrideSize(body, 'scrollHeight', 721); // ごく僅かなはみ出し
    fitSlideBody(s);
    expect(body.style.transform).toBe('');
    expect(body.style.transformOrigin).toBe('');
  });
});
