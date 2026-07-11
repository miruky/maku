// 真値(truth-NN.png)と各書き出し形式の画像を突き合わせ、PASS/FAIL を判定する。
// 外部依存ゼロ: PNG のデコードは Node 標準の zlib で自前実装(8bit / RGB・RGBA・gray・palette、
// 非インターレースのみ — Chromium スクショ・pdftoppm・canvas 由来 PNG はすべてこの範囲)。
//
// 判定方法:
//   1) 双方を共通グリッド(幅480px、高さは真値の縦横比)へボックス平均で縮小(解像度・AAノイズの正規化)
//   2) セルごとに RGB 最大チャネル差を取り、>5%(≈13/255)を「差分セル」とする(fuzz)
//   3) 差分セル率 > 1.5% を FAIL とする
//   縦横比が 2% 以上ずれている場合は別途 aspectMismatch として記録(印刷経路の用紙比バグ検出)。
//
// 使い方:
//   node scripts/diff-report.mjs                 # export-audit/ 直下の全ランを対象
//   node scripts/diff-report.mjs elements-ai-hiru-mincho-16x9   # 特定ランのみ
//
// 出力: 各ランの diff.json と、export-audit/diff.md(全ラン集約・人間可読)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_ROOT = path.join(ROOT, 'export-audit');

const FUZZ = Math.round(255 * 0.05); // ≈13
const FAIL_RATE = 0.015; // 1.5%
// グリッドは粗め(240)にする: 解像度の違う2枚(真値1424px幅 vs 成果物1280〜1600px幅)を
// 突き合わせるため、細かいグリッドだと文字のサブピクセルずれだけで 2〜5% の偽差分が出る。
// 6px 相当のボックス平均なら AA ジッタは消え、色帯の欠落(面で効く実バグ)は検出できる。
const GRID_W = 240;

// ── PNG デコード(必要最小限)──
function decodePng(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error(`PNGではありません: ${file}`);
  let pos = 8;
  let ihdr = null;
  const idat = [];
  let plte = null;
  let trns = null;
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      ihdr = {
        w: data.readUInt32BE(0), h: data.readUInt32BE(4),
        depth: data[8], color: data[9], interlace: data[12],
      };
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'PLTE') plte = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!ihdr) throw new Error(`IHDR がありません: ${file}`);
  if (ihdr.interlace !== 0) throw new Error(`インターレースPNGは未対応: ${file}`);
  if (ihdr.depth !== 8) throw new Error(`bit depth ${ihdr.depth} は未対応(8のみ): ${file}`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ihdr.color];
  if (!channels) throw new Error(`color type ${ihdr.color} は未対応: ${file}`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const { w, h } = ihdr;
  const stride = w * channels;
  const out = Buffer.alloc(h * stride);
  const bpp = channels;
  // フィルタ解除(None/Sub/Up/Average/Paeth)
  for (let y = 0; y < h; y += 1) {
    const filter = raw[y * (stride + 1)];
    const rowIn = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const rowOut = out.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? rowOut[x - bpp] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= bpp ? prev[x - bpp] : 0;
      let v = rowIn[x];
      switch (filter) {
        case 0: break;
        case 1: v = (v + a) & 0xff; break;
        case 2: v = (v + b) & 0xff; break;
        case 3: v = (v + ((a + b) >> 1)) & 0xff; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          v = (v + pr) & 0xff;
          break;
        }
        default: throw new Error(`未知のフィルタ ${filter}: ${file}`);
      }
      rowOut[x] = v;
    }
  }
  // RGBA 化(アルファは白地に合成せずそのまま返す。合成は縮小時に行う)
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const s = i * channels;
    let r; let g; let b; let a = 255;
    if (ihdr.color === 0) { r = g = b = out[s]; }
    else if (ihdr.color === 2) { r = out[s]; g = out[s + 1]; b = out[s + 2]; }
    else if (ihdr.color === 3) {
      const idx = out[s];
      r = plte[idx * 3]; g = plte[idx * 3 + 1]; b = plte[idx * 3 + 2];
      if (trns && idx < trns.length) a = trns[idx];
    } else if (ihdr.color === 4) { r = g = b = out[s]; a = out[s + 1]; }
    else { r = out[s]; g = out[s + 1]; b = out[s + 2]; a = out[s + 3]; }
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = a;
  }
  return { w, h, rgba };
}

// ボックス平均縮小(アルファは白地に合成)。gw×gh の Float32Array[3] を返す。
function downsample(img, gw, gh) {
  const { w, h, rgba } = img;
  const acc = new Float64Array(gw * gh * 3);
  const cnt = new Float64Array(gw * gh);
  for (let y = 0; y < h; y += 1) {
    const gy = Math.min(gh - 1, Math.floor((y * gh) / h));
    for (let x = 0; x < w; x += 1) {
      const gx = Math.min(gw - 1, Math.floor((x * gw) / w));
      const s = (y * w + x) * 4;
      const a = rgba[s + 3] / 255;
      const gi = gy * gw + gx;
      acc[gi * 3] += rgba[s] * a + 255 * (1 - a);
      acc[gi * 3 + 1] += rgba[s + 1] * a + 255 * (1 - a);
      acc[gi * 3 + 2] += rgba[s + 2] * a + 255 * (1 - a);
      cnt[gi] += 1;
    }
  }
  const outArr = new Float32Array(gw * gh * 3);
  for (let i = 0; i < gw * gh; i += 1) {
    const c = cnt[i] || 1;
    outArr[i * 3] = acc[i * 3] / c;
    outArr[i * 3 + 1] = acc[i * 3 + 1] / c;
    outArr[i * 3 + 2] = acc[i * 3 + 2] / c;
  }
  return outArr;
}

function compareImages(truthFile, otherFile) {
  const a = decodePng(truthFile);
  const b = decodePng(otherFile);
  const arT = a.w / a.h;
  const arO = b.w / b.h;
  const gh = Math.max(1, Math.round(GRID_W / arT));
  const da = downsample(a, GRID_W, gh);
  const db = downsample(b, GRID_W, gh);
  let diffCells = 0;
  let sum = 0;
  const total = GRID_W * gh;
  for (let i = 0; i < total; i += 1) {
    const d = Math.max(
      Math.abs(da[i * 3] - db[i * 3]),
      Math.abs(da[i * 3 + 1] - db[i * 3 + 1]),
      Math.abs(da[i * 3 + 2] - db[i * 3 + 2]),
    );
    sum += d;
    if (d > FUZZ) diffCells += 1;
  }
  return {
    rate: diffCells / total,
    meanDiff: sum / total,
    aspectTruth: Number(arT.toFixed(4)),
    aspectArtifact: Number(arO.toFixed(4)),
    aspectMismatch: Math.abs(arO - arT) / arT > 0.02,
  };
}

// ── ラン単位の突き合わせ ──
const FORMATS = ['pdf', 'pptx', 'html', 'print', 'pngexport'];

function diffRun(runDir) {
  const runName = path.basename(runDir);
  const files = fs.readdirSync(runDir);
  const truths = files.filter((f) => /^truth-\d+\.png$/.test(f)).sort();
  const entries = [];
  const notes = [];
  for (const fmt of FORMATS) {
    const pages = files.filter((f) => new RegExp(`^${fmt}-\\d+\\.png$`).test(f)).sort();
    if (pages.length === 0) {
      notes.push(`${fmt}: 画像なし(書き出し失敗または未生成)`);
      continue;
    }
    if (fmt !== 'pngexport' && pages.length !== truths.length) {
      notes.push(`${fmt}: ページ数不一致 truth=${truths.length} / ${fmt}=${pages.length}`);
    }
    const m = Math.min(pages.length, truths.length);
    for (let i = 0; i < m; i += 1) {
      try {
        const r = compareImages(path.join(runDir, truths[i]), path.join(runDir, pages[i]));
        entries.push({ format: fmt, page: i + 1, pass: r.rate <= FAIL_RATE && !r.aspectMismatch, ...r });
      } catch (err) {
        entries.push({ format: fmt, page: i + 1, pass: false, error: String(err) });
      }
    }
  }
  const out = {
    run: runName, fuzz: FUZZ, failRate: FAIL_RATE, grid: GRID_W,
    truthPages: truths.length, notes, entries,
    generatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(runDir, 'diff.json'), JSON.stringify(out, null, 2));
  return out;
}

// ── メイン ──
const targets = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const runDirs = (targets.length
  ? targets.map((t) => path.join(OUT_ROOT, t))
  : fs.readdirSync(OUT_ROOT)
      .map((d) => path.join(OUT_ROOT, d))
      .filter((d) => fs.statSync(d).isDirectory()))
  .filter((d) => fs.existsSync(d) && fs.readdirSync(d).some((f) => f.startsWith('truth-')));

if (runDirs.length === 0) {
  console.error('対象ランがありません。先に scripts/verify-export.mjs を実行してください。');
  process.exit(1);
}

const results = runDirs.map(diffRun);

// 人間可読の集約レポート
let mdOut = `# エクスポート差分レポート\n\n`;
mdOut += `- 判定: 共通グリッド ${GRID_W}px(ボックス平均)で fuzz ${FUZZ}/255(≈5%)超のセル率が ${FAIL_RATE * 100}% を超えたら FAIL\n`;
mdOut += `- 縦横比が真値と 2% 以上ずれる場合も FAIL(aspect カラム)\n`;
mdOut += `- 生成: ${new Date().toISOString()}\n\n`;
for (const r of results) {
  const fails = r.entries.filter((e) => !e.pass);
  mdOut += `## ${r.run} — ${fails.length === 0 ? 'ALL PASS' : `FAIL ${fails.length} 件`} (truth ${r.truthPages} 頁)\n\n`;
  for (const nt of r.notes) mdOut += `- ⚠ ${nt}\n`;
  if (r.notes.length) mdOut += '\n';
  mdOut += `| 形式 | 頁 | 差分率 | 平均差 | aspect | 判定 |\n|---|---:|---:|---:|---|---|\n`;
  for (const e of r.entries) {
    if (e.error) {
      mdOut += `| ${e.format} | ${e.page} | - | - | - | ERROR: ${e.error.slice(0, 80)} |\n`;
      continue;
    }
    const aspect = e.aspectMismatch ? `MISMATCH (${e.aspectArtifact} vs ${e.aspectTruth})` : 'ok';
    mdOut += `| ${e.format} | ${e.page} | ${(e.rate * 100).toFixed(2)}% | ${e.meanDiff.toFixed(1)} | ${aspect} | ${e.pass ? 'PASS' : '**FAIL**'} |\n`;
  }
  mdOut += '\n';
}
fs.writeFileSync(path.join(OUT_ROOT, 'diff.md'), mdOut);

// コンソールにも要約
for (const r of results) {
  const fails = r.entries.filter((e) => !e.pass);
  console.log(`${r.run}: ${r.entries.length} 比較, FAIL ${fails.length}`);
  for (const e of fails) {
    console.log(`  FAIL ${e.format} p${e.page} rate=${e.rate !== undefined ? (e.rate * 100).toFixed(2) + '%' : '-'} ${e.aspectMismatch ? 'aspect-mismatch' : ''} ${e.error ?? ''}`);
  }
}
console.log(`\nレポート: ${path.join(OUT_ROOT, 'diff.md')}`);
