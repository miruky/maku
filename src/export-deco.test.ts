import { describe, expect, it } from 'vitest';
import { parseSimpleLinearLayer, parseSimpleRadialLayer, splitTopLevel } from './export-deco';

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
});
