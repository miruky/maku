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
// px/% に解決済み)。解析できないレイヤー(repeating-*・url()・calc() を含む停止位置等)は
// 元の文字列のまま残す(=退行させない。安全側に倒す)。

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
  const positions = rest.length ? rest.split(/\s+/) : [];
  return [color, positions];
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

// 単一の background-image レイヤー文字列("radial-gradient(…)")を解析する純関数。
// 対応する形(deco が実際に生成する computed 値の範囲のみ):
//   radial-gradient(<w>px <h>px at <x>% <y>%, stop, stop, …)
//   radial-gradient(circle <r>px at <x>% <y>%, stop, stop, …)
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
    const circle = /^circle\s+([\d.]+)px$/.exec(sizePart);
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

export interface SimpleLinearLayer {
  angleDeg: number; // CSS の角度規約(0deg = 上向き、時計回り)
  stops: RadialStop[];
}

// 単一の background-image レイヤー文字列("linear-gradient(…)")を解析する純関数。
// 対応する形: linear-gradient(<角度>deg, stop, stop, …) で、各 stop の位置は % のみ
// (px/calc() 混在の停止位置は非対応。deco の cqw/cqh 由来レイヤーは % のみで書かれている)。
// "to right" 等のキーワード方向・calc() を含む停止・repeating- は null(非対応、元のまま残す)。
export function parseSimpleLinearLayer(layer: string): SimpleLinearLayer | null {
  const trimmed = layer.trim();
  const m = /^linear-gradient\((.*)\)$/s.exec(trimmed);
  if (!m) return null;
  const args = splitTopLevel(m[1]!);
  if (args.length < 3) return null;
  const angleMatch = /^(-?[\d.]+)deg$/.exec(args[0]!.trim());
  if (!angleMatch) return null;
  const angleDeg = Number(angleMatch[1]);
  const stops = buildStops(args.slice(1), parsePercentOnlyToFraction);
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
const INTERP_STEPS = 24;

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

// CSS の角度規約(0deg=上向き、時計回り)から、W×H の箱をちょうど覆うグラデーション線の
// 両端点を求める(CSS Images 仕様の標準公式: 半対角長 = |W·sinθ| + |H·cosθ| の半分)。
function linearGradientEndpoints(angleDeg: number, w: number, h: number): [number, number, number, number] {
  const a = (angleDeg * Math.PI) / 180;
  const dx = Math.sin(a);
  const dy = -Math.cos(a);
  const halfLen = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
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

// 要素の background-image のうち、background-size が auto(=要素全体に一度だけフィットする
// 単純な背景)かつ単純な radial-gradient/linear-gradient として解析できるレイヤーだけを、
// ネイティブ Canvas でラスタ化した画像(data: URL)に差し替える。
// 解析できない・対象外のレイヤー(repeating-*・url()・calc() を含む停止位置等)は元のまま残す。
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
    const size = at(sizes, i);
    if (size !== 'auto' && size !== 'auto auto') return layer;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return layer;
    const radial = parseSimpleRadialLayer(layer);
    if (radial) {
      paintSimpleRadialLayer(ctx, radial, w, h);
      touchedAny = true;
      return `url(${canvas.toDataURL('image/png')})`;
    }
    const linear = parseSimpleLinearLayer(layer);
    if (linear) {
      paintSimpleLinearLayer(ctx, linear, w, h);
      touchedAny = true;
      return `url(${canvas.toDataURL('image/png')})`;
    }
    return layer;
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
