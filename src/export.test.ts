import { describe, expect, it } from 'vitest';
import type { Deck, Slide } from './deck';
import type { Overlay } from './overlay';
import {
  buildPrintPageStyle,
  buildStandaloneHtml,
  collectRemoteImages,
  deckFilename,
  groupConsecutiveSegments,
  pdfOrientation,
  slideImageName,
} from './export';

// collectRemoteImages 用の最小スライドを作るヘルパ(必要な項目だけ上書き)。
function makeSlide(over: Partial<Slide> = {}): Slide {
  return {
    content: '',
    columns: null,
    notes: '',
    layout: 'default',
    background: null,
    classes: [],
    incremental: false,
    reveal: 'none',
    steps: null,
    srcStart: 0,
    srcEnd: 0,
    bodyLines: [],
    columnLines: null,
    ...over,
  };
}

function makeDeck(slides: Slide[], meta: Record<string, string> = {}): Deck {
  return { meta, slides };
}

describe('deckFilename', () => {
  it('タイトルから安全なファイル名を作る', () => {
    expect(deckFilename({ title: '四半期 報告' })).toBe('四半期-報告');
  });

  it('記号や禁止文字を除く', () => {
    expect(deckFilename({ title: 'a/b:c*?"<>|d' })).toBe('a-b-c-d');
  });

  it('タイトルが無ければ slides', () => {
    expect(deckFilename({})).toBe('slides');
    expect(deckFilename({ title: '   ' })).toBe('slides');
  });

  it('長すぎる名前は切り詰める', () => {
    expect(deckFilename({ title: 'あ'.repeat(100) }).length).toBeLessThanOrEqual(60);
  });
});

describe('slideImageName', () => {
  it('デッキ名にゼロ埋めの番号と拡張子を付ける', () => {
    expect(slideImageName({ title: '提案' }, 0)).toBe('提案-01.png');
    expect(slideImageName({ title: '提案' }, 11)).toBe('提案-12.png');
  });

  it('タイトルが無ければ slides を使う', () => {
    expect(slideImageName({}, 4)).toBe('slides-05.png');
  });

  it('総枚数を渡すと桁数が枚数に追従する(最低2桁)', () => {
    expect(slideImageName({}, 0, 9)).toBe('slides-01.png'); // 9枚 → 2桁
    expect(slideImageName({}, 8, 9)).toBe('slides-09.png');
    expect(slideImageName({}, 0, 110)).toBe('slides-001.png'); // 110枚 → 3桁
    expect(slideImageName({}, 104, 110)).toBe('slides-105.png');
    expect(slideImageName({}, 109, 110)).toBe('slides-110.png');
  });

  it('総枚数省略時は従来どおり2桁(後方互換)', () => {
    expect(slideImageName({}, 0)).toBe('slides-01.png');
    expect(slideImageName({}, 99)).toBe('slides-100.png'); // 3桁に自然に伸びる
  });
});

describe('pdfOrientation', () => {
  it('横長(16:9)は landscape', () => {
    expect(pdfOrientation(1280, 720)).toBe('landscape');
  });

  it('縦長(9:16)は portrait', () => {
    expect(pdfOrientation(720, 1280)).toBe('portrait');
  });

  it('正方形(1:1)は landscape', () => {
    expect(pdfOrientation(1000, 1000)).toBe('landscape');
  });
});

describe('buildPrintPageStyle', () => {
  it('16:9(既定)は 1280x720 の @page を作る', () => {
    expect(buildPrintPageStyle({})).toBe('@page { size: 1280px 720px; margin: 0; }');
    expect(buildPrintPageStyle({ size: '16:9' })).toBe('@page { size: 1280px 720px; margin: 0; }');
  });

  it('4:3 は 1280x960', () => {
    expect(buildPrintPageStyle({ size: '4:3' })).toBe('@page { size: 1280px 960px; margin: 0; }');
  });

  it('縦長(9:16)もそのまま寸法に反映される(landscape 固定にしない)', () => {
    expect(buildPrintPageStyle({ size: '9:16' })).toBe(
      '@page { size: 1280px 2276px; margin: 0; }',
    );
  });

  it('ピクセル指定(1920x1080)は比率として扱う', () => {
    expect(buildPrintPageStyle({ size: '1920x1080' })).toBe(
      '@page { size: 1280px 720px; margin: 0; }',
    );
  });

  it('不正値は 16:9 にフォールバックする', () => {
    expect(buildPrintPageStyle({ size: 'banana' })).toBe(
      '@page { size: 1280px 720px; margin: 0; }',
    );
  });
});

describe('collectRemoteImages', () => {
  it('md本文の http(s) 画像を抽出し、data:/相対パスは除外する', () => {
    const deck = makeDeck([
      makeSlide({
        content:
          '# 図\n' +
          '![リモート](https://example.com/a.png)\n' +
          '![埋込](data:image/png;base64,AAAA)\n' +
          '![相対](./local/b.png)\n' +
          '![別リモート](http://cdn.example.org/c.jpg "説明")\n',
      }),
    ]);
    expect(collectRemoteImages(deck)).toEqual([
      { slide: 0, url: 'https://example.com/a.png' },
      { slide: 0, url: 'http://cdn.example.org/c.jpg' },
    ]);
  });

  it('bg: のURLを拾い、bg: の色値は拾わない', () => {
    const deck = makeDeck([
      makeSlide({ background: 'https://example.com/bg.jpg' }),
      makeSlide({ background: '#224466' }),
      makeSlide({ background: 'data:image/png;base64,AAAA' }),
    ]);
    expect(collectRemoteImages(deck)).toEqual([{ slide: 0, url: 'https://example.com/bg.jpg' }]);
  });

  it('split の各段(columns)の画像も拾う', () => {
    const deck = makeDeck([
      makeSlide({
        layout: 'split',
        columns: ['![左](https://example.com/l.png)', '![右](https://example.com/r.png)'],
      }),
    ]);
    expect(collectRemoteImages(deck)).toEqual([
      { slide: 0, url: 'https://example.com/l.png' },
      { slide: 0, url: 'https://example.com/r.png' },
    ]);
  });

  it('overlay の画像図形の src を安定IDで紐付けて拾う(data: は除外)', () => {
    const deck = makeDeck([
      makeSlide({ id: 'ov1' }),
      makeSlide({ id: 'ov2' }),
      makeSlide(), // ID無し → overlay 非対象
    ]);
    const overlay: Overlay = {
      ov1: {
        shapes: [
          { id: 'a', kind: 'image', x: 0, y: 0, w: 10, h: 10, src: 'https://example.com/o.png', alt: '' },
          { id: 'b', kind: 'image', x: 0, y: 0, w: 10, h: 10, src: 'data:image/png;base64,AAAA', alt: '' },
          { id: 'c', kind: 'rect', x: 0, y: 0, w: 10, h: 10 },
        ],
      },
      ov2: {
        shapes: [{ id: 'd', kind: 'text', x: 0, y: 0, w: 10, h: 10, text: 'メモ' }],
      },
    };
    expect(collectRemoteImages(deck, overlay)).toEqual([
      { slide: 0, url: 'https://example.com/o.png' },
    ]);
  });

  it('同一スライド内の重複は1件、別スライドの同URLは残す', () => {
    const url = 'https://example.com/same.png';
    const deck = makeDeck([
      makeSlide({ content: `![a](${url})\n![b](${url})`, background: url }),
      makeSlide({ content: `![c](${url})` }),
    ]);
    expect(collectRemoteImages(deck)).toEqual([
      { slide: 0, url },
      { slide: 1, url },
    ]);
  });

  it('外部画像が無ければ空配列', () => {
    const deck = makeDeck([makeSlide({ content: '# 文字だけ' })]);
    expect(collectRemoteImages(deck)).toEqual([]);
    expect(collectRemoteImages(makeDeck([]))).toEqual([]);
  });
});

describe('buildStandaloneHtml', () => {
  const html = buildStandaloneHtml({
    title: '提案 <資料>',
    appCss: '.slide{color:red}',
    bodyHtml: '<div class="deck-root"><div class="stage"><div class="slide active">A</div></div></div>',
  });

  it('完全なHTML文書を返し、CSS と本文を埋め込む', () => {
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('.slide{color:red}');
    expect(html).toContain('class="deck-root"');
    expect(html).toContain('<script>');
  });

  it('タイトルはHTMLエスケープする(タグ注入を防ぐ)', () => {
    expect(html).toContain('<title>提案 &lt;資料&gt;</title>');
    expect(html).not.toContain('<title>提案 <資料></title>');
  });

  it('ビューア用のCSS/JS(1枚表示・キー操作)を含む', () => {
    expect(html).toContain('.stage>.slide.active');
    expect(html).toContain("'ArrowRight'");
  });

  it('タイトル無しでも slides で成立する', () => {
    const h = buildStandaloneHtml({ title: '', appCss: '', bodyHtml: '<div></div>' });
    expect(h).toContain('<title>slides</title>');
  });
});

// splitWrappedInlineDecorations 自体は getClientRects (実レイアウト)に依存するため
// DOM 非依存のユニットテストでは検証できない(実機の目視+ハーネスで確認する)。
// ここでは「同一行番号が連続する区間へグルーピングする」ロジックだけを純関数として検証する。
describe('groupConsecutiveSegments', () => {
  it('全文字が同じ行なら1区間にまとまる(=折り返し無しとして扱われる)', () => {
    expect(groupConsecutiveSegments([0, 0, 0, 0])).toEqual([{ start: 0, end: 4 }]);
  });

  it('行が変わるごとに区間を分ける', () => {
    expect(groupConsecutiveSegments([0, 0, 1, 1, 1, 2])).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 5 },
      { start: 5, end: 6 },
    ]);
  });

  it('空配列は空配列を返す', () => {
    expect(groupConsecutiveSegments([])).toEqual([]);
  });

  it('1文字だけでも1区間になる', () => {
    expect(groupConsecutiveSegments([0])).toEqual([{ start: 0, end: 1 }]);
  });

  it('3行以上・不均等な区間長も正しく分割する', () => {
    expect(groupConsecutiveSegments([0, 1, 1, 1, 1, 2, 2])).toEqual([
      { start: 0, end: 1 },
      { start: 1, end: 5 },
      { start: 5, end: 7 },
    ]);
  });
});
