// deco 背景(aurora/mesh/wave/spotlight/gradient 等)の radial-gradient/linear-gradient を、
// html2canvas-pro に描かせず、書き出し直前にネイティブ Canvas 2D で自前ラスタ化した1枚画像
// (data: URL)へ差し替える。画面側のCSS・見た目は一切変更しない。理由は2つ:
//
// 1) html2canvas-pro の radial-gradient 描画は、内部で「オフスクリーンcanvas → CanvasPattern →
//    大きな負のtranslateでfillRect」という経路を通る。楕円の半径(rx/ry)が数百px級になると、
//    このパターンが本来の中心位置からずれて描かれる(Chromiumのcanvas pattern合成の既知の制限で、
//    html2canvas-pro 自体のバグではなく描画エンジンとの組み合わせ問題と見られる)。
//    deco 背景は cqw/cqh 由来で数百px の楕円を多用するため、この経路を素通りできない。
// 2) html2canvas-pro・Canvas 2D の CanvasGradient.addColorStop はどちらも非 premultiplied の
//    まま各チャンネルを直線補間するため、「不透明な色→transparent(=rgba(0,0,0,0))」の遷移が
//    黒っぽく濁る(CSS 自体の radial-gradient/linear-gradient は premultiplied 補間でこれを
//    避けている)。自前ラスタ化では、隣接ストップ間に premultiplied 補間で計算した中間ストップを
//    大量に差し込むことでこれを回避する(addPremultipliedStops)。
//
// 対応するのは「background-size が auto(=要素全体に一度だけフィットする単純な背景)」かつ
// 単純な形の radial-gradient/linear-gradient だけ(cq単位はすべて getComputedStyle 時点で
// px/% に解決済み)。解析できないレイヤー(repeating-*・url() 等)は元の文字列のまま残す
// (=退行させない。安全側に倒す)。
//
// 3) html2canvas-pro は linear-gradient の停止位置が calc(<pct>% ± <px>px)(ribbon deco の
//    calc(100% - 16.6cqh) が cqh→px 解決された後の形)だと誤解釈し、本来コーナーに収まる
//    細い帯がスライド全面に広がる形で描画される。停止位置の百分率は「グラデーション線の
//    全長(CSS Images 仕様: |W·sinθ|+|H·cosθ|)」を基準にした割合なので、この全長さえ
//    求まれば calc() も普通の % と同様に 0..1 の割合へ評価できる。linear 用の解析関数に
//    要素の実寸(w/h)を渡した時だけ、この評価をしてベイク対象にする(渡さなければ従来通り
//    % のみ対応で安全側)。

export interface RadialStop {
  color: string;
  pos: number; // 0..1 (半径rxを基準にした割合)
}

export interface SimpleRadialLayer {
  rx: number; // px
  ry: number; // px
  cx: number; // 0..1 (要素幅に対する中心位置の割合)
  cy: number; // 0..1 (要素高さに対する中心位置の割合)
  stops: RadialStop[];
}

// 括弧の深さを見ながら区切り文字(既定はカンマ)でトップレベルだけ分割する。
// rgba(...)/color(...)内のカンマを誤って分割しないための共通ヘルパー。
export function splitTopLevel(s: string, sep = ','): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === sep && depth === 0) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

// "<color-function>(...)" もしくは "<keyword>" を先頭から取り出し、残りを位置トークン列として返す。
// 色関数(rgba()/color() 等)は内部にスペースやカンマを含みうるため、括弧の対応を見て境界を決める。
function splitColorAndPositions(stop: string): [string, string[]] {
  const s = stop.trim();
  let i = 0;
  while (i < s.length && /[a-zA-Z-]/.test(s[i]!)) i++;
  let color: string;
  if (s[i] === '(') {
    let depth = 0;
    for (; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      }
    }
    color = s.slice(0, i);
  } else {
    const sp = s.indexOf(' ');
    color = sp === -1 ? s : s.slice(0, sp);
    i = color.length;
  }
  const rest = s.slice(i).trim();
  const positions = rest.length ? splitPositionTokens(rest) : [];
  return [color, positions];
}

// 位置トークン列を空白で分割する(括弧の中の空白では分割しない)。
// calc(100% - 155.04px) のような calc() 停止位置は内部にスペースを含むため、
// 単純な /\s+/ 分割だと "calc(100%" "-" "155.04px)" のように誤って割れてしまう。
function splitPositionTokens(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (cur) {
        out.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

// 位置トークン("62%" / "16.85px" / "0")を rx を基準にした 0..1 の割合へ変換する(radial 用)。
// 単位なしは 0 のみ許容(computed value は基本 px/% に解決済みのため、単位なし0以外は非対応形とみなす)。
function parsePositionToFraction(tok: string, rx: number): number | null {
  const m = /^(-?[\d.]+)(%|px)?$/.exec(tok);
  if (!m) return null;
  const v = Number(m[1]);
  if (m[2] === '%') return v / 100;
  if (m[2] === 'px') return rx > 0 ? v / rx : 0;
  return v === 0 ? 0 : null;
}

// 位置トークンを % のみで 0..1 の割合へ変換する(linear 用。px指定は基準長が角度依存で
// 単純化できないため非対応とし、null を返して安全側に倒す)。
function parsePercentOnlyToFraction(tok: string): number | null {
  const m = /^(-?[\d.]+)%$/.exec(tok);
  if (m) return Number(m[1]) / 100;
  return tok === '0' ? 0 : null;
}

// "calc(<pct>% ± <px>px)" 形の停止位置(例: ribbon の calc(100% - 16.6cqh) が
// getComputedStyle 時点で cqh→px 解決された結果)を、gradient 線の全長(lineLenPx)を
// 基準にした 0..1 の割合へ変換する。lineLenPx が不明(non-linear 呼び出し等)なら常に null。
function parseCalcPercentPxToFraction(tok: string, lineLenPx: number | null): number | null {
  if (lineLenPx === null || !(lineLenPx > 0)) return null;
  const m = /^calc\(\s*(-?[\d.]+)%\s*([+-])\s*([\d.]+)px\s*\)$/.exec(tok.trim());
  if (!m) return null;
  const pctFrac = Number(m[1]) / 100;
  const sign = m[2] === '+' ? 1 : -1;
  const pxFrac = Number(m[3]) / lineLenPx;
  return pctFrac + sign * pxFrac;
}

// 生の px 停止位置(calc() を介さない単純な <length>。ribbon の "transparent 0"(=0px に
// 正規化される)や、複数位置ハードストップを1ストップずつへ展開した際に現れる)を、
// gradient 線の全長(lineLenPx)基準の割合へ変換する。lineLenPx が不明なら常に null
// (box 省略時は従来どおり px 停止は非対応のまま、安全側に倒す)。
function parseLinearPxToFraction(tok: string, lineLenPx: number | null): number | null {
  if (lineLenPx === null || !(lineLenPx > 0)) return null;
  const m = /^(-?[\d.]+)px$/.exec(tok.trim());
  if (!m) return null;
  return Number(m[1]) / lineLenPx;
}

// stop文字列群から RadialStop[] を組み立てる。位置省略は先頭(=0)・末尾(=1)のみ許容し、
// 中間の省略(CSSの自動等分配置)は非対応として諦める(null)。
function buildStops(stopStrs: string[], toFraction: (tok: string) => number | null): RadialStop[] | null {
  const out: RadialStop[] = [];
  for (let i = 0; i < stopStrs.length; i++) {
    const [color, posToks] = splitColorAndPositions(stopStrs[i]!);
    if (posToks.length > 2) return null;
    if (posToks.length === 0) {
      if (i === 0) out.push({ color, pos: 0 });
      else if (i === stopStrs.length - 1) out.push({ color, pos: 1 });
      else return null;
      continue;
    }
    for (const t of posToks) {
      const p = toFraction(t);
      if (p === null) return null;
      out.push({ color, pos: p });
    }
  }
  return out.length >= 2 ? out : null;
}

// 絶対 px 位置を持つストップ("色 <N>px" の繰り返し)。repeating-*-gradient や、
// 要素全体より小さいタイル(background-size 明示 + repeat)の下地に使う
// (これらは cqh 由来の px のみで書かれ、% との混在は無い)。
export interface RepeatStop {
  color: string;
  posPx: number;
}

// stop 文字列群から、位置がすべて px の RepeatStop[] を組み立てる。位置省略・px以外の
// 単位・2つを超える位置指定は非対応(null、安全側に倒す)。
function buildAbsolutePxStops(stopStrs: string[]): RepeatStop[] | null {
  const out: RepeatStop[] = [];
  for (const s of stopStrs) {
    const [color, posToks] = splitColorAndPositions(s);
    if (posToks.length === 0 || posToks.length > 2) return null;
    for (const t of posToks) {
      const m = /^(-?[\d.]+)px$/.exec(t.trim());
      if (!m) return null;
      out.push({ color, posPx: Number(m[1]) });
    }
  }
  return out.length >= 2 ? out : null;
}

// 単一の background-image レイヤー文字列("radial-gradient(…)")を解析する純関数。
// 対応する形(deco が実際に生成する computed 値の範囲のみ):
//   radial-gradient(<w>px <h>px at <x>% <y>%, stop, stop, …)
//   radial-gradient(circle <r>px at <x>% <y>%, stop, stop, …)
//   radial-gradient(<r>px at <x>% <y>%, stop, stop, …)("circle"省略。単一長さは
//     CSS 仕様上 circle と等価で、Chromium は computed value でこの形にまで
//     正規化することがある。blocks deco のコーナー扇形で確認)
// 対応外の形(shapeキーワードのみ・at省略・停止位置の中間省略等)は null を返す。
export function parseSimpleRadialLayer(layer: string): SimpleRadialLayer | null {
  const trimmed = layer.trim();
  const m = /^radial-gradient\((.*)\)$/s.exec(trimmed);
  if (!m) return null;
  const args = splitTopLevel(m[1]!);
  if (args.length < 3) return null;
  const head = args[0]!.trim();
  const atIdx = head.search(/\bat\b/);
  if (atIdx < 0) return null;
  const sizePart = head.slice(0, atIdx).trim();
  const posPart = head.slice(atIdx + 2).trim();
  let rx: number;
  let ry: number;
  const ellipse = /^([\d.]+)px\s+([\d.]+)px$/.exec(sizePart);
  if (ellipse) {
    rx = Number(ellipse[1]);
    ry = Number(ellipse[2]);
  } else {
    const circle = /^(?:circle\s+)?([\d.]+)px$/.exec(sizePart);
    if (!circle) return null;
    rx = ry = Number(circle[1]);
  }
  if (!(rx > 0) || !(ry > 0)) return null;
  const pm = /^(-?[\d.]+)%\s+(-?[\d.]+)%$/.exec(posPart);
  if (!pm) return null;
  const cx = Number(pm[1]) / 100;
  const cy = Number(pm[2]) / 100;
  const stops = buildStops(args.slice(1), (tok) => parsePositionToFraction(tok, rx));
  if (!stops) return null;
  return { rx, ry, cx, cy, stops };
}

export interface SimpleRepeatingRadialLayer {
  cx: number; // 0..1(要素幅に対する中心位置の割合)
  cy: number; // 0..1(要素高さに対する中心位置の割合)
  stops: RepeatStop[]; // 1周期分の絶対px位置(グラデーション円の中心からの半径)
}

// 単一の background-image レイヤー文字列("repeating-radial-gradient(…)")を解析する純関数。
// 対応する形: repeating-radial-gradient(circle [<r>px] at <x>% <y>%, stop, stop, …)。
// rings deco の同心円(repeating-radial-gradient(circle at 103% 44%, color 0px, color 1.4px,
// transparent 1.4px, transparent 31px))相当。停止位置はすべて px のみ対応
// (repeating-* の停止は cqh 由来の px のみで書かれているため。% 混在・ellipse は非対応=null)。
export function parseRepeatingRadialLayer(layer: string): SimpleRepeatingRadialLayer | null {
  const trimmed = layer.trim();
  const m = /^repeating-radial-gradient\((.*)\)$/s.exec(trimmed);
  if (!m) return null;
  const args = splitTopLevel(m[1]!);
  if (args.length < 3) return null;
  const head = args[0]!.trim();
  const hm = /^circle(?:\s+[\d.]+px)?\s+at\s+(-?[\d.]+)%\s+(-?[\d.]+)%$/.exec(head);
  if (!hm) return null;
  const cx = Number(hm[1]) / 100;
  const cy = Number(hm[2]) / 100;
  const stops = buildAbsolutePxStops(args.slice(1));
  if (!stops) return null;
  return { cx, cy, stops };
}

export interface SimpleTileRadialLayer {
  cx: number; // 0..1(タイル幅に対する中心位置の割合。at 省略時は既定の 0.5)
  cy: number; // 0..1(タイル高さに対する中心位置の割合。at 省略時は既定の 0.5)
  stops: RepeatStop[]; // 絶対px位置(中心からの半径)
}

// 単一の background-image レイヤー文字列("radial-gradient(…)")を、要素全体より小さい
// タイル(background-size 明示 + background-repeat: repeat/-x/-y)の下地として解析する純関数。
// dots deco のドット(radial-gradient(circle, color 2px, transparent 2.6px)。at 省略=中央)、
// seigaiha deco の扇(radial-gradient(33px at 50% 100%, …多段ハードストップ…)。
// 半径そのものは px 停止から自明なので size 部分の数値は無視してよい。
export function parseTileRadialLayer(layer: string): SimpleTileRadialLayer | null {
  const trimmed = layer.trim();
  const m = /^radial-gradient\((.*)\)$/s.exec(trimmed);
  if (!m) return null;
  const args = splitTopLevel(m[1]!);
  if (args.length < 3) return null;
  const head = args[0]!.trim();
  const atIdx = head.search(/\bat\b/);
  let cx = 0.5;
  let cy = 0.5;
  let shapePart = head;
  if (atIdx >= 0) {
    shapePart = head.slice(0, atIdx).trim();
    const posPart = head.slice(atIdx + 2).trim();
    const pm = /^(-?[\d.]+)%\s+(-?[\d.]+)%$/.exec(posPart);
    if (!pm) return null;
    cx = Number(pm[1]) / 100;
    cy = Number(pm[2]) / 100;
  }
  if (!/^circle(\s+[\d.]+px)?$/.test(shapePart) && !/^[\d.]+px$/.test(shapePart)) return null;
  const stops = buildAbsolutePxStops(args.slice(1));
  if (!stops) return null;
  return { cx, cy, stops };
}

export interface SimpleLinearLayer {
  angleDeg: number; // CSS の角度規約(0deg = 上向き、時計回り)
  stops: RadialStop[];
}

// CSS の角度規約(0deg=上向き、時計回り)から、W×H の箱をちょうど覆うグラデーション線の
// 全長を求める(CSS Images 仕様の標準公式: |W·sinθ| + |H·cosθ|)。
// linear-gradient の stop 位置の 100% はこの全長を基準にした割合として定義される。
function linearGradientLineLength(angleDeg: number, w: number, h: number): number {
  const a = (angleDeg * Math.PI) / 180;
  return Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a));
}

// "to top"/"to right"/"to top right" 等のキーワード方向を CSS 角度規約
// (0deg=上向き、時計回り)の角度へ変換する純関数。単純な四方向は固定角、
// コーナー方向(2語)は箱の縦横比に応じた角度になる(CSS Images 仕様: 中心から
// 指定コーナーへの直線の角度。正方形の箱なら 45/135/225/315deg になる)。
// 解析できない形(3語以上・top+bottom同時指定等)は null。
export function cornerKeywordToAngle(keyword: string, w: number, h: number): number | null {
  const m = /^to\s+([a-z]+(?:\s+[a-z]+)?)$/i.exec(keyword.trim());
  if (!m) return null;
  const parts = m[1]!.toLowerCase().split(/\s+/);
  if (parts.length > 2 || new Set(parts).size !== parts.length) return null;
  const top = parts.includes('top');
  const bottom = parts.includes('bottom');
  const left = parts.includes('left');
  const right = parts.includes('right');
  const known = (top ? 1 : 0) + (bottom ? 1 : 0) + (left ? 1 : 0) + (right ? 1 : 0);
  if (known !== parts.length || (top && bottom) || (left && right)) return null;
  if (parts.length === 1) {
    if (top) return 0;
    if (right) return 90;
    if (bottom) return 180;
    return 270; // left
  }
  if (!(w > 0) || !(h > 0)) return null;
  const base = (Math.atan2(w, h) * 180) / Math.PI; // 0..90(正方形の箱なら45)
  if (top && right) return base;
  if (bottom && right) return 180 - base;
  if (bottom && left) return 180 + base;
  return 360 - base; // top && left
}

// 単一の background-image レイヤー文字列("linear-gradient(…)")を解析する純関数。
// 対応する形: linear-gradient([<角度>deg | to <キーワード方向>,] stop, stop, …) で、
// 各 stop の位置は % か calc(<pct>% ± <px>px)(ribbon の calc(100% - 16.6cqh) 相当。
// box を渡した時のみ対応)。角度・方向を省略した形(corner deco の単色矩形レイヤー
// linear-gradient(color, color)相当。CSS既定の to bottom = 180deg)にも対応する。
// box(要素/タイルの実寸 w/h)を渡すと、calc() 停止位置をグラデーション線の全長基準で
// 評価でき、"to top right" 等のコーナー方向キーワードも角度へ変換できる
// (html2canvas-pro は calc(%±px) 混在の停止位置を誤解釈するため、そこだけ自前で評価してベイクする)。
// box 省略時は従来どおり % のみ対応(calc()・キーワード方向は非対応=null)。
export function parseSimpleLinearLayer(
  layer: string,
  box?: { w: number; h: number },
): SimpleLinearLayer | null {
  const trimmed = layer.trim();
  const m = /^linear-gradient\((.*)\)$/s.exec(trimmed);
  if (!m) return null;
  const args = splitTopLevel(m[1]!);
  if (args.length < 2) return null;
  const first = args[0]!.trim();
  const angleMatch = /^(-?[\d.]+)deg$/.exec(first);
  let angleDeg: number;
  let stopArgs: string[];
  if (angleMatch) {
    angleDeg = Number(angleMatch[1]);
    stopArgs = args.slice(1);
  } else if (/^to\s+/i.test(first)) {
    if (!box) return null; // キーワード方向は box(実寸)無しでは角度を決められない(安全側)
    const a = cornerKeywordToAngle(first, box.w, box.h);
    if (a === null) return null;
    angleDeg = a;
    stopArgs = args.slice(1);
  } else {
    // 角度・方向の省略(CSS 既定の to bottom = 180deg)。先頭要素も色停止として扱う
    // (corner/blocks deco の linear-gradient(var(--accent), var(--accent)) 相当。
    // 2つの停止が同色なら向きに関わらず単色矩形になるので安全)。
    angleDeg = 180;
    stopArgs = args;
  }
  if (stopArgs.length < 2) return null;
  const lineLenPx = box ? linearGradientLineLength(angleDeg, box.w, box.h) : null;
  const stops = buildStops(
    stopArgs,
    (tok) =>
      parsePercentOnlyToFraction(tok) ??
      parseCalcPercentPxToFraction(tok, lineLenPx) ??
      parseLinearPxToFraction(tok, lineLenPx),
  );
  if (!stops) return null;
  return { angleDeg, stops };
}

export interface SimpleRepeatingLinearLayer {
  angleDeg: number; // CSS の角度規約(0deg = 上向き、時計回り)
  stops: RepeatStop[]; // 1周期分の絶対px位置
}

// 単一の background-image レイヤー文字列("repeating-linear-gradient(…)")を解析する純関数。
// 対応する形: repeating-linear-gradient(<角度>deg, stop, stop, …) で、各 stop の位置は px のみ
// (grid deco の方眼線(repeating-linear-gradient(0deg, color 0px, color 0.66px,
// transparent 0.66px, transparent 34px))相当。% 混在は非対応=null)。
export function parseRepeatingLinearLayer(layer: string): SimpleRepeatingLinearLayer | null {
  const trimmed = layer.trim();
  const m = /^repeating-linear-gradient\((.*)\)$/s.exec(trimmed);
  if (!m) return null;
  const args = splitTopLevel(m[1]!);
  if (args.length < 3) return null;
  const angleMatch = /^(-?[\d.]+)deg$/.exec(args[0]!.trim());
  if (!angleMatch) return null;
  const angleDeg = Number(angleMatch[1]);
  const stops = buildAbsolutePxStops(args.slice(1));
  if (!stops) return null;
  return { angleDeg, stops };
}

// 色文字列(rgb()/rgba()/color(srgb …) 等 computed style が出す形すべて)を実際の RGBA 数値へ
// 変換する。ブラウザ自身の色パーサ(canvas の fillStyle)に解決させるため、自前のパーサは持たない。
// 1x1 の使い捨て canvas に一度描いて読み戻すだけ(色空間・関数を問わず正しく解決できる)。
let scratchCtx: CanvasRenderingContext2D | null = null;
function colorToRgba(color: string): [number, number, number, number] {
  if (!scratchCtx) {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    scratchCtx = c.getContext('2d', { willReadFrequently: true });
  }
  const ctx = scratchCtx;
  if (!ctx) return [0, 0, 0, 0];
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!, d[3]! / 255];
}

// premultiplied alpha 空間で線形補間する(t=0→a, t=1→b)。
// Canvas 2D の CanvasGradient.addColorStop は非 premultiplied のまま各チャンネルを直線補間するため、
// 「不透明な色→transparent(=rgba(0,0,0,0))」の遷移がそのまま渡すと黒く濁る
// (CSS の radial-gradient/linear-gradient は premultiplied 補間でこれを避けている)。
// 対策として、2点間に大量の中間ストップを premultiplied 補間で計算して差し込み、
// canvas の(短い区間ごとの)線形補間を premultiplied 補間の近似に寄せる。
function premultLerp(
  a: [number, number, number, number],
  b: [number, number, number, number],
  t: number,
): [number, number, number, number] {
  const pa: [number, number, number, number] = [a[0] * a[3], a[1] * a[3], a[2] * a[3], a[3]];
  const pb: [number, number, number, number] = [b[0] * b[3], b[1] * b[3], b[2] * b[3], b[3]];
  const p: [number, number, number, number] = [
    pa[0] + (pb[0] - pa[0]) * t,
    pa[1] + (pb[1] - pa[1]) * t,
    pa[2] + (pb[2] - pa[2]) * t,
    pa[3] + (pb[3] - pa[3]) * t,
  ];
  const alpha = p[3];
  if (alpha <= 0) return [0, 0, 0, 0];
  return [p[0] / alpha, p[1] / alpha, p[2] / alpha, alpha];
}

function rgbaToCss([r, g, b, a]: [number, number, number, number]): string {
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a})`;
}

// 隣接ストップ間に挿入する中間ストップの数(多いほど premultiplied 補間に近づくが焼き込みは重くなる)。
// 24 では glass deco の光沢グラデ等で帯状のバンディングが見えたため 64 に増やした
// (Canvas の addColorStop は区間ごとに線形補間するため、区間が広いとバンドが見える)。
const INTERP_STEPS = 64;

// RadialStop[] を CanvasGradient へ premultiplied 補間の近似で積む(radial/linear 共通)。
function addPremultipliedStops(grad: CanvasGradient, stops: RadialStop[]): void {
  const rgbaStops = stops.map((s) => ({ pos: Math.min(1, Math.max(0, s.pos)), rgba: colorToRgba(s.color) }));
  rgbaStops.forEach((cur, i) => {
    if (i === 0) {
      grad.addColorStop(cur.pos, rgbaToCss(cur.rgba));
      return;
    }
    const prev = rgbaStops[i - 1]!;
    if (cur.pos <= prev.pos) {
      grad.addColorStop(cur.pos, rgbaToCss(cur.rgba));
      return;
    }
    for (let k = 1; k <= INTERP_STEPS; k += 1) {
      const t = k / INTERP_STEPS;
      grad.addColorStop(prev.pos + (cur.pos - prev.pos) * t, rgbaToCss(premultLerp(prev.rgba, cur.rgba, t)));
    }
  });
}

// 解析済みレイヤーをネイティブ Canvas 2D へ直接描く(CanvasPattern を経由しない)。
// 楕円は非一様スケール+円形グラデーションで表現する(rx基準の円を ry/rx でY方向に縮める)。
export function paintSimpleRadialLayer(
  ctx: CanvasRenderingContext2D,
  layer: SimpleRadialLayer,
  w: number,
  h: number,
): void {
  const { rx, ry, cx, cy, stops } = layer;
  ctx.save();
  ctx.translate(cx * w, cy * h);
  ctx.scale(1, ry / rx);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  addPremultipliedStops(grad, stops);
  ctx.fillStyle = grad;
  // スケール後の座標系で、可視領域を確実に覆うだけの大きな正方形を塗る。
  const pad = Math.max(w, h) + rx * 2;
  ctx.fillRect(-pad, -pad, pad * 2, pad * 2);
  ctx.restore();
}

// RepeatStop[](1周期分、絶対px位置)を、maxLenPx まで周期的に複製した RadialStop[]
// (0..maxLenPx を 0..1 に正規化した割合)へ展開する(repeating-linear/radial 共通)。
// html2canvas-pro は repeating-*-gradient 自体を正しく描けない(既知バグ)ため、
// CanvasGradient の通常の(非repeating)ストップ列へ変換してから自前で塗る。
function tileRepeatStops(baseStops: RepeatStop[], maxLenPx: number): RadialStop[] {
  const first = baseStops[0]!.posPx;
  const period = baseStops[baseStops.length - 1]!.posPx - first;
  const rel = baseStops.map((s) => ({ color: s.color, posPx: s.posPx - first }));
  const safeLen = Math.max(maxLenPx, 1);
  if (!(period > 0)) {
    return rel.map((s) => ({ color: s.color, pos: Math.min(1, Math.max(0, s.posPx / safeLen)) }));
  }
  const reps = Math.max(1, Math.ceil(safeLen / period) + 1);
  const out: RadialStop[] = [];
  for (let k = 0; k <= reps; k += 1) {
    for (const s of rel) {
      out.push({ color: s.color, pos: Math.min(1, (k * period + s.posPx) / safeLen) });
    }
  }
  return out;
}

// repeating-radial-gradient を自前 Canvas で焼く。中心から可視領域の最遠点(4隅のいずれか)
// までの距離を外側半径として、1周期分のストップを周期的に複製して塗る
// (html2canvas-pro は repeating-radial-gradient 自体を描けず、rings の同心円が消えるため)。
export function paintRepeatingRadialLayer(
  ctx: CanvasRenderingContext2D,
  layer: SimpleRepeatingRadialLayer,
  w: number,
  h: number,
): void {
  const { cx, cy, stops } = layer;
  const centerX = cx * w;
  const centerY = cy * h;
  const corners: [number, number][] = [
    [0, 0],
    [w, 0],
    [0, h],
    [w, h],
  ];
  let maxR = 0;
  for (const [x, y] of corners) maxR = Math.max(maxR, Math.hypot(x - centerX, y - centerY));
  if (!(maxR > 0)) return;
  const grad = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, maxR);
  addPremultipliedStops(grad, tileRepeatStops(stops, maxR));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

// 要素全体より小さいタイル(dots のドット・seigaiha の扇)を1枚分だけオフスクリーンに描く。
// タイル寸法基準の中心(cx,cy)から、最終ストップの絶対px位置をそのまま外側半径として使う
// (repeating ではなく、タイル1枚に収まる有限のストップ列のため周期複製は不要)。
export function paintTileRadialLayer(
  ctx: CanvasRenderingContext2D,
  layer: SimpleTileRadialLayer,
  tileW: number,
  tileH: number,
): void {
  const { cx, cy, stops } = layer;
  const outerR = stops[stops.length - 1]!.posPx;
  if (!(outerR > 0)) return;
  const grad = ctx.createRadialGradient(cx * tileW, cy * tileH, 0, cx * tileW, cy * tileH, outerR);
  addPremultipliedStops(
    grad,
    stops.map((s) => ({ color: s.color, pos: Math.min(1, Math.max(0, s.posPx / outerR)) })),
  );
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, tileW, tileH);
}

// CSS の角度規約(0deg=上向き、時計回り)から、W×H の箱をちょうど覆うグラデーション線の
// 両端点を求める(CSS Images 仕様の標準公式: 半対角長 = |W·sinθ| + |H·cosθ| の半分。
// 全長そのものは linearGradientLineLength と共通の式で、calc(%±px) 停止の解決にも使う)。
function linearGradientEndpoints(angleDeg: number, w: number, h: number): [number, number, number, number] {
  const a = (angleDeg * Math.PI) / 180;
  const dx = Math.sin(a);
  const dy = -Math.cos(a);
  const halfLen = linearGradientLineLength(angleDeg, w, h) / 2;
  const cx = w / 2;
  const cy = h / 2;
  return [cx - dx * halfLen, cy - dy * halfLen, cx + dx * halfLen, cy + dy * halfLen];
}

// 解析済みレイヤーをネイティブ Canvas 2D へ直接描く(html2canvas-pro の非 premultiplied 補間による
// 「不透明→透明」遷移の濁りを避ける)。
export function paintSimpleLinearLayer(
  ctx: CanvasRenderingContext2D,
  layer: SimpleLinearLayer,
  w: number,
  h: number,
): void {
  const [x0, y0, x1, y1] = linearGradientEndpoints(layer.angleDeg, w, h);
  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  addPremultipliedStops(grad, layer.stops);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

// repeating-linear-gradient を自前 Canvas で焼く。グラデーション線の全長ぶん、
// 1周期分のストップを周期的に複製して塗る(html2canvas-pro は repeating-linear-gradient
// 自体を描けず、grid の方眼線が消えるため)。
export function paintRepeatingLinearLayer(
  ctx: CanvasRenderingContext2D,
  layer: SimpleRepeatingLinearLayer,
  w: number,
  h: number,
): void {
  const lineLen = linearGradientLineLength(layer.angleDeg, w, h);
  if (!(lineLen > 0)) return;
  const [x0, y0, x1, y1] = linearGradientEndpoints(layer.angleDeg, w, h);
  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  addPremultipliedStops(grad, tileRepeatStops(layer.stops, lineLen));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

// background-position の1成分("<len>px" / "<pct>%" / "calc(<pct>% ± <len>px)")を、
// コンテナ寸法(containerSize)とタイル寸法(tileSize)から実際のオフセット(px)へ解決する
// (CSS の定義通り: <pct>% は (containerSize-tileSize)*pct/100 に解決される)。
// キーワード(left/right/center 等)は実際の deco では使われないため非対応(null、安全側に倒す)。
function resolveBgPositionComponent(tok: string, containerSize: number, tileSize: number): number | null {
  const s = tok.trim();
  const pxM = /^(-?[\d.]+)px$/.exec(s);
  if (pxM) return Number(pxM[1]);
  const pctM = /^(-?[\d.]+)%$/.exec(s);
  if (pctM) return ((containerSize - tileSize) * Number(pctM[1])) / 100;
  const calcM = /^calc\(\s*(-?[\d.]+)%\s*([+-])\s*([\d.]+)px\s*\)$/.exec(s);
  if (calcM) {
    const base = ((containerSize - tileSize) * Number(calcM[1])) / 100;
    const sign = calcM[2] === '+' ? 1 : -1;
    return base + sign * Number(calcM[3]);
  }
  return s === '0' ? 0 : null;
}

// background-size の1レイヤー分("<w>px <h>px")をタイル寸法へ解析する。
// auto・cover/contain・% 混在等は非対応(null。呼び出し側で auto は別経路のため実際には来ない)。
function parseTileSize(sizeStr: string): { w: number; h: number } | null {
  const m = /^(-?[\d.]+)px\s+(-?[\d.]+)px$/.exec(sizeStr.trim());
  if (!m) return null;
  return { w: Number(m[1]), h: Number(m[2]) };
}

// 1枚のレイヤー文字列を、指定した箱(tw×th。auto なら要素全体、明示サイズならタイル1枚分)
// を基準に解析して canvas へ描く。解析できたら true、対象外なら false(呼び出し側は
// レイヤー文字列を無変更のまま残す=安全側)。tileRadial(dots/seigaiha/blocks のリングの
// ような「要素全体より小さい既定タイル」専用の解析)は allowTileRadial が true の時だけ
// 試す(全体を1枚描きする auto パスでは従来どおり対象外のまま=既存の挙動を変えない)。
function paintLayerToCanvas(
  ctx: CanvasRenderingContext2D,
  layer: string,
  tw: number,
  th: number,
  allowTileRadial: boolean,
): boolean {
  const radial = parseSimpleRadialLayer(layer);
  if (radial) {
    paintSimpleRadialLayer(ctx, radial, tw, th);
    return true;
  }
  const linear = parseSimpleLinearLayer(layer, { w: tw, h: th });
  if (linear) {
    paintSimpleLinearLayer(ctx, linear, tw, th);
    return true;
  }
  const repLinear = parseRepeatingLinearLayer(layer);
  if (repLinear) {
    paintRepeatingLinearLayer(ctx, repLinear, tw, th);
    return true;
  }
  const repRadial = parseRepeatingRadialLayer(layer);
  if (repRadial) {
    paintRepeatingRadialLayer(ctx, repRadial, tw, th);
    return true;
  }
  if (allowTileRadial) {
    const tileRadial = parseTileRadialLayer(layer);
    if (tileRadial) {
      paintTileRadialLayer(ctx, tileRadial, tw, th);
      return true;
    }
  }
  return false;
}

// 要素の background-image のうち、次のいずれかとして解析できるレイヤーだけを、
// ネイティブ Canvas でラスタ化した画像(data: URL)に差し替える:
//   1) background-size が auto(=要素全体に一度だけフィットする単純な背景)の
//      単純な radial-gradient/linear-gradient/repeating-radial-gradient/repeating-linear-gradient。
//   2) background-size が明示のタイル寸法(px×px)のレイヤー(dots のドット・seigaiha の扇・
//      stripes の斜めウェッジ・corner/blocks の単色矩形やリング等)。background-repeat が
//      repeat/-x/-y ならタイルとして敷き詰め、no-repeat なら resolved position に1回だけ置く
//      (「要素全体より小さい明示サイズ+no-repeat」の組み合わせは、それ単体では
//      タイル敷き詰め用の CanvasPattern も、全体1枚描きの auto パスも通らず、
//      html2canvas-pro 自身の(repeating-*-gradient を描けない・大きい半径でパターン中心が
//      ずれる等の既知不具合がある)レンダリングにそのまま渡ってしまっていた=stripes の縞が
//      単色三角に潰れる/blocks の右下リングが消える不具合の原因)。
// 解析できない・対象外のレイヤー(url() 等)は元のまま残す(=退行させない。安全側に倒す)。
// 何も置き換えなかった場合は要素に一切手を加えない。
export function bakeDecoGradients(el: HTMLElement, w: number, h: number): void {
  const cs = getComputedStyle(el);
  const bgImage = cs.backgroundImage;
  if (!bgImage || bgImage === 'none') return;
  const layers = splitTopLevel(bgImage).map((s) => s.trim());
  const sizes = splitTopLevel(cs.backgroundSize).map((s) => s.trim());
  const positions = splitTopLevel(cs.backgroundPosition).map((s) => s.trim());
  const repeats = splitTopLevel(cs.backgroundRepeat).map((s) => s.trim());
  const at = (list: string[], i: number): string => list[i] ?? list[list.length - 1] ?? '';

  let touchedAny = false;
  const newImages = layers.map((layer, i) => {
    const sizeStr = at(sizes, i);
    const isAuto = sizeStr === 'auto' || sizeStr === 'auto auto';
    if (isAuto) {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx || !paintLayerToCanvas(ctx, layer, w, h, false)) return layer;
      touchedAny = true;
      return `url(${canvas.toDataURL('image/png')})`;
    }

    // 要素全体より小さい明示サイズのタイル。
    const tileWH = parseTileSize(sizeStr);
    if (!tileWH) return layer;
    const { w: tw, h: th } = tileWH;
    if (!(tw > 0) || !(th > 0)) return layer;

    const posTok = at(positions, i);
    const posParts = splitPositionTokens(posTok);
    if (posParts.length !== 2) return layer;
    const offX = resolveBgPositionComponent(posParts[0]!, w, tw);
    const offY = resolveBgPositionComponent(posParts[1]!, h, th);
    if (offX === null || offY === null) return layer;

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return layer;
    const repeat = at(repeats, i);
    if (repeat === 'repeat' || repeat === 'repeat-x' || repeat === 'repeat-y') {
      // パターン敷き詰めには CanvasPattern 用にタイル1枚分だけの小さい canvas が要る。
      const tile = document.createElement('canvas');
      tile.width = Math.max(1, Math.round(tw));
      tile.height = Math.max(1, Math.round(th));
      const tctx = tile.getContext('2d');
      if (!tctx || !paintLayerToCanvas(tctx, layer, tw, th, true)) return layer;
      const pattern = ctx.createPattern(tile, repeat);
      if (!pattern) return layer;
      // 繰り返さない軸ではオフセットを丸めない(その1枚の絶対位置がそのまま意味を持つ)。
      // 繰り返す軸は周期で割ったあまりに正規化する(fillRect の平行移動量を小さく保つだけで、
      // 結果は数学的に同一)。
      const dx = repeat === 'repeat' || repeat === 'repeat-x' ? ((offX % tw) + tw) % tw : offX;
      const dy = repeat === 'repeat' || repeat === 'repeat-y' ? ((offY % th) + th) % th : offY;
      ctx.save();
      ctx.translate(dx, dy);
      ctx.fillStyle = pattern;
      ctx.fillRect(-dx, -dy, w, h);
      ctx.restore();
    } else if (repeat === 'no-repeat') {
      // 敷き詰めない1回きりの配置(stripes のコーナーウェッジ・blocks のリング等)。
      // タイル用の中間 canvas を経由せず、本 canvas 上をクリップして直接描く
      // (中間canvas→drawImageによる再標本化を挟むと、html2canvas-pro 側の等倍再描画と
      // 合わさってタイル境界にうっすら継ぎ目線が見えることがあったため、余計な
      // リサンプリング工程を挟まない。タイルの外側は透明のまま=他レイヤーが透けて見える、
      // CSSの重ね合わせと同じ)。
      // offX/offY/tw/th は cqh 由来で小数px(例: 876.8px)になりうる。Canvas 2D の
      // clip() はパスの縁を必ずアンチエイリアスするため、境界が整数pxグリッドに乗って
      // いないと縁の1px列だけ部分不透明になり、このレイヤーが本来覆い隠すはずの
      // 下のレイヤー(周期的な縞等)がそこだけ薄く透けて「周期的な破線」に見えてしまう
      // (stripes の章扉ウェッジで確認)。
      // clip の矩形だけを外側(floor/ceil)へ整数pxスナップして囲み、実際に塗る座標系
      // (translate・tile の w/h)は元の小数値のまま変えない: paint 関数はどれも
      // 自分のタイル矩形(0,0,tw,th)ぴったりにしか塗らない(radial だけ意図的に
      // パディング分はみ出すが、それは元々 clip で切り落とす対象)ため、clip を外側に
      // 広げても実際に見える画は変わらない。fractional のまま丸めてしまうと、縞のような
      // ハードエッジ模様は数十cqh分の距離で位相がわずかにずれ、別の見た目の差分を生む
      // (グラデーション自体の計算には手を触れないことで、それを避ける)。
      const clipX = Math.floor(offX);
      const clipY = Math.floor(offY);
      const clipW = Math.max(1, Math.ceil(offX + tw) - clipX);
      const clipH = Math.max(1, Math.ceil(offY + th) - clipY);
      ctx.save();
      ctx.beginPath();
      ctx.rect(clipX, clipY, clipW, clipH);
      ctx.clip();
      ctx.translate(offX, offY);
      if (!paintLayerToCanvas(ctx, layer, tw, th, true)) {
        ctx.restore();
        return layer;
      }
      ctx.restore();
    } else {
      return layer; // 想定外の repeat 値(safety net。現状の deco では到達しない)
    }
    touchedAny = true;
    return `url(${canvas.toDataURL('image/png')})`;
  });
  if (!touchedAny) return;
  const newSizes = layers.map((layer, i) => (newImages[i] !== layer ? '100% 100%' : at(sizes, i)));
  const newPositions = layers.map((layer, i) => (newImages[i] !== layer ? '0 0' : at(positions, i)));
  const newRepeats = layers.map((layer, i) => (newImages[i] !== layer ? 'no-repeat' : at(repeats, i)));
  el.style.backgroundImage = newImages.join(', ');
  el.style.backgroundSize = newSizes.join(', ');
  el.style.backgroundPosition = newPositions.join(', ');
  el.style.backgroundRepeat = newRepeats.join(', ');
}

// CSS の inset ショートハンド(computed値。"20px"/"20px 10px"/"20px 10px 5px"/
// "20px 10px 5px 8px" のいずれか)を、w×h の箱を基準にした矩形(px)へ解決する。
// auto 等の非 px トークンが混ざる場合は非対応(null、安全側に倒す)。
function parseInsetBox(insetStr: string, w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  const toks = insetStr.trim().split(/\s+/).map((t) => {
    const m = /^(-?[\d.]+)px$/.exec(t);
    return m ? Number(m[1]) : null;
  });
  if (toks.some((n) => n === null) || toks.length < 1 || toks.length > 4) return null;
  const [a, b, c, d] = toks as number[];
  const top = a!;
  const right = toks.length >= 2 ? b! : a!;
  const bottom = toks.length >= 3 ? c! : a!;
  const left = toks.length >= 4 ? d! : right;
  const boxW = w - left - right;
  const boxH = h - top - bottom;
  if (!(boxW > 0) || !(boxH > 0)) return null;
  return { x: left, y: top, w: boxW, h: boxH };
}

// deco の一部(glass の光沢パネル等)は本体の .slide ではなく ::before 疑似要素に
// background-image を持つ(CSS: .slide[data-deco='glass']:not([data-bg='image'])::before)。
// 疑似要素には JS から直接 style を当てられないため、bakeDecoGradients と同じ解析・描画で
// ベイクした画像を、書き出し用の一意なマーカー属性 + <style> 注入で上書きする
// (書き出し用オフスクリーンDOMだけに作用。画面側のCSS・DOMには一切触れない)。
// 対応するのは background-size が auto の単純なレイヤーのみ(現状の deco の ::before 用途は
// 表面材質の全面グラデのみのため)。解析できない場合は何もしない(安全側)。
export function bakeDecoPseudoBackground(
  slide: HTMLElement,
  pseudo: '::before' | '::after',
  w: number,
  h: number,
): void {
  const cs = getComputedStyle(slide, pseudo);
  // content:'none'(既定値)は疑似要素が生成されていない=対象外。content:''(空文字列)は
  // 生成される(glass の ::before 等)ので、'none' のときだけ判定して抜ける。
  if (cs.content === 'none') return;
  const bgImage = cs.backgroundImage;
  if (!bgImage || bgImage === 'none') return;
  const box = parseInsetBox(cs.inset, w, h);
  if (!box) return;
  const layers = splitTopLevel(bgImage).map((s) => s.trim());
  const sizes = splitTopLevel(cs.backgroundSize).map((s) => s.trim());
  const at = (list: string[], i: number): string => list[i] ?? list[list.length - 1] ?? '';

  let touchedAny = false;
  const newImages = layers.map((layer, i) => {
    const sizeStr = at(sizes, i);
    if (sizeStr !== 'auto' && sizeStr !== 'auto auto') return layer; // 明示サイズは非対応(安全側)
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(box.w));
    canvas.height = Math.max(1, Math.round(box.h));
    const ctx = canvas.getContext('2d');
    if (!ctx || !paintLayerToCanvas(ctx, layer, box.w, box.h, false)) return layer;
    touchedAny = true;
    return `url(${canvas.toDataURL('image/png')})`;
  });
  if (!touchedAny) return;
  const newSizes = layers.map((layer, i) => (newImages[i] !== layer ? '100% 100%' : at(sizes, i)));

  if (!slide.dataset.decoPseudoBaked) slide.dataset.decoPseudoBaked = String(Math.random()).slice(2);
  const marker = slide.dataset.decoPseudoBaked;
  const attr = pseudo === '::before' ? 'data-deco-before-baked' : 'data-deco-after-baked';
  slide.setAttribute(attr, marker!);
  const style = document.createElement('style');
  style.textContent =
    `[${attr}="${marker}"]${pseudo}{background-image:${newImages.join(', ')} !important;` +
    `background-size:${newSizes.join(', ')} !important;background-position:0 0 !important;` +
    `background-repeat:no-repeat !important;}`;
  (slide.ownerDocument.head ?? slide.ownerDocument.documentElement).appendChild(style);
}
