import { describe, expect, it } from 'vitest';
import {
  cornerKeywordToAngle,
  parseRepeatingLinearLayer,
  parseRepeatingRadialLayer,
  parseSimpleLinearLayer,
  parseSimpleRadialLayer,
  parseTileRadialLayer,
  splitTopLevel,
} from './export-deco';

describe('splitTopLevel', () => {
  it('括弧の外側のカンマだけで分割する', () => {
    expect(splitTopLevel('a(1,2), b(3), c')).toEqual(['a(1,2)', ' b(3)', ' c']);
  });

  it('入れ子の括弧も正しく数える', () => {
    expect(splitTopLevel('color(srgb 0.2 0.3 0.6 / 0.28) 0%, rgba(0, 0, 0, 0) 64%')).toEqual([
      'color(srgb 0.2 0.3 0.6 / 0.28) 0%',
      ' rgba(0, 0, 0, 0) 64%',
    ]);
  });
});

describe('parseSimpleRadialLayer', () => {
  it('aurora 相当(楕円+color()+透明終端)を解析できる', () => {
    const layer =
      'radial-gradient(792.3px 398.756px at 0% -15%, color(srgb 0.2 0.366667 0.6 / 0.28), rgba(0, 0, 0, 0) 64%)';
    const r = parseSimpleRadialLayer(layer);
    expect(r).not.toBeNull();
    expect(r!.rx).toBeCloseTo(792.3);
    expect(r!.ry).toBeCloseTo(398.756);
    expect(r!.cx).toBeCloseTo(0);
    expect(r!.cy).toBeCloseTo(-0.15);
    expect(r!.stops).toHaveLength(2);
    expect(r!.stops[0]).toEqual({ color: 'color(srgb 0.2 0.366667 0.6 / 0.28)', pos: 0 });
    expect(r!.stops[1]!.pos).toBeCloseTo(0.64);
  });

  it('circle <r>px 形式(単一半径)を解析できる(rx=ry)', () => {
    const layer = 'radial-gradient(circle 121.2px at 50% 42%, rgb(238, 241, 246) 34%, transparent 80%)';
    const r = parseSimpleRadialLayer(layer);
    expect(r).not.toBeNull();
    expect(r!.rx).toBeCloseTo(121.2);
    expect(r!.ry).toBeCloseTo(121.2);
  });

  it('px 単位の停止位置を rx 基準の割合へ変換する', () => {
    const layer = 'radial-gradient(circle 100px at 50% 50%, rgb(1, 2, 3) 0px, transparent 50px)';
    const r = parseSimpleRadialLayer(layer);
    expect(r).not.toBeNull();
    expect(r!.stops[0]!.pos).toBeCloseTo(0);
    expect(r!.stops[1]!.pos).toBeCloseTo(0.5);
  });

  it('2つの停止位置を持つハードストップは2つの RadialStop に展開する', () => {
    const layer =
      'radial-gradient(circle 100px at 50% 50%, rgb(1, 2, 3) 0px 20px, rgb(4, 5, 6) 20px 40px, transparent 100px)';
    const r = parseSimpleRadialLayer(layer);
    expect(r).not.toBeNull();
    expect(r!.stops).toHaveLength(5);
    expect(r!.stops[0]).toEqual({ color: 'rgb(1, 2, 3)', pos: 0 });
    expect(r!.stops[1]).toEqual({ color: 'rgb(1, 2, 3)', pos: 0.2 });
    expect(r!.stops[2]).toEqual({ color: 'rgb(4, 5, 6)', pos: 0.2 });
    expect(r!.stops[3]).toEqual({ color: 'rgb(4, 5, 6)', pos: 0.4 });
    expect(r!.stops[4]).toEqual({ color: 'transparent', pos: 1 });
  });

  it('linear-gradient は対象外(null)', () => {
    expect(parseSimpleRadialLayer('linear-gradient(90deg, red, blue)')).toBeNull();
  });

  it('repeating-radial-gradient は対象外(null)', () => {
    expect(parseSimpleRadialLayer('repeating-radial-gradient(circle at 50% 50%, red 0, blue 10px)')).toBeNull();
  });

  it('url() は対象外(null)', () => {
    expect(parseSimpleRadialLayer('url("data:image/png;base64,abc")')).toBeNull();
  });

  it('at 位置指定が無い形は非対応(null)', () => {
    expect(parseSimpleRadialLayer('radial-gradient(circle, red 10px, transparent 20px)')).toBeNull();
  });

  it('中間の停止位置省略は非対応(null、安全側に倒す)', () => {
    const layer = 'radial-gradient(circle 100px at 50% 50%, red 0%, green, blue 100%)';
    expect(parseSimpleRadialLayer(layer)).toBeNull();
  });

  it('停止が1つ以下は非対応(null)', () => {
    expect(parseSimpleRadialLayer('radial-gradient(circle 100px at 50% 50%, red)')).toBeNull();
  });

  it('blocks deco 実測相当: "circle" キーワード省略の単一半径(<r>px at …)も解析できる'
    + '(Chromium は circle <r>px を computed value で <r>px だけに正規化することがある)', () => {
    const layer = 'radial-gradient(79.7513px at 100% 0%, rgb(1, 2, 3) 0px, rgb(1, 2, 3) 79.0476px, '
      + 'transparent 79.7513px)';
    const r = parseSimpleRadialLayer(layer);
    expect(r).not.toBeNull();
    expect(r!.rx).toBeCloseTo(79.7513);
    expect(r!.ry).toBeCloseTo(79.7513);
    expect(r!.cx).toBeCloseTo(1);
    expect(r!.cy).toBeCloseTo(0);
  });
});

describe('parseSimpleLinearLayer', () => {
  it('gradient deco 相当(角度+color()+%停止)を解析できる', () => {
    const layer = 'linear-gradient(152deg, color(srgb 0.2 0.366667 0.6 / 0.16), rgba(0, 0, 0, 0) 46%)';
    const r = parseSimpleLinearLayer(layer);
    expect(r).not.toBeNull();
    expect(r!.angleDeg).toBeCloseTo(152);
    expect(r!.stops).toHaveLength(2);
    expect(r!.stops[0]).toEqual({ color: 'color(srgb 0.2 0.366667 0.6 / 0.16)', pos: 0 });
    expect(r!.stops[1]).toEqual({ color: 'rgba(0, 0, 0, 0)', pos: 0.46 });
  });

  it('負の角度も解析できる', () => {
    const r = parseSimpleLinearLayer('linear-gradient(-45deg, red 0%, blue 100%)');
    expect(r).not.toBeNull();
    expect(r!.angleDeg).toBeCloseTo(-45);
  });

  it('px 単位の停止位置は非対応(null、安全側に倒す)', () => {
    expect(parseSimpleLinearLayer('linear-gradient(90deg, red 0px, blue 50px)')).toBeNull();
  });

  it('"to right" 等のキーワード方向は非対応(null)', () => {
    expect(parseSimpleLinearLayer('linear-gradient(to right, red, blue)')).toBeNull();
  });

  it('radial-gradient は対象外(null)', () => {
    expect(parseSimpleLinearLayer('radial-gradient(100px at 50% 50%, red, blue)')).toBeNull();
  });

  it('repeating-linear-gradient は対象外(null)', () => {
    expect(parseSimpleLinearLayer('repeating-linear-gradient(45deg, red 0, blue 10px)')).toBeNull();
  });

  it('box 省略時は calc(%±px) 停止を非対応のまま(null、退行させない)', () => {
    const layer =
      'linear-gradient(45deg, transparent 0 calc(100% - 155.04px), red calc(100% - 155.04px) calc(100% - 84px), transparent calc(100% - 84px))';
    expect(parseSimpleLinearLayer(layer)).toBeNull();
  });

  it('ribbon 相当: box を渡すと calc(100% - Npx) 停止をグラデーション線の全長基準で評価できる', () => {
    // 45deg・1280×720 の箱: 全長 = |1280*sin45|+|720*cos45| = (1280+720)/sqrt(2) ≈ 1414.21
    const layer =
      'linear-gradient(45deg, transparent 0 calc(100% - 155.04px), red calc(100% - 155.04px) calc(100% - 84px), transparent calc(100% - 84px))';
    const r = parseSimpleLinearLayer(layer, { w: 1280, h: 720 });
    expect(r).not.toBeNull();
    const lineLen = (1280 + 720) / Math.SQRT2;
    expect(r!.stops).toHaveLength(5);
    expect(r!.stops[0]).toEqual({ color: 'transparent', pos: 0 });
    expect(r!.stops[1]!.pos).toBeCloseTo(1 - 155.04 / lineLen, 4);
    expect(r!.stops[2]!.color).toBe('red');
    expect(r!.stops[2]!.pos).toBeCloseTo(1 - 155.04 / lineLen, 4);
    expect(r!.stops[3]!.pos).toBeCloseTo(1 - 84 / lineLen, 4);
    expect(r!.stops[4]).toMatchObject({ color: 'transparent' });
    expect(r!.stops[4]!.pos).toBeCloseTo(1 - 84 / lineLen, 4);
    // 帯はグラデーション線の後半寄りの狭い区間に収まる(全面には広がらない)ことを確認
    expect(r!.stops[1]!.pos).toBeGreaterThan(0.8);
    expect(r!.stops[3]!.pos).toBeLessThan(1);
  });

  it('calc(100% + Npx) の符号違いにも対応する', () => {
    const r = parseSimpleLinearLayer('linear-gradient(0deg, red 0%, blue calc(50% + 10px))', { w: 100, h: 100 });
    expect(r).not.toBeNull();
    expect(r!.stops[1]!.pos).toBeCloseTo(0.6, 4);
  });

  it('calc() の形が想定外(px以外の単位混在等)なら非対応(null)', () => {
    const r = parseSimpleLinearLayer('linear-gradient(45deg, red 0%, blue calc(50% + 10em))', { w: 100, h: 100 });
    expect(r).toBeNull();
  });

  it('ribbon 実測相当: ブラウザは2位置ハードストップを1位置ずつの別ストップへ展開し、'
    + '先頭は "0" ではなく "0px" になる(実際の getComputedStyle 出力そのもの)', () => {
    // 実機で取得した .slide[data-deco='ribbon'] の computed backgroundImage(1レイヤー目)そのもの。
    const layer =
      'linear-gradient(45deg, rgba(0, 0, 0, 0) 0px, rgba(0, 0, 0, 0) calc(100% - 77.8747px), '
      + 'rgb(51, 94, 153) calc(100% - 77.8747px), rgb(51, 94, 153) calc(100% - 42.2212px), '
      + 'rgba(0, 0, 0, 0) calc(100% - 42.2212px))';
    const r = parseSimpleLinearLayer(layer, { w: 1280, h: 720 });
    expect(r).not.toBeNull();
    expect(r!.stops).toHaveLength(5);
    const lineLen = (1280 + 720) / Math.SQRT2;
    expect(r!.stops[0]).toEqual({ color: 'rgba(0, 0, 0, 0)', pos: 0 });
    expect(r!.stops[1]!.pos).toBeCloseTo(1 - 77.8747 / lineLen, 4);
    expect(r!.stops[2]!.color).toBe('rgb(51, 94, 153)');
    expect(r!.stops[2]!.pos).toBeCloseTo(1 - 77.8747 / lineLen, 4);
    expect(r!.stops[3]!.pos).toBeCloseTo(1 - 42.2212 / lineLen, 4);
    expect(r!.stops[4]!.pos).toBeCloseTo(1 - 42.2212 / lineLen, 4);
    // 帯はグラデーション線の終端寄りの狭い区間(~94%〜97%)に収まり、全面には広がらない。
    expect(r!.stops[1]!.pos).toBeGreaterThan(0.9);
    expect(r!.stops[3]!.pos).toBeLessThan(1);
  });

  it('corner/blocks deco 実測相当: 角度省略(2つの同色停止)は既定の180degとして解析できる'
    + '(Chromium は linear-gradient(color, color) から既定方向の "to bottom" を省略して'
    + '出力する。2つの停止が同色なので向きに関わらず単色矩形になる)', () => {
    const r = parseSimpleLinearLayer('linear-gradient(rgb(51, 94, 153), rgb(51, 94, 153))');
    expect(r).not.toBeNull();
    expect(r!.angleDeg).toBeCloseTo(180);
    expect(r!.stops).toEqual([
      { color: 'rgb(51, 94, 153)', pos: 0 },
      { color: 'rgb(51, 94, 153)', pos: 1 },
    ]);
  });

  it('blocks deco 実測相当: box を渡すと "to right top" 等のコーナー方向キーワードを解析できる', () => {
    // 正方形の箱(60.9863×60.9863)なので "to right top" は45degと等価。
    const layer = 'linear-gradient(to right top, rgb(200, 210, 225) 49.6%, rgba(0, 0, 0, 0) 50%)';
    const r = parseSimpleLinearLayer(layer, { w: 60.9863, h: 60.9863 });
    expect(r).not.toBeNull();
    expect(r!.angleDeg).toBeCloseTo(45, 4);
    expect(r!.stops).toHaveLength(2);
  });

  it('"to right" 等のキーワード方向は box 省略時は非対応のまま(null、退行させない)', () => {
    expect(parseSimpleLinearLayer('linear-gradient(to right top, red 0%, blue 100%)')).toBeNull();
  });
});

describe('cornerKeywordToAngle', () => {
  it('単純な四方向は固定角を返す', () => {
    expect(cornerKeywordToAngle('to top', 100, 100)).toBeCloseTo(0);
    expect(cornerKeywordToAngle('to right', 100, 100)).toBeCloseTo(90);
    expect(cornerKeywordToAngle('to bottom', 100, 100)).toBeCloseTo(180);
    expect(cornerKeywordToAngle('to left', 100, 100)).toBeCloseTo(270);
  });

  it('正方形の箱ではコーナー方向は45/135/225/315degになる', () => {
    expect(cornerKeywordToAngle('to top right', 100, 100)).toBeCloseTo(45);
    expect(cornerKeywordToAngle('to right top', 100, 100)).toBeCloseTo(45);
    expect(cornerKeywordToAngle('to bottom right', 100, 100)).toBeCloseTo(135);
    expect(cornerKeywordToAngle('to bottom left', 100, 100)).toBeCloseTo(225);
    expect(cornerKeywordToAngle('to top left', 100, 100)).toBeCloseTo(315);
  });

  it('縦横比に応じて角度が変わる(正方形以外)', () => {
    // 横長の箱では "to top right" は45degより大きくなる(横方向の辺が長く、コーナーへの
    // 直線がより「右(90deg)」寄りになるため)。
    const a = cornerKeywordToAngle('to top right', 200, 100)!;
    expect(a).toBeGreaterThan(45);
    expect(a).toBeLessThan(90);
  });

  it('top+bottom 等の矛盾する組み合わせ・3語以上は非対応(null)', () => {
    expect(cornerKeywordToAngle('to top bottom', 100, 100)).toBeNull();
    expect(cornerKeywordToAngle('to top right bottom', 100, 100)).toBeNull();
    expect(cornerKeywordToAngle('to', 100, 100)).toBeNull();
  });

  it('"to" で始まらない文字列は非対応(null)', () => {
    expect(cornerKeywordToAngle('top right', 100, 100)).toBeNull();
  });
});

describe('parseRepeatingLinearLayer', () => {
  it('grid deco 実測相当: repeating-linear-gradient(0deg, …) の1周期分を px 位置で解析できる', () => {
    // 実機で取得した .slide[data-deco='grid'] の computed backgroundImage(2レイヤー目)そのもの。
    const layer =
      'repeating-linear-gradient(0deg, color(srgb 0.108 0.143 0.192 / 0.11) 0px, '
      + 'color(srgb 0.108 0.143 0.192 / 0.11) 0.656775px, rgba(0, 0, 0, 0) 0.656775px, '
      + 'rgba(0, 0, 0, 0) 33.777px)';
    const r = parseRepeatingLinearLayer(layer);
    expect(r).not.toBeNull();
    expect(r!.angleDeg).toBeCloseTo(0);
    expect(r!.stops).toHaveLength(4);
    expect(r!.stops[0]).toEqual({ color: 'color(srgb 0.108 0.143 0.192 / 0.11)', posPx: 0 });
    expect(r!.stops[1]!.posPx).toBeCloseTo(0.656775);
    expect(r!.stops[2]!.color).toBe('rgba(0, 0, 0, 0)');
    expect(r!.stops[3]!.posPx).toBeCloseTo(33.777);
  });

  it('90deg(縦方向の方眼線)も解析できる', () => {
    const r = parseRepeatingLinearLayer('repeating-linear-gradient(90deg, red 0px, red 1px, blue 1px, blue 10px)');
    expect(r).not.toBeNull();
    expect(r!.angleDeg).toBeCloseTo(90);
  });

  it('% 停止位置は非対応(null、安全側に倒す)', () => {
    expect(parseRepeatingLinearLayer('repeating-linear-gradient(0deg, red 0%, blue 50%)')).toBeNull();
  });

  it('repeating- が付かない通常の linear-gradient は対象外(null)', () => {
    expect(parseRepeatingLinearLayer('linear-gradient(0deg, red 0px, blue 10px)')).toBeNull();
  });
});

describe('parseRepeatingRadialLayer', () => {
  it('rings deco 実測相当: repeating-radial-gradient(circle at X% Y%, …) の1周期分を解析できる', () => {
    // 実機で取得した .slide[data-deco='rings'] の computed backgroundImage(2レイヤー目)そのもの。
    const layer =
      'repeating-radial-gradient(circle at 103% 44%, color(srgb 0.2 0.366667 0.6 / 0.26) 0px, '
      + 'color(srgb 0.2 0.366667 0.6 / 0.26) 1.40737px, rgba(0, 0, 0, 0) 1.40737px, '
      + 'rgba(0, 0, 0, 0) 30.9622px)';
    const r = parseRepeatingRadialLayer(layer);
    expect(r).not.toBeNull();
    expect(r!.cx).toBeCloseTo(1.03);
    expect(r!.cy).toBeCloseTo(0.44);
    expect(r!.stops).toHaveLength(4);
    expect(r!.stops[3]!.posPx).toBeCloseTo(30.9622);
  });

  it('明示半径付きの circle も解析できる(半径は px 停止から自明なので無視してよい)', () => {
    const r = parseRepeatingRadialLayer('repeating-radial-gradient(circle 50px at 50% 50%, red 0px, blue 10px)');
    expect(r).not.toBeNull();
    expect(r!.cx).toBeCloseTo(0.5);
  });

  it('ellipse は非対応(null)', () => {
    expect(
      parseRepeatingRadialLayer('repeating-radial-gradient(ellipse at 50% 50%, red 0px, blue 10px)'),
    ).toBeNull();
  });

  it('repeating- が付かない通常の radial-gradient は対象外(null)', () => {
    expect(parseRepeatingRadialLayer('radial-gradient(circle at 50% 50%, red 0px, blue 10px)')).toBeNull();
  });
});

describe('parseTileRadialLayer', () => {
  it('dots deco 実測相当: at 省略(既定=中央)のドットを解析できる', () => {
    // 実機で取得した .slide[data-deco='dots'] の computed backgroundImage(2レイヤー目)そのもの。
    const layer = 'radial-gradient(circle, color(srgb 0.108 0.143 0.192 / 0.17) 1.97032px, rgba(0, 0, 0, 0) 2.58019px)';
    const r = parseTileRadialLayer(layer);
    expect(r).not.toBeNull();
    expect(r!.cx).toBeCloseTo(0.5);
    expect(r!.cy).toBeCloseTo(0.5);
    expect(r!.stops).toHaveLength(2);
    expect(r!.stops[1]!.posPx).toBeCloseTo(2.58019);
  });

  it('seigaiha deco 実測相当: 明示半径+at 指定+多段ハードストップの扇を解析できる', () => {
    // 実機で取得した .slide[data-deco='seigaiha'] の computed backgroundImage(2レイヤー目)そのもの
    // (色の値は簡略化して短くしている。構造は実測と同じ: 半径pxのみ・shapeキーワード無し)。
    const layer =
      'radial-gradient(32.8387px at 50% 100%, red 0px, red 1.78268px, blue 1.78268px, blue 9.47633px, '
      + 'red 9.47633px, red 11.259px, blue 11.259px, blue 18.9527px, red 18.9527px, red 20.7353px, '
      + 'blue 20.7353px, blue 30.7277px, red 30.7277px, red 32.6042px, rgba(0, 0, 0, 0) 32.8387px)';
    const r = parseTileRadialLayer(layer);
    expect(r).not.toBeNull();
    expect(r!.cx).toBeCloseTo(0.5);
    expect(r!.cy).toBeCloseTo(1);
    expect(r!.stops).toHaveLength(15);
    expect(r!.stops[14]!.posPx).toBeCloseTo(32.8387);
  });

  it('at 省略・明示半径なしの単純な circle も解析できる', () => {
    const r = parseTileRadialLayer('radial-gradient(circle, red 0px, blue 5px)');
    expect(r).not.toBeNull();
    expect(r!.cx).toBeCloseTo(0.5);
  });

  it('ellipse は非対応(null)', () => {
    expect(parseTileRadialLayer('radial-gradient(10px 20px at 50% 50%, red 0px, blue 10px)')).toBeNull();
  });

  it('linear-gradient は対象外(null)', () => {
    expect(parseTileRadialLayer('linear-gradient(45deg, red, blue)')).toBeNull();
  });
});
