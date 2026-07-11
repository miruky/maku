// エクスポート検証ハーネス。
// ライブ表示(アプリの .stage)を「真値」としてスクリーンショットし、
// PDF / PPTX / PNG / 単体HTML / 印刷 の各書き出しを画像化して突き合わせる素材を集める。
// 差分判定そのものは scripts/diff-report.mjs が行う(このスクリプトは素材と構造レポートまで)。
//
// 前提:
//   1) dev サーバーを起動しておく:  npm run dev -- --port 5199
//   2) Playwright 1.61 が npx キャッシュにあること(無ければ: npx -y playwright@1.61 install chromium)
//      ※ package.json には依存を追加しない方針。import は npx キャッシュから解決する。
//   3) poppler (pdftoppm / pdfinfo) と unzip が PATH にあること(macOS: brew install poppler)
//
// 使い方(例):
//   node scripts/verify-export.mjs                                  # スモーク: elements × ai-hiru-mincho × 16:9
//   node scripts/verify-export.mjs --fixtures layouts,elements,overlay --themes ai-hiru-mincho,sumi-yoru-gothic
//   node scripts/verify-export.mjs --base http://localhost:5199 --size 16:9
//
// 出力: export-audit/<fixture>-<theme>-<size>/
//   truth-NN.png    … ライブ表示の各スライド(最終ステップまで送った状態)
//   pdf-NN.png      … PDF を pdftoppm でページ画像化したもの
//   pptx-NN.png     … PPTX の ppt/media/ に埋め込まれたスライド画像そのもの
//   html-NN.png     … 単体HTMLを file:// + 外部リクエスト全遮断で開いた各ページ
//   print-NN.png    … 印刷経路(page.pdf)のページ画像
//   pngexport-01.png … 「現在のスライドを画像で保存」(スライド1)
//   report.json     … 構造検査(ページ数・寸法・PPTX解体結果・自己完結性・エラー)

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_ROOT = path.join(ROOT, 'export-audit');

// ── CLI 引数 ──
const args = process.argv.slice(2);
function argOf(name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const BASE = argOf('base', 'http://localhost:5199');
// 指定ポートに「maku ではない別アプリ」が居ると、待機タイムアウトだけが残り原因が分かりにくい。
// 先頭で HTML タイトルを検証して即死させる(ポート取り違え事故の再発防止)。
{
  const html = await fetch(BASE).then((r) => r.text()).catch((e) => {
    console.error(`BASE ${BASE} に接続できません: ${e.message}`);
    process.exit(1);
  });
  if (!/<title>maku\b/.test(html)) {
    console.error(`BASE ${BASE} は maku を配信していません(別アプリのサーバー?)。--base で正しいURLを指定してください。`);
    process.exit(1);
  }
}
const SIZE = argOf('size', '16:9');
const FIXTURES = argOf('fixtures', 'elements').split(',').map((s) => s.trim()).filter(Boolean);
const THEMES = argOf('themes', 'ai-hiru-mincho').split(',').map((s) => s.trim()).filter(Boolean);

// ── Playwright を npx キャッシュから解決(package.json を汚さない)──
async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    /* npx キャッシュへフォールバック */
  }
  const npxRoot = path.join(os.homedir(), '.npm', '_npx');
  const candidates = [];
  if (fs.existsSync(npxRoot)) {
    for (const dir of fs.readdirSync(npxRoot)) {
      const pkg = path.join(npxRoot, dir, 'node_modules', 'playwright');
      if (fs.existsSync(path.join(pkg, 'package.json'))) candidates.push(pkg);
    }
  }
  if (candidates.length === 0) {
    throw new Error(
      'playwright が見つかりません。`npx -y playwright@1.61 install chromium` を一度実行してください(npx キャッシュから import します)。',
    );
  }
  return await import(pathToFileURL(path.join(candidates[0], 'index.mjs')).href);
}

// ── 小さな縞PNG(オーバーレイの画像図形シード用)──
const crc32 = zlib.crc32 ?? ((buf) => {
  let c; const t = [];
  for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  let r = 0xffffffff;
  for (const b of buf) r = t[(r ^ b) & 0xff] ^ (r >>> 8);
  return (r ^ 0xffffffff) >>> 0;
});
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}
function stripedPngDataUri(w, h, rgb, rgb2) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) {
      const c = ((x + y) >> 3) % 2 === 0 ? rgb : rgb2;
      row[1 + x * 3] = c[0]; row[2 + x * 3] = c[1]; row[3 + x * 3] = c[2];
    }
    rows.push(row);
  }
  const idat = zlib.deflateSync(Buffer.concat(rows), { level: 9 });
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

// overlay.md の <!-- id: ovN --> に対応するシード(src/overlay.ts の Shape 型に一致させる)。
const OVERLAY_SEED = {
  ov1: {
    shapes: [
      { id: 'sh-rect', kind: 'rect', x: 60, y: 12, w: 30, h: 20 },
      { id: 'sh-ellipse', kind: 'ellipse', x: 8, y: 58, w: 18, h: 26 },
      { id: 'sh-arrow', kind: 'arrow', x: 30, y: 66, w: 40, h: 10 },
    ],
  },
  ov2: {
    shapes: [
      { id: 'sh-line', kind: 'line', x: 8, y: 84, w: 60, h: 5 },
      { id: 'sh-text', kind: 'text', x: 56, y: 56, w: 38, h: 24, text: '注釈テキスト\n2行目の注釈' },
    ],
  },
  ov3: {
    shapes: [
      { id: 'sh-image', kind: 'image', x: 6, y: 46, w: 26, h: 34, src: stripedPngDataUri(48, 32, [155, 89, 182], [231, 76, 60]), alt: '縞画像' },
      { id: 'sh-tri', kind: 'triangle', x: 72, y: 52, w: 20, h: 28 },
    ],
  },
};

const pad2 = (n) => String(n).padStart(2, '0');

function sh(cmd, argv, opts = {}) {
  return execFileSync(cmd, argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
}

// pdftoppm の出力(桁数がページ数依存)を `<prefix>-NN.png` の2桁連番へ揃える。
function rasterizePdf(pdfPath, dir, prefix) {
  const tmpPrefix = path.join(dir, `_${prefix}tmp`);
  sh('pdftoppm', ['-png', '-r', '96', pdfPath, tmpPrefix]);
  const pages = fs.readdirSync(dir)
    .filter((f) => f.startsWith(`_${prefix}tmp-`) && f.endsWith('.png'))
    .sort((a, b) => Number(a.match(/-(\d+)\.png$/)[1]) - Number(b.match(/-(\d+)\.png$/)[1]));
  pages.forEach((f, i) => {
    fs.renameSync(path.join(dir, f), path.join(dir, `${prefix}-${pad2(i + 1)}.png`));
  });
  return pages.length;
}

function pdfInfo(pdfPath) {
  const txt = sh('pdfinfo', [pdfPath]);
  return {
    pages: Number((txt.match(/^Pages:\s+(\d+)/m) ?? [])[1] ?? NaN),
    pageSize: ((txt.match(/^Page size:\s+(.+)$/m) ?? [])[1] ?? '').trim(),
  };
}

// PPTX を解体して構造を検査する(寸法・枚数・画像配置・ノート・埋め込み画像の取り出し)。
function inspectPptx(pptxPath, dir) {
  const exDir = path.join(dir, 'pptx');
  fs.rmSync(exDir, { recursive: true, force: true });
  sh('unzip', ['-oq', pptxPath, '-d', exDir]);
  const read = (rel) => fs.readFileSync(path.join(exDir, rel), 'utf8');
  const result = { sldSz: null, slideCount: 0, slides: [] };
  const pres = read('ppt/presentation.xml');
  const sz = pres.match(/<p:sldSz[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
  if (sz) result.sldSz = { cx: Number(sz[1]), cy: Number(sz[2]) };
  const slideFiles = fs.readdirSync(path.join(exDir, 'ppt', 'slides'))
    .filter((f) => /^slide\d+\.xml$/.test(f))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  result.slideCount = slideFiles.length;
  for (const f of slideFiles) {
    const n = Number(f.match(/\d+/)[0]);
    const xml = read(`ppt/slides/${f}`);
    const rels = read(`ppt/slides/_rels/${f}.rels`);
    const entry = { n, media: null, off: null, ext: null, notes: null };
    // 画像配置(全面貼付なら off=0,0 / ext=ページ寸)。スライドルート grpSpPr の xfrm(0,0/0,0)を
    // 拾わないよう、<p:pic> ブロック内に限定して読む。
    const picXml = (xml.match(/<p:pic[\s>][\s\S]*?<\/p:pic>/) ?? [xml])[0];
    const off = picXml.match(/<a:off\s+x="(-?\d+)"\s+y="(-?\d+)"/);
    const ext = picXml.match(/<a:ext\s+cx="(\d+)"\s+cy="(\d+)"/);
    if (off) entry.off = { x: Number(off[1]), y: Number(off[2]) };
    if (ext) entry.ext = { cx: Number(ext[1]), cy: Number(ext[2]) };
    // スライド → 埋め込み画像(ppt/media/)。これが書き出しの見た目そのもの。
    const img = rels.match(/Type="[^"]*\/image"\s+Target="\.\.\/(media\/[^"]+)"/) ??
      rels.match(/Target="\.\.\/(media\/[^"]+)"[^>]*Type="[^"]*\/image"/);
    if (img) {
      entry.media = `ppt/${img[1]}`;
      const src = path.join(exDir, 'ppt', img[1].replace(/^media\//, 'media/'));
      const out = path.join(dir, `pptx-${pad2(n)}.png`);
      // 埋め込みが JPEG のことがある(PPTX容量対策)。diff-report は PNG 専用なので
      // macOS 標準の sips で PNG へ正規化してから置く(PNG ならそのままコピー)。
      const head = fs.readFileSync(src).readUInt32BE(0);
      if (head === 0x89504e47) {
        fs.copyFileSync(src, out);
      } else {
        execFileSync('sips', ['-s', 'format', 'png', src, '--out', out], { stdio: 'pipe' });
      }
    }
    // ノート(notesSlide)の有無と本文
    const notesRel = rels.match(/Target="\.\.\/(notesSlides\/[^"]+)"/);
    if (notesRel) {
      try {
        const nx = read(`ppt/${notesRel[1]}`);
        const texts = [...nx.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]);
        // pptxgenjs はノート末尾にスライド番号だけの t を足すことがあるので生のまま結合して記録
        entry.notes = texts.join('\n');
      } catch {
        entry.notes = '(notesSlide 読み取り失敗)';
      }
    }
    result.slides.push(entry);
  }
  return result;
}

// スライド面の描画待ち: 未描画の数式/mermaid/QR が #stage に残っておらず、フォントの
// 読み込みが落ち着いていること。KaTeX の @font-face は数式の初回描画時に遅延追加されるため、
// document.fonts.ready だけでは足りない(追加前に resolve 済み)。fonts.status も見る。
async function settleStage(page) {
  await page.waitForFunction(() => {
    const st = document.getElementById('stage');
    if (!st) return false;
    return (
      st.querySelectorAll('[data-tex]:not([data-tex-done])').length === 0 &&
      st.querySelectorAll('.mermaid-block:not([data-mermaid-done])').length === 0 &&
      st.querySelectorAll('.qr-block:not([data-qr-done])').length === 0
    );
  }, undefined, { timeout: 30000 });
  await page.waitForFunction(
    () => document.fonts.status === 'loaded' && [...document.fonts].every((f) => f.status !== 'loading'),
    undefined, { timeout: 30000 },
  );
  await page.waitForTimeout(250); // refit・レイアウト確定の残り
}

async function runOne(pw, browser, fixture, theme, size) {
  const runName = `${fixture}-${theme}-${size.replace(/[:/]/g, 'x')}`;
  const dir = path.join(OUT_ROOT, runName);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  const report = {
    run: runName, fixture, theme, size, base: BASE,
    startedAt: new Date().toISOString(),
    slides: {}, artifacts: {}, pdfinfo: null, printPdfInfo: null,
    pptx: null, html: { abortedRequests: [], pages: 0 },
    consoleErrors: [], warnings: [], errors: [],
  };

  let md = fs.readFileSync(path.join(ROOT, 'scripts', 'fixtures', `${fixture}.md`), 'utf8');
  md = md.replace(/^size:.*$/m, `size: ${size}`);
  const overlaySeed = fixture === 'overlay' ? OVERLAY_SEED : {};

  // 縦1000px級の viewport だと deck-root は max-width: calc((100vh - 200px) * AR) で
  // 中途半端な実寸(例 1422px)になり、書き出し(1280px 基準)とのフォントヒンティング差が
  // 偽差分(文字部で2〜5%)を生む。vh=920 → (920-200)*16/9 = 1280 となるように合わせ、
  // 真値スクショをエクスポート実寸と同じ 1280×720 で撮る。
  const { w: arW, h: arH } = (() => {
    const m = size.match(/^(\d+(?:\.\d+)?)[:x/](\d+(?:\.\d+)?)$/);
    return m ? { w: Number(m[1]), h: Number(m[2]) } : { w: 16, h: 9 };
  })();
  const vpH = Math.round(200 + 1280 * (arH / arW));
  const ctx = await browser.newContext({
    acceptDownloads: true,
    viewport: { width: 1450, height: vpH },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce', // 遷移・入場アニメを実質即時にしてスクショを安定させる(最終状態は不変)
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => report.consoleErrors.push(String(e)));
  await page.addInitScript(({ md, theme, overlay }) => {
    localStorage.setItem('maku.md', md);
    localStorage.setItem('maku.theme', theme);
    localStorage.setItem('maku.liveedit', 'off'); // 編集モードだと fit が解除され書き出しと一致しない
    localStorage.setItem('maku.overlay2', JSON.stringify(overlay));
    window.__printCount = 0;
    window.print = () => { window.__printCount += 1; }; // 印刷ダイアログでブロックさせない
  }, { md, theme, overlay: overlaySeed });

  try {
    await page.goto(`${BASE}/#1`, { waitUntil: 'load' });
    await page.waitForSelector('#stage .slide', { timeout: 20000 });
    // 編集パネルが開いていたら閉じる(スライド面を大きく撮る)
    await page.evaluate(() => {
      const ed = document.getElementById('editor');
      if (ed && !ed.hidden) document.getElementById('edit')?.click();
    });
    // 真値スクショにアプリのUI(進捗バー・カウンタ・角丸・リング影)が写り込むと
    // 全形式に一律の系統誤差(2〜6%)が乗るため、撮影中だけ消す。書き出し画には元々写らない。
    // #toast-wrap も同様(pdf/pptx/png/html を連続ダウンロードした直後に print を撮ると、
    // 「書き出しました」トーストが消える前の2.9秒以内に重なって写り込み、overlay 図形の
    // 位置ズレと見間違う偽陽性の主因になっていた。実際の座標は truth と一致している)。
    await page.addStyleTag({
      content:
        '.deck-foot,.nav,#toast-wrap{display:none!important}.deck-root{border-radius:0!important;box-shadow:none!important}',
    });
    await settleStage(page);
    // 初回スライドの fit はフォント/数式ロード前の測定値が残ることがある(スライド2以降は
    // ナビゲーション時に再計算される)。Home で再レンダリングさせ、確定後の寸法で fit し直す。
    await page.keyboard.press('Home');
    await page.waitForTimeout(200);
    await settleStage(page);

    // 可視スライド数はカウンタ表示(現在 / 総数)から取る
    const counterText = (await page.locator('#counter').textContent()) ?? '';
    const n = Number((counterText.match(/\/\s*(\d+)/) ?? [])[1] ?? 0);
    if (!n) throw new Error(`スライド数を #counter から読めませんでした: "${counterText}"`);
    report.slides.visible = n;

    // ── 1) 真値: 各スライドを最終ステップまで送って #stage を撮る ──
    for (let i = 1; i <= n; i += 1) {
      await page.waitForFunction(
        (i) => (document.getElementById('counter')?.textContent ?? '').trim().startsWith(`${i} /`),
        i, { timeout: 10000 },
      );
      await settleStage(page);
      // 段階表示: 隠れたフラグメントが残っている間だけ→キー(押し過ぎると次スライドへ行くため)
      for (let guard = 0; guard < 60; guard += 1) {
        const hidden = await page.locator('#stage .frag-hidden').count();
        if (hidden === 0) break;
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(60);
      }
      await page.waitForTimeout(150);
      // 要素スクショだと小数境界で 1px 余り(1280×721 等)になり、グリッド整列がずれて
      // 偽差分の床が上がる。矩形を整数に丸めた clip で正確な実寸(1280×720)を撮る。
      {
        const box = await page.locator('#stage').boundingBox();
        await page.screenshot({
          path: path.join(dir, `truth-${pad2(i)}.png`),
          clip: {
            x: Math.ceil(box.x), y: Math.ceil(box.y),
            width: Math.floor(box.width), height: Math.floor(box.height),
          },
        });
      }
      if (i < n) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(120);
      }
    }

    // PNG 書き出しは「現在のスライド」なので、先頭へ戻して確定的にする
    await page.keyboard.press('Home');
    await page.waitForFunction(() => (document.getElementById('counter')?.textContent ?? '').trim().startsWith('1 /'));

    // ── 2) 各形式のダウンロード捕捉 ──
    // 書き出しが例外で失敗するとダウンロードは発生しない(それ自体が監査の検出対象)。
    // busy モーダルの終了まで待ち、そこから短い猶予でダウンロードが来なければ「失敗」と記録して先へ進む。
    async function dl(kind, saveName = null, timeout = 300000) {
      const downloadP = page.waitForEvent('download', { timeout }).catch(() => null);
      await page.evaluate((k) => {
        const menu = document.getElementById('export-menu');
        menu.hidden = false;
        menu.querySelector(`[data-export="${k}"]`).click();
      }, kind);
      await page.waitForFunction(() => document.getElementById('busy')?.hidden === true, undefined, { timeout });
      const d = await Promise.race([
        downloadP,
        new Promise((res) => setTimeout(() => res(null), 5000)),
      ]);
      if (!d) {
        report.warnings.push(`${kind}: ダウンロードが発生しませんでした(書き出し例外の可能性。consoleErrors 参照)`);
        return null;
      }
      const p = path.join(dir, saveName ?? d.suggestedFilename());
      await d.saveAs(p);
      return p;
    }

    const pdfPath = await dl('pdf');
    if (pdfPath) report.artifacts.pdf = path.basename(pdfPath);
    const pptxPath = await dl('pptx');
    if (pptxPath) report.artifacts.pptx = path.basename(pptxPath);
    const pngPath = await dl('png', 'pngexport-01.png');
    if (pngPath) report.artifacts.png = path.basename(pngPath);
    const htmlPath = await dl('html');
    if (htmlPath) report.artifacts.html = path.basename(htmlPath);

    // ── 3) PDF → ページ画像 + 構造 ──
    if (pdfPath) {
      report.pdfinfo = pdfInfo(pdfPath);
      report.pdfinfo.rasterPages = rasterizePdf(pdfPath, dir, 'pdf');
    }

    // ── 4) PPTX → 解体・検査・埋め込み画像の取り出し ──
    if (pptxPath) report.pptx = inspectPptx(pptxPath, dir);

    // ── 5) 単体HTML → file:// + 外部リクエスト全遮断で全ページ撮影 ──
    if (htmlPath) {
      // ビューアは deck-root: width=min(100vw, 100vh*AR) なので、viewport をデッキ実寸(1280基準)
      // ぴったりにすると真値と同一ラスタサイズになり、スケール差ノイズが消える。
      const vctx = await browser.newContext({
        viewport: { width: 1280, height: Math.round((1280 * arH) / arW) },
        deviceScaleFactor: 1,
        reducedMotion: 'reduce',
      });
      const vp = await vctx.newPage();
      await vp.route('**', (r) => {
        const u = r.request().url();
        if (u.startsWith('file://') || u.startsWith('data:') || u.startsWith('about:')) return r.continue();
        report.html.abortedRequests.push(u);
        return r.abort();
      });
      await vp.goto(`${pathToFileURL(htmlPath).href}#1`);
      await vp.waitForSelector('.stage > .slide.active', { timeout: 15000 });
      // ビューアの操作ヒント(.maku-hint)は fixed でスライド下端に重なるため撮影中は消す
      await vp.addStyleTag({ content: '.maku-hint{display:none!important}' });
      await vp.waitForFunction(
        () => document.fonts.status === 'loaded' && [...document.fonts].every((f) => f.status !== 'loading'),
        undefined, { timeout: 30000 },
      );
      await vp.waitForTimeout(300);
      for (let i = 1; i <= n; i += 1) {
        const box = await vp.locator('.stage').boundingBox();
        await vp.screenshot({
          path: path.join(dir, `html-${pad2(i)}.png`),
          clip: {
            x: Math.ceil(box.x), y: Math.ceil(box.y),
            width: Math.floor(box.width), height: Math.floor(box.height),
          },
        });
        if (i < n) {
          await vp.keyboard.press('ArrowRight');
          await vp.waitForTimeout(80);
        }
      }
      report.html.pages = n;
      // 遮断済みでも hash が n を超えないか(=隠しスライドが混ざっていないか)を確認
      report.html.finalHash = await vp.evaluate(() => location.hash);
      await vctx.close();
    }

    // ── 6) 印刷 → window.print 無効化済みなので page.pdf で印刷CSSを固める ──
    {
      await page.evaluate(() => {
        const menu = document.getElementById('export-menu');
        menu.hidden = false;
        menu.querySelector('[data-export="print"]').click();
      });
      await page.waitForFunction(() => window.__printCount > 0, undefined, { timeout: 120000 });
      const printPdf = path.join(dir, 'print.pdf');
      // printBackground は既定(false)のまま: ブラウザ既定の「背景を印刷しない」を再現し、
      // print-color-adjust: exact の欠落(既知バグ)を検出できるようにする。
      await page.pdf({ path: printPdf, preferCSSPageSize: true });
      report.artifacts.printPdf = 'print.pdf';
      report.printPdfInfo = pdfInfo(printPdf);
      report.printPdfInfo.rasterPages = rasterizePdf(printPdf, dir, 'print');
    }
  } catch (err) {
    report.errors.push(String(err && err.stack ? err.stack : err));
    console.error(`[${runName}] ERROR:`, err);
  } finally {
    await ctx.close();
    report.durationMs = Date.now() - t0;
    fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
    console.log(`[${runName}] done in ${Math.round(report.durationMs / 1000)}s (errors: ${report.errors.length}, consoleErrors: ${report.consoleErrors.length})`);
  }
  return report;
}

// ── メイン ──
const pw = await loadPlaywright();
const browser = await pw.chromium.launch();
const summaries = [];
try {
  for (const fixture of FIXTURES) {
    for (const theme of THEMES) {
      const r = await runOne(pw, browser, fixture, theme, SIZE);
      summaries.push({ run: r.run, errors: r.errors.length, consoleErrors: r.consoleErrors.length, slides: r.slides.visible ?? 0 });
    }
  }
} finally {
  await browser.close();
}
console.log('\n== summary ==');
for (const s of summaries) console.log(`${s.run}: slides=${s.slides} errors=${s.errors} consoleErrors=${s.consoleErrors}`);
