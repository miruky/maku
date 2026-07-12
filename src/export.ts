import { deckRatio, type Deck, type Slide } from './deck';
import { bakeDecoGradients, bakeDecoPseudoBackground } from './export-deco';
import { fitSlideBody } from './fit';
import { escapeHtml } from './markdown';
import { typesetMermaid } from './mermaid';
import { typesetQr } from './qr';
import { applyOverlay, slideOverlay, type Overlay } from './overlay';
import { typesetMath } from './math';
import { deckTitles, slideHtml, slideHtmlMapped } from './render';
import { applyTheme, themeOverrides, type Theme } from './themes';

// 書き出しは「見た目そのまま」を最優先する。各スライドを実寸で一度だけ描いて画像にし、
// PDF(jsPDF)とPPTX(PptxGenJS)に敷き詰める。寸法はデッキの縦横比(既定16:9)から決める。
// 重いライブラリは書き出し時に動的importで読み込み、初期表示を軽く保つ。

const BASE_W = 1280;

// デッキの縦横比から書き出し画素寸法を決める(幅は基準固定、高さを比率で算出)。
function dims(deck: Deck): { W: number; H: number } {
  const { w, h } = deckRatio(deck.meta);
  return { W: BASE_W, H: Math.round((BASE_W * h) / w) };
}

export function deckFilename(meta: Record<string, string>): string {
  const base = (meta.title ?? '').trim() || 'slides';
  const slug = base
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return slug || 'slides';
}

// 単一スライド画像のファイル名。番号はゼロ埋めして並び順を保つ。
// total(総枚数)を渡すと桁数をそれに合わせる(100枚超のデッキでも名前順=スライド順)。
// 省略時は従来どおり最低2桁(呼び出し元の後方互換のため省略可能にしている)。
export function slideImageName(meta: Record<string, string>, index: number, total?: number): string {
  const digits = Math.max(2, String(Math.max(total ?? 0, index + 1)).length);
  return `${deckFilename(meta)}-${String(index + 1).padStart(digits, '0')}.png`;
}

// PDF ページの向きをピクセル寸法から導出する(正方形は landscape 扱い)。
// jsPDF は orientation と format の縦横が食い違うと寸法を勝手に入れ替えるため、
// 縦長デッキ(size: 9:16 等)では portrait を明示しないとページが破綻する。
export function pdfOrientation(W: number, H: number): 'landscape' | 'portrait' {
  return W >= H ? 'landscape' : 'portrait';
}

// 印刷用の @page ルールを生成する純関数(doPrint が <style id="print-page-size"> として注入)。
// CSS 固定値ではブラウザ既定の用紙(レター等)になり、デッキ比(16:9 等)と紙面が一致しない。
// ページ寸法をデッキ比で明示し、余白ゼロの縁なし1スライド=1ページにする。
// 横長・縦長どちらの比率でもそのまま寸法へ反映される(landscape 固定にしない)。
export function buildPrintPageStyle(meta: Record<string, string>): string {
  const { w, h } = deckRatio(meta);
  const H = Math.round((BASE_W * h) / w);
  return `@page { size: ${BASE_W}px ${H}px; margin: 0; }`;
}

// デッキ・自由配置(overlay)から外部(http/https)画像のURLを収集する純関数。
// html2canvas 系は CORS 不許可の画像を「例外を投げず黙って描かない」ため、書き出し前に
// この一覧を fetch 検査して「画像が欠けたのに成功トースト」になる事故を防ぐ(UI配線は呼び出し側)。
// 対象: md 本文の ![](http…)、bg: のURL、overlay の画像図形の src。data:/相対パスは対象外。
export function collectRemoteImages(
  deck: Deck,
  overlay?: Overlay,
): { slide: number; url: string }[] {
  const out: { slide: number; url: string }[] = [];
  const seen = new Set<string>();
  const add = (slide: number, url: string): void => {
    if (!/^https?:\/\//i.test(url)) return; // data:・相対パスは同梱/同一オリジンなので除外
    const key = `${slide} ${url}`;
    if (seen.has(key)) return; // 同一スライド内の重複は1件に(スライドをまたぐ分は残す)
    seen.add(key);
    out.push({ slide, url });
  };
  const imgRe = /!\[[^\]]*\]\(\s*<?([^)\s<>]+)>?(?:\s+["'][^)]*["'])?\s*\)/g;
  deck.slides.forEach((s, i) => {
    const md = [s.content, ...(s.columns ?? [])].join('\n');
    for (let m = imgRe.exec(md); m; m = imgRe.exec(md)) add(i, m[1]!);
    if (s.background) add(i, s.background);
    if (overlay) {
      for (const sh of slideOverlay(overlay, s.id ?? '').shapes) {
        if (sh.kind === 'image' && sh.src) add(i, sh.src);
      }
    }
  });
  return out;
}

// スライドに QR コード(```qr フェンス)が含まれるかどうかを判定する純関数。
// PDF/PPTX は既定でスライド画像を JPEG(非可逆)で埋め込み容量を抑えているが、
// QR は隣接モジュールの境界がわずかに滲むだけでスキャン不能になり得るため、
// QR を含むスライドだけは PNG(可逆)で埋め込む(含まないスライドは従来通り JPEG のまま)。
// 判定はレンダリング結果の DOM ではなく元の Markdown(```qr フェンスの有無)で行う
// (exportPdf/exportPptx が実際に持っている deck.slides から、DOM を作らずに判定できる)。
const QR_FENCE_RE = /^\s*(?:```|~~~)\s*qr(?:\s.*)?$/im;
export function slideNeedsLosslessImage(slide: Pick<Slide, 'content' | 'columns'>): boolean {
  const md = [slide.content, ...(slide.columns ?? [])].join('\n');
  return QR_FENCE_RE.test(md);
}

type Html2Canvas = (el: HTMLElement, opts?: Record<string, unknown>) => Promise<HTMLCanvasElement>;

// html2canvas-pro はクローンを描く際、grid-template-columns が cq単位(cqw等)や属性セレクタ
// (例: .grid[style*='--cells:4'])由来の上書きに依存していると、実際のレイアウト(2×2等)通りに
// 再現できず列崩れする(例: grid レイアウトが1×Nへ崩壊)。実DOMで確定した computed 値(絶対px)を
// 書き出し直前に焼き込み、あいまいさを断つ(画面側は無変更。書き出し用の一時DOMだけに作用する)。
function freezeGridTemplates(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('*').forEach((el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'grid' || cs.display === 'inline-grid') {
      el.style.gridTemplateColumns = cs.gridTemplateColumns;
      el.style.gridTemplateRows = cs.gridTemplateRows;
    }
  });
}

// QRカード(.qr-block svg)は <svg> 要素自身に padding/background/border-radius/box-shadow を
// 当てて「白カード+枠」の見た目を作っている(CSS: .qr-block svg { padding:2cqmin;
// background:#fff; border-radius:6px; box-shadow:… }。svg 自体も内部に viewBox 全体を
// 塗る白い <rect> を持つ二重構造)。html2canvas-pro は <svg> のような置換要素に直接当てた
// padding を正しく扱えず、QR パターン(svgの中身)がカードの内側基準ではなく外枠基準の
// 位置にずれて描かれる(右・下に約 padding 分ずれる。カード自体の背景・角丸・影の位置は
// 正しい)。書き出し用のオフスクリーンDOMだけを対象に、カードの見た目(padding・背景・
// 角丸・影)を素の <div> ラッパーへ移し、svg 自体は無装飾のまま等倍で内側に置くことで
// 回避する(画面側のCSS・DOMには一切触れない。見た目の総サイズ・位置は不変)。
function fixQrCardPadding(root: HTMLElement): void {
  root.querySelectorAll<SVGElement>('.qr-block svg').forEach((svg) => {
    const el = svg as unknown as HTMLElement;
    const cs = getComputedStyle(el);
    if (!cs.padding || parseFloat(cs.padding) === 0) return; // パディングが無ければ対象外
    const rect = svg.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    const wrapper = document.createElement('div');
    wrapper.style.cssText =
      `box-sizing:border-box;width:${rect.width}px;height:${rect.height}px;` +
      `padding:${cs.padding};background:${cs.backgroundColor};border-radius:${cs.borderRadius};` +
      `box-shadow:${cs.boxShadow};display:block;`;
    svg.replaceWith(wrapper);
    wrapper.appendChild(svg);
    svg.style.setProperty('width', '100%');
    svg.style.setProperty('height', 'auto');
    svg.style.setProperty('padding', '0');
    svg.style.setProperty('background', 'none');
    svg.style.setProperty('border-radius', '0');
    svg.style.setProperty('box-shadow', 'none');
    svg.style.setProperty('display', 'block');
  });
}

// 「同じ行番号が連続する区間」へグルーピングする純関数(テスト容易性のため、DOM の
// getClientRects 依存部分から切り離してある)。lineOfChar[i] は文字 i が属する行番号。
export function groupConsecutiveSegments(lineOfChar: number[]): { start: number; end: number }[] {
  if (lineOfChar.length === 0) return [];
  const out: { start: number; end: number }[] = [];
  let segStart = 0;
  for (let i = 1; i <= lineOfChar.length; i += 1) {
    if (i === lineOfChar.length || lineOfChar[i] !== lineOfChar[segStart]) {
      out.push({ start: segStart, end: i });
      segStart = i;
    }
  }
  return out;
}

// インラインの `code`/`mark`(==ハイライト==)が複数行に折り返すと、画面では
// box-decoration-break: clone(CSS)で行ごとに独立した背景・角丸が描かれるが、
// html2canvas-pro はこの CSS プロパティを解釈できず、全行をまたぐ外接矩形1枚の
// 背景を敷いてしまい文字に重なってしまう(layouts 等の複数行コード/ハイライトで発生)。
//
// 過去の実装は「行ごとに独立した同タグ要素へ分解してから html2canvas に渡す」方式
// (box-decoration-break の DOM ポリフィル)だったが、html2canvas-pro には
// 「同一親を持つインライン要素が改行をまたいで2つ以上に分かれる」DOM 形そのものに対する
// 別の重大な既知不具合があり(分解の仕方・タグ名・区切り文字の有無に関わらず発生する。
// 検証済み: overflow-wrap の値、display:inline-block化、別タグ化、ゼロ幅スペース/実スペースの
// 挿入のいずれでも回避できない)、対象要素の背景だけでなく先行するテキスト/strong/em ごと
// 消え、背景チップが段落全幅に間延びする形で描画が壊れる。DOM 構造を分解する限りこの不具合を
// 避けられないため、本関数は方針を変える: 元の要素(単一のタグ・単一のテキストノード)は
// 一切分解せず、背景だけを透明にし(`background: none`)、実測した行ごとのフラグメント矩形
// (`el.getClientRects()`。box-decoration-break: clone 込みでブラウザが計算した「行ごとに
// 独立した」矩形がそのまま得られる)に絶対配置の背景 div を敷く。これで:
//   - 文字そのものは元の単一要素のまま(html2canvas は「複数行に分かれた1個のテキスト」
//     という、素通りできる通常のケースしか扱わずに済む → 例の不具合を踏まない)。
//   - 背景の色・角丸・行ごとの独立(クローンと同じ見た目)は自前の div で正確に再現できる。
// フェンスコードブロック(<pre><code>)内の code は対象外(行範囲ハイライトは既に
// <div class="cl">ごとの独立要素で解決済み。background:none で背景も持たないため、
// このバグの対象にならない)。
export function splitWrappedInlineDecorations(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('code, mark').forEach((el) => {
    if (el.tagName === 'CODE' && el.closest('pre')) return;
    const rects = el.getClientRects();
    if (rects.length <= 1) return; // 折り返していなければ何もしない(背景はそのままでよい)
    const slide = el.closest<HTMLElement>('.slide');
    if (!slide) return;
    // .slide を明示的なスタッキングコンテキストにする(position は CSS で absolute 済み)。
    // これにより、これから敷く背景 div を z-index:-1 で「.slide 自身の背景の上・
    // 本文(z-index:auto の通常フロー)の下」に確実に沈められる
    // (position:absolute の子は既定では z-index:auto でも通常フロー内容より手前に
    // 描かれてしまうため、負の z-index による明示的な繰り下げが必要)。
    if (slide.style.zIndex === '') slide.style.zIndex = '0';
    const slideBox = slide.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const bg = cs.backgroundColor;
    const radius = cs.borderRadius;
    for (const r of Array.from(rects)) {
      const bgEl = document.createElement('div');
      bgEl.style.cssText =
        `position:absolute;left:${r.left - slideBox.left}px;top:${r.top - slideBox.top}px;` +
        `width:${r.width}px;height:${r.height}px;background:${bg};border-radius:${radius};` +
        `z-index:-1;pointer-events:none;`;
      slide.appendChild(bgEl);
    }
    el.style.background = 'none';
  });
}

// html2canvas-pro は、和文の閉じ約物(、/。等)の直後に開き約物(【/「/『/（等の全角括弧類)が
// 続くテキストノードを描く際、内部のUAX#14行分割実装の文字クラス隣接判定を誤り、開き約物
// 側の1文字だけを描画から欠落させる(文字幅は保持されたまま空白になる。word-break/line-break
// の値には無関係で、素の word-break: normal / line-break: normal でも再現する
// html2canvas-pro 自体のバグ。tpl-company p1 の副題「【技術】の力で、【暮らし】…」の
// 2つ目の「【」が消える不具合で確認・再現・切り分け済み)。
// 該当の文字境界にだけ U+2060(WORD JOINER: 幅ゼロ・前後での改行も禁止する不可視文字)を
// 差し込み、隣接する文字クラスの組を崩すことでこの欠落を回避する(見た目・折返し位置は
// 変わらない。画面側のDOM/CSSには一切触れず、書き出し用クローンのテキストノードだけに作用する)。
const CLOSING_PUNCT = '、。，．；：';
const OPENING_PUNCT = '「『【（〔〈《';
const BRACKET_ADJACENCY_RE = new RegExp(`([${CLOSING_PUNCT}])([${OPENING_PUNCT}])`, 'g');

export function fixCjkBracketDropBug(root: HTMLElement): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  for (const node of nodes) {
    const text = node.data;
    if (!BRACKET_ADJACENCY_RE.test(text)) continue;
    node.data = text.replace(BRACKET_ADJACENCY_RE, '$1⁠$2');
  }
}

async function renderSlideCanvas(
  deck: Deck,
  theme: Theme,
  index: number,
  html2canvas: Html2Canvas,
  W: number,
  H: number,
  overlay?: Overlay,
): Promise<HTMLCanvasElement> {
  const holder = document.createElement('div');
  holder.style.cssText = `position:fixed;left:-99999px;top:0;width:${W}px;height:${H}px;pointer-events:none;`;
  const root = document.createElement('div');
  root.style.cssText = `width:${W}px;height:${H}px;position:relative;container-type:size;overflow:hidden;`;
  // 画像枠の「ここに画像をドロップ」案内はエディタ専用のUI装飾。ラスタ書き出し(PDF/PPTX/PNG)
  // には焼き込まない(CSSが [data-exporting] を見て非表示にする。空枠自体は従来通り残す)。
  root.dataset.exporting = 'true';
  applyTheme(root, theme);
  for (const [k, v] of Object.entries(themeOverrides(deck.meta))) root.style.setProperty(k, v);
  const bg = theme.vars['--bg'] ?? '#ffffff';
  root.style.background = bg;
  // .deck-root は color: var(--fg) を持つが、この root は .deck-root クラスを付けない
  // (角丸・box-shadow等のUIクロムを書き出しに持ち込まないため)。そのため明示しないと
  // body { color: var(--ui-ink) } が継承され、本文色を持たない p/li 等の文字色が
  // アプリのUIインク色に化ける(夜テーマで白文字が暗色に沈む主因)。
  root.style.color = theme.vars['--fg'] ?? '#111';
  root.innerHTML = slideHtmlMapped(deck.slides[index]!, {
    meta: deck.meta,
    index,
    total: deck.slides.length,
    titles: deckTitles(deck.slides),
  });
  // コピーボタンはUI専用。html2canvas は @media print を効かせないため、ノードごと取り除いて
  // ラスタ書き出し(PDF/PPTX/PNG)に写り込まないようにする(タッチ端末では薄く可視のため)。
  root.querySelectorAll('.code-copy').forEach((b) => b.remove());
  // 自由配置・図形(overlay)も書き出しに反映する(スライドの安定IDで紐付け)。
  const slide = root.querySelector('.slide');
  if (overlay && slide) applyOverlay(slide, slideOverlay(overlay, deck.slides[index]?.id ?? ''));
  holder.appendChild(root);
  document.body.appendChild(holder);
  // 数式・図を描画してからラスタライズする(でないと書き出しに生の TeX / ソースが出る)。
  await typesetMath(root);
  await typesetMermaid(root);
  await typesetQr(root);
  // フォント(KaTeX の woff2 等)のロード完了と1フレームの反映を待つ。初回書き出しで
  // フォント未確定のまま fit 測定・ラスタライズが走ると、グリフ崩れや縮小率誤りが出る。
  await document.fonts.ready;
  await new Promise(requestAnimationFrame);
  // はみ出す本文は枠に収める(画面表示と同じ縮小をラスタ書き出しにも適用)。
  if (slide instanceof HTMLElement) fitSlideBody(slide);
  // 和文の閉じ約物+開き約物の隣接で1文字欠落する html2canvas-pro のバグ対策
  // (word-break/line-break の値には無関係。テキストノードへの処理なのでタイミングは
  // 問わないが、他のテキスト系対策と並べて置く)。
  fixCjkBracketDropBug(root);
  // 複数行に折り返した code/mark の背景が外接矩形1枚になる対策(html2canvas-pro は
  // box-decoration-break を解釈できないため、行ごとに独立した要素へ分解する)。
  // fitSlideBody 後(最終レイアウト確定後)・html2canvas 前に行う必要がある。
  splitWrappedInlineDecorations(root);
  // QRカードの画像ズレ対策(html2canvas-pro が svg 自身の padding を誤って扱う)。
  fixQrCardPadding(root);
  // grid レイアウトの列崩れ対策(cq単位/属性セレクタ由来の解決を確定値へ焼き込む)。
  freezeGridTemplates(root);
  // deco 背景の巨大楕円 radial-gradient 対策(html2canvas-pro のcanvas pattern位置ずれを回避)。
  if (slide instanceof HTMLElement && slide.dataset.deco) {
    bakeDecoGradients(slide, W, H);
    // glass 等、::before 疑似要素に background-image を持つ deco 用(パネルの光沢グラデ)。
    bakeDecoPseudoBackground(slide, '::before', W, H);
    bakeDecoPseudoBackground(slide, '::after', W, H);
  }
  try {
    return await html2canvas(root, {
      useCORS: true,
      scale: 2,
      width: W,
      height: H,
      windowWidth: W,
      windowHeight: H,
      backgroundColor: bg,
    });
  } finally {
    holder.remove();
  }
}

export interface ExportProgress {
  (done: number, total: number): void;
}

export async function exportPdf(
  deck: Deck,
  theme: Theme,
  onProgress?: ExportProgress,
  overlay?: Overlay,
): Promise<void> {
  if (deck.slides.length === 0) return;
  const { W, H } = dims(deck);
  const [h2c, jspdf] = await Promise.all([import('html2canvas-pro'), import('jspdf')]);
  const html2canvas = h2c.default as unknown as Html2Canvas;
  // 向きはデッキ比から導出(縦長デッキ対応)。px_scaling で PDF の物理寸法メタデータを
  // CSS px 基準(96dpi)に正す(無指定だと 72dpi 扱いになり寸法が 4/3 倍ずれる)。
  const orientation = pdfOrientation(W, H);
  const pdf = new jspdf.jsPDF({
    orientation,
    unit: 'px',
    format: [W, H],
    hotfixes: ['px_scaling'],
  });
  for (let i = 0; i < deck.slides.length; i += 1) {
    const canvas = await renderSlideCanvas(deck, theme, i, html2canvas, W, H, overlay);
    if (i > 0) pdf.addPage([W, H], orientation);
    // QR を含むスライドだけ PNG(可逆)で埋め込む(モジュール境界のJPEGノイズでスキャン
    // 不能になるのを防ぐ)。他のスライドは従来通り JPEG で容量を抑える。
    if (slideNeedsLosslessImage(deck.slides[i]!)) {
      pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, W, H);
    } else {
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0, W, H);
    }
    onProgress?.(i + 1, deck.slides.length);
  }
  pdf.save(`${deckFilename(deck.meta)}.pdf`);
}

// 現在のスライド1枚をPNGのdataURLにして返す。保存はUI側に任せる。
export async function renderSlidePng(
  deck: Deck,
  theme: Theme,
  index: number,
  overlay?: Overlay,
): Promise<string> {
  const slide = deck.slides[index];
  if (!slide) throw new Error('スライドがありません');
  const { W, H } = dims(deck);
  const h2c = await import('html2canvas-pro');
  const html2canvas = h2c.default as unknown as Html2Canvas;
  const canvas = await renderSlideCanvas(deck, theme, index, html2canvas, W, H, overlay);
  return canvas.toDataURL('image/png');
}

// ── 単体HTML書き出し(サーバー不要で配布できる1ファイル) ──
// アプリの全CSS + テーマ変数 + 描画済みスライド + 最小ビューアJS を1つの .html に詰める。
// 画像/数式は埋め込み済みなら同梱され、オフラインでも矢印キー/クリックでめくれる。

// ビューア固有のCSS。アプリCSSの後に置いて、配布用の全画面表示・1枚ずつ表示へ上書きする。
const VIEWER_CSS = `*{box-sizing:border-box}
html,body{margin:0;height:100%;background:#0a0a0a;overflow:hidden}
body{display:grid;place-items:center}
.deck-root{width:min(100vw,calc(100vh*var(--deck-ar-num,1.7778)));max-width:none!important;height:auto;margin:0!important;border-radius:0!important;box-shadow:none!important}
.stage>.slide{display:none!important}
.stage>.slide.active{display:flex!important}
.code-copy{display:none!important}
.maku-hint{position:fixed;left:0;right:0;bottom:8px;text-align:center;color:#888;font:12px/1.4 system-ui,sans-serif;opacity:.45;pointer-events:none}
@media print{html,body{height:auto;overflow:visible;background:#fff}body{display:block}.deck-root{width:100%}.stage>.slide{display:flex!important;position:relative;page-break-after:always}.maku-hint{display:none}}`;

// 配布物に埋め込む最小ビューア。1枚ずつ表示し、←/→/Space/クリック/Home/End/F・#番号で操作する。
const VIEWER_JS = `(function(){var w=[].slice.call(document.querySelectorAll('.stage>.slide')),i=0;
function show(n){i=Math.max(0,Math.min(w.length-1,n));w.forEach(function(s,k){s.classList.toggle('active',k===i)});if(location.hash!=='#'+(i+1))history.replaceState(null,'','#'+(i+1))}
addEventListener('keydown',function(e){if(e.key==='ArrowRight'||e.key===' '||e.key==='PageDown'){show(i+1);e.preventDefault()}else if(e.key==='ArrowLeft'||e.key==='PageUp'){show(i-1)}else if(e.key==='Home'){show(0)}else if(e.key==='End'){show(w.length-1)}else if(e.key==='f'||e.key==='F'){var d=document;if(!d.fullscreenElement){(d.documentElement.requestFullscreen||function(){})()}else{(d.exitFullscreen||function(){}).call(d)}}});
addEventListener('click',function(e){if(e.target.closest('a'))return;show(i+1)});
var m=(location.hash||'').match(/\\d+/);show(m?+m[0]-1:0)})();`;

// Uint8Array を base64 へ(大きいフォントでもスタックを溢れさせないよう分割して変換)。
function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

// CSS 中の woff2 フォント url() を data: URI に焼き込む(数式=KaTeX を含むときだけ実際に走る)。
// KaTeX の @font-face は woff2/woff/ttf を持つが、現代ブラウザは woff2 を優先するため
// woff2 だけ埋め込めば、配布された単体HTMLでもオフラインで数式グリフが正しく出る。
async function inlineFontFiles(css: string): Promise<string> {
  const re = /url\(\s*(['"]?)([^'"()]+)\1\s*\)/gi;
  const urls = new Set<string>();
  for (let m = re.exec(css); m; m = re.exec(css)) {
    if (/\.woff2(\?|$)/i.test(m[2]!)) urls.add(m[2]!);
  }
  if (urls.size === 0) return css;
  const map = new Map<string, string>();
  await Promise.all(
    [...urls].map(async (u) => {
      try {
        const res = await fetch(u);
        if (!res.ok) return;
        const buf = new Uint8Array(await res.arrayBuffer());
        map.set(u, `data:font/woff2;base64,${bytesToBase64(buf)}`);
      } catch {
        /* 取得不可(オフライン書き出し等)なら元の url を残す */
      }
    }),
  );
  return css.replace(re, (whole: string, _q: string, url: string) => {
    const data = map.get(url);
    return data ? `url(${data})` : whole;
  });
}

// アプリが読み込んでいる全スタイルシートの本文を集める(同一オリジンのみ。失敗分は黙ってスキップ)。
function collectAppCss(): string {
  let out = '';
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList | null = null;
    try {
      rules = sheet.cssRules;
    } catch {
      rules = null; // クロスオリジン等で読めないシートは飛ばす
    }
    if (rules) for (const r of Array.from(rules)) out += r.cssText + '\n';
  }
  return out;
}

// 配布用 HTML 文書を組み立てる(純粋関数=テスト可能)。bodyHtml は描画済みの .deck-root。
export function buildStandaloneHtml(opts: { title: string; appCss: string; bodyHtml: string }): string {
  const title = escapeHtml(opts.title || 'slides');
  return (
    `<!doctype html>\n<html lang="ja">\n<head>\n` +
    `<meta charset="utf-8">\n` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">\n` +
    `<title>${title}</title>\n` +
    `<style>\n${opts.appCss}\n${VIEWER_CSS}\n</style>\n` +
    `</head>\n<body>\n${opts.bodyHtml}\n` +
    `<div class="maku-hint">← / → ・クリックでめくる ・F で全画面</div>\n` +
    `<script>${VIEWER_JS}</script>\n</body>\n</html>\n`
  );
}

// 現在のデッキを単体HTML文字列にする。数式・自由配置(overlay)も埋め込んで配布できる形にする。
export async function exportHtml(deck: Deck, theme: Theme, overlay?: Overlay): Promise<string> {
  const { w, h } = deckRatio(deck.meta);
  const { W, H } = dims(deck);
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;left:-99999px;top:0;';
  const deckRoot = document.createElement('div');
  deckRoot.className = 'deck-root';
  // 画像枠の「ここに画像をドロップ」案内はエディタ専用のUI装飾。単体HTML書き出しには
  // 焼き込まない(CSSが [data-exporting] を見て非表示にする。空枠自体は従来通り残す)。
  deckRoot.dataset.exporting = 'true';
  applyTheme(deckRoot, theme);
  for (const [k, v] of Object.entries(themeOverrides(deck.meta))) deckRoot.style.setProperty(k, v);
  deckRoot.style.setProperty('--deck-ar', `${w} / ${h}`);
  deckRoot.style.setProperty('--deck-ar-num', String(w / h));
  // 計測用に実寸を与える(はみ出し縮小の判定に必要)。焼き込み前に外すのでビューア表示には残さない。
  deckRoot.style.width = `${W}px`;
  deckRoot.style.height = `${H}px`;
  const stage = document.createElement('div');
  stage.className = 'stage';
  const titles = deckTitles(deck.slides);
  stage.innerHTML = deck.slides
    .map((s, i) =>
      slideHtml(s, { meta: deck.meta, index: i, total: deck.slides.length, titles }),
    )
    .join('');
  deckRoot.appendChild(stage);
  holder.appendChild(deckRoot);
  document.body.appendChild(holder);
  try {
    // 数式・図を描画して焼き込む(KaTeX の CSS もこの後 collectAppCss で拾われる。Mermaid は SVG)。
    await typesetMath(stage);
    await typesetMermaid(stage);
    await typesetQr(stage);
    // 自由配置(テキスト/図形/画像)をスライドの安定IDで焼き込む。
    const slideEls = stage.querySelectorAll<HTMLElement>('.slide');
    if (overlay) {
      slideEls.forEach((el, i) => applyOverlay(el, slideOverlay(overlay, deck.slides[i]?.id ?? '')));
    }
    // 先頭スライドを表示状態にしておく(ビューアJSが無効でも1枚は見える)。
    slideEls[0]?.classList.add('active');
    // 配布物にはコピーボタンの実体を残さない(ビューアJSが無く機能しないため。CSSでも保険)。
    deckRoot.querySelectorAll('.code-copy').forEach((b) => b.remove());
    // フォント確定と1フレームの反映を待ってから測定する(初回書き出しの縮小率誤りを防ぐ)。
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    // はみ出す本文は枠に収める(縮小率はサイズ非依存なのでビューアの表示サイズでも有効)。
    slideEls.forEach((el) => fitSlideBody(el));
    // 計測用の実寸インラインは外す(ビューア側の応答的サイズ調整を妨げないため)。
    deckRoot.style.width = '';
    deckRoot.style.height = '';
    const bodyHtml = deckRoot.outerHTML;
    // 数式フォント(KaTeX woff2)を焼き込み、配布先・オフラインでもグリフが崩れないようにする。
    const appCss = await inlineFontFiles(collectAppCss());
    return buildStandaloneHtml({ title: deck.meta.title ?? '', appCss, bodyHtml });
  } finally {
    holder.remove();
  }
}

export async function exportPptx(
  deck: Deck,
  theme: Theme,
  onProgress?: ExportProgress,
  overlay?: Overlay,
): Promise<void> {
  if (deck.slides.length === 0) return;
  const { W, H } = dims(deck);
  const [h2c, pptxMod] = await Promise.all([import('html2canvas-pro'), import('pptxgenjs')]);
  const html2canvas = h2c.default as unknown as Html2Canvas;
  const PptxGenJS = pptxMod.default;
  const pres = new PptxGenJS();
  // スライド比に合わせて PPTX のページ寸法(インチ)も決める(幅 13.333in 基準)。
  const inW = 13.333;
  const inH = Math.round((inW * H) / W * 1000) / 1000;
  pres.defineLayout({ name: 'MAKU', width: inW, height: inH });
  pres.layout = 'MAKU';
  pres.author = 'maku';
  if (deck.meta.title) pres.title = deck.meta.title;
  for (let i = 0; i < deck.slides.length; i += 1) {
    const canvas = await renderSlideCanvas(deck, theme, i, html2canvas, W, H, overlay);
    const slide = pres.addSlide();
    // 背景は必ず不透過で塗られるため透過は不要。JPEG(PDFと同品質)で容量を大幅に抑える
    // (PNG だと数十枚デッキの .pptx が数十MBに膨張し、Googleスライド取込も遅くなる)。
    // ただし QR を含むスライドだけは PNG(可逆)にする(モジュール境界のJPEGノイズで
    // スキャン不能になるのを防ぐ。他のスライドの容量には影響しない)。
    const imgData = slideNeedsLosslessImage(deck.slides[i]!)
      ? canvas.toDataURL('image/png')
      : canvas.toDataURL('image/jpeg', 0.94);
    slide.addImage({ data: imgData, x: 0, y: 0, w: '100%', h: '100%' });
    const notes = deck.slides[i]!.notes;
    if (notes) slide.addNotes(notes);
    onProgress?.(i + 1, deck.slides.length);
  }
  await pres.writeFile({ fileName: `${deckFilename(deck.meta)}.pptx` });
}
