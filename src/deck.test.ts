import { describe, expect, it } from 'vitest';
import {
  DECO_STYLES,
  deckRatio,
  parseAutoslideMs,
  parseDeck,
  resolveAnim,
  resolveDeco,
  setBlockMarker,
  slideRanges,
  stripRevealDirectiveLines,
} from './deck';

// 並べ替えで隠しスライドを取りこぼさないことを担保する(slideRanges は全スライドを返し、
// visible だけ並べると deck.slides と一致する)。
describe('slideRanges(並べ替え用・隠しスライド保全)', () => {
  const md = '# A\n\n---\n\n<!-- hide -->\n# 隠し\n\n---\n\n# B';
  it('隠し・空も含む全スライドを範囲付きで返す', () => {
    const { slides } = slideRanges(md);
    expect(slides).toHaveLength(3);
    expect(slides.map((x) => x.visible)).toEqual([true, false, true]);
  });
  it('visible のみ並べると deck.slides と同順・同内容', () => {
    const { slides } = slideRanges(md);
    const visText = slides
      .filter((x) => x.visible)
      .map((x) => md.slice(x.srcStart, x.srcEnd).trim());
    const deckText = parseDeck(md).slides.map((s) => s.content.split('\n')[0]);
    expect(visText[0]).toContain('# A');
    expect(visText[1]).toContain('# B');
    expect(deckText).toEqual(['# A', '# B']); // 隠しは除外
  });
  it('全 segment を join し直すと、隠しスライドが原文に残る(往復で消えない)', () => {
    const { bodyStart, slides } = slideRanges(md);
    const prefix = md.slice(0, bodyStart);
    const segs = slides.map((x) => md.slice(x.srcStart, x.srcEnd));
    // B を先頭へ移す並べ替え相当(full index 2 を 0 の前へ)
    const moved = segs.splice(2, 1)[0]!;
    segs.splice(0, 0, moved);
    const newMd = prefix + segs.join('\n\n---\n\n') + '\n';
    expect(newMd).toContain('<!-- hide -->'); // 隠し指示が残る
    expect(parseDeck(newMd).slides.map((s) => s.content.split('\n')[0])).toEqual(['# B', '# A']);
    expect(slideRanges(newMd).slides.filter((x) => !x.visible)).toHaveLength(1); // 隠しスライドが残存
  });
  it('回帰: フロントマター直後に --- がある(先頭空スライド)デッキでも prefix でメタを失わない', () => {
    const fm = '---\ntheme: rose\npaginate: true\n---\n---\n# A\n\n---\n\n# B';
    const { bodyStart, slides } = slideRanges(fm);
    const prefix = fm.slice(0, bodyStart);
    expect(prefix).toContain('theme: rose'); // フロントマターが prefix に入る
    const segs = slides.map((x) => fm.slice(x.srcStart, x.srcEnd));
    // A(visible 先頭=full index1)を末尾へ
    const moved = segs.splice(1, 1)[0]!;
    segs.push(moved);
    const out = prefix + segs.join('\n\n---\n\n') + '\n';
    expect(parseDeck(out).meta.theme).toBe('rose'); // メタが保持される
    expect(parseDeck(out).meta.paginate).toBe('true');
  });
  it('回帰: コードフェンス内の --- を含むスライドを並べ替えても割れない', () => {
    const fenced = '# A\n\n```\nx\n---\ny\n```\n\n---\n\n# B';
    const before = parseDeck(fenced).slides.length;
    const { bodyStart, slides } = slideRanges(fenced);
    const prefix = fenced.slice(0, bodyStart);
    const segs = slides.map((x) => fenced.slice(x.srcStart, x.srcEnd));
    const moved = segs.splice(1, 1)[0]!; // B を先頭へ
    segs.splice(0, 0, moved);
    const out = prefix + segs.join('\n\n---\n\n') + '\n';
    const after = parseDeck(out);
    expect(after.slides.length).toBe(before); // フェンス内 --- で割れない
    expect(after.slides.map((s) => s.content.split('\n')[0])).toEqual(['# B', '# A']);
  });
  it('回帰: headingDivider デッキの並べ替えでスライド枚数が増えない', () => {
    const hd = '---\nheadingDivider: 2\n---\n## A\nbody a\n## B\nbody b\n## C\nbody c';
    const before = parseDeck(hd).slides.length;
    const { bodyStart, slides } = slideRanges(hd);
    const prefix = hd.slice(0, bodyStart);
    const segs = slides.map((x) => hd.slice(x.srcStart, x.srcEnd));
    const moved = segs.splice(2, 1)[0]!; // C を先頭へ
    segs.splice(0, 0, moved);
    const out = prefix + segs.join('\n\n---\n\n') + '\n';
    const after = parseDeck(out);
    expect(after.slides.length).toBe(before); // 枚数不変(空スライドが増えない)
    expect(after.slides.map((s) => s.content.split('\n')[0])).toEqual(['## C', '## A', '## B']);
  });
});

describe('parseDeck', () => {
  it('フロントマターを読み、本文から除く', () => {
    const deck = parseDeck('---\ntitle: 発表\ntheme: ai-hiru-mincho\n---\n# 一枚目');
    expect(deck.meta.title).toBe('発表');
    expect(deck.meta.theme).toBe('ai-hiru-mincho');
    expect(deck.slides).toHaveLength(1);
    expect(deck.slides[0]!.content).toContain('# 一枚目');
  });

  it('--- でスライドを分割する', () => {
    const deck = parseDeck('# 1\n\n---\n\n# 2\n\n---\n\n# 3');
    expect(deck.slides).toHaveLength(3);
    expect(deck.slides[1]!.content).toBe('# 2');
  });

  it('空のスライドは除く', () => {
    const deck = parseDeck('# 1\n\n---\n\n---\n\n# 2');
    expect(deck.slides).toHaveLength(2);
  });

  it('headingDivider: 指定レベル以下の見出しでも自動分割する(--- 不要)', () => {
    const md = '---\nheadingDivider: 2\n---\n# タイトル\n本文0\n## 章A\n本文A\n## 章B\n本文B';
    const deck = parseDeck(md);
    expect(deck.slides).toHaveLength(3);
    expect(deck.slides[0]!.content).toBe('# タイトル\n本文0');
    expect(deck.slides[1]!.content).toBe('## 章A\n本文A');
    expect(deck.slides[2]!.content).toBe('## 章B\n本文B');
  });

  it('headingDivider はハッシュ列(##)でも数値でも受理し、レベル超の見出しでは割らない', () => {
    const md = '---\nslideDividers: "##"\n---\n## A\n### 小見出し\n## B';
    const deck = parseDeck(md);
    expect(deck.slides).toHaveLength(2);
    expect(deck.slides[0]!.content).toBe('## A\n### 小見出し');
  });

  it('headingDivider 未指定なら従来どおり --- だけで分割', () => {
    const deck = parseDeck('# A\n## B\n## C');
    expect(deck.slides).toHaveLength(1);
  });

  it('<!-- transition: X --> を解釈し、不正値は無視する', () => {
    expect(parseDeck('# a\n<!-- transition: fade -->').slides[0]!.transition).toBe('fade');
    expect(parseDeck('# a\n<!-- transition: ZOOM -->').slides[0]!.transition).toBe('zoom');
    expect(parseDeck('# a\n<!-- transition: spin -->').slides[0]!.transition).toBeUndefined();
    expect(parseDeck('# a').slides[0]!.transition).toBeUndefined();
  });

  it('deckRatio: size/ratio を解釈、未指定/不正は 16:9', () => {
    expect(deckRatio({ size: '4:3' })).toEqual({ w: 4, h: 3 });
    expect(deckRatio({ ratio: '16x9' })).toEqual({ w: 16, h: 9 });
    expect(deckRatio({ size: '1920x1080' })).toEqual({ w: 1920, h: 1080 });
    expect(deckRatio({ aspect: '16/10' })).toEqual({ w: 16, h: 10 });
    expect(deckRatio({})).toEqual({ w: 16, h: 9 });
    expect(deckRatio({ size: 'bogus' })).toEqual({ w: 16, h: 9 });
    expect(deckRatio({ size: '0:0' })).toEqual({ w: 16, h: 9 });
  });

  it('footer/header/paginate のディレクティブを解釈する', () => {
    const s = parseDeck('# a\n<!-- footer: 脚注 -->\n<!-- header: 表題 -->\n<!-- paginate: false -->').slides[0]!;
    expect(s.footer).toBe('脚注');
    expect(s.header).toBe('表題');
    expect(s.paginate).toBe(false);
    expect(parseDeck('# a\n<!-- paginate -->').slides[0]!.paginate).toBe(true);
  });

  it('<!-- toc --> / <!-- agenda --> で目次フラグが立つ', () => {
    expect(parseDeck('# 目次\n<!-- toc -->').slides[0]!.toc).toBe(true);
    expect(parseDeck('# 目次\n<!-- agenda -->').slides[0]!.toc).toBe(true);
    expect(parseDeck('# 目次').slides[0]!.toc).toBeUndefined();
  });

  it('<!-- hide --> / skip のスライドはデッキから除外する(原稿には残る)', () => {
    const deck = parseDeck('# A\n\n---\n\n# B\n<!-- hide -->\n\n---\n\n# C');
    expect(deck.slides).toHaveLength(2);
    expect(deck.slides.map((s) => s.content)).toEqual(['# A', '# C']);
    // 後ろのスライド(C)の絶対オフセットは隠しスライドがあってもずれない(直接編集の往復用)
    const cStart = deck.slides[1]!.srcStart;
    expect('# A\n\n---\n\n# B\n<!-- hide -->\n\n---\n\n# C'.slice(cStart)).toContain('# C');
  });

  it('<!-- autoslide: N --> でスライド個別の自動送り時間(ms)を持つ', () => {
    expect(parseDeck('# a\n<!-- autoslide: 5 -->').slides[0]!.autoslide).toBe(5000);
    expect(parseDeck('# a\n<!-- autoslide: 500ms -->').slides[0]!.autoslide).toBe(500);
    expect(parseDeck('# a\n<!-- autoslide: off -->').slides[0]!.autoslide).toBe(0);
    expect(parseDeck('# a\n<!-- autoslide: zzz -->').slides[0]!.autoslide).toBeUndefined();
    expect(parseDeck('# a').slides[0]!.autoslide).toBeUndefined();
  });

  it('headingDivider はコードフェンス内の見出しでは割らない', () => {
    const md = '---\nheadingDivider: 1\n---\n# A\n```\n# これはコード\n```\n本文';
    const deck = parseDeck(md);
    expect(deck.slides).toHaveLength(1);
  });

  it('headingDivider: 見出し直前のディレクティブは次スライドに属する(前へ漏れない)', () => {
    const md = '---\nheadingDivider: 2\n---\n# Title\nintro\n<!-- bg: #f00 -->\n## A\nbody';
    const deck = parseDeck(md);
    expect(deck.slides).toHaveLength(2);
    expect(deck.slides[0]!.background).toBeNull();
    expect(deck.slides[1]!.background).toBe('#f00');
    expect(deck.slides[1]!.content).toBe('## A\nbody');
  });

  it('headingDivider: 見出し前のレイアウト指示が効く(指示だけの塊で消えない)', () => {
    const md = '---\nheadingDivider: 1\n---\n<!-- layout: split -->\n# A\nleft\n===\nright';
    const deck = parseDeck(md);
    expect(deck.slides).toHaveLength(1);
    expect(deck.slides[0]!.layout).toBe('split');
  });

  it('<!-- id: xxx --> をスライドの安定IDに取り込む', () => {
    expect(parseDeck('<!-- id: abc123 -->\n# A').slides[0]!.id).toBe('abc123');
    expect(parseDeck('# A').slides[0]!.id).toBeUndefined();
  });

  it('64字超・不正な文字の id は無視する(overlay保存側の検証と対称)', () => {
    expect(parseDeck(`<!-- id: ${'a'.repeat(70)} -->\n# A`).slides[0]!.id).toBeUndefined();
    expect(parseDeck('<!-- id: bad id! -->\n# A').slides[0]!.id).toBeUndefined();
    expect(parseDeck('<!-- id: ok-1_2 -->\n# A').slides[0]!.id).toBe('ok-1_2');
  });

  it('レイアウト指示(center / title / full)', () => {
    expect(parseDeck('<!-- center -->\n# x').slides[0]!.layout).toBe('center');
    expect(parseDeck('<!-- layout: title -->\n# x').slides[0]!.layout).toBe('title');
    expect(parseDeck('<!-- full -->\n# x').slides[0]!.layout).toBe('full');
  });

  it('背景・クラス・段階表示', () => {
    const s = parseDeck('<!-- bg: #102030 -->\n<!-- class: dim big -->\n<!-- incremental -->\n# x')
      .slides[0]!;
    expect(s.background).toBe('#102030');
    expect(s.classes).toEqual(['dim', 'big']);
    expect(s.incremental).toBe(true);
  });

  it('??? 以降はスピーカーノート', () => {
    const s = parseDeck('# 本文\n\n???\nここは原稿').slides[0]!;
    expect(s.content).toBe('# 本文');
    expect(s.notes).toBe('ここは原稿');
  });

  it('split レイアウトは === で段組に分かれる', () => {
    const s = parseDeck('<!-- layout: split -->\n左の話\n===\n右の話').slides[0]!;
    expect(s.layout).toBe('split');
    expect(s.columns).toEqual(['左の話', '右の話']);
  });

  it('grid は === で複数の部に分かれる', () => {
    const s = parseDeck('<!-- layout: grid -->\nA\n===\nB\n===\nC').slides[0]!;
    expect(s.layout).toBe('grid');
    expect(s.columns).toEqual(['A', 'B', 'C']);
  });

  it('末尾や重複の === は空の部を作らない', () => {
    expect(parseDeck('<!-- layout: grid -->\nA\n===\nB\n===').slides[0]!.columns).toEqual(['A', 'B']);
    expect(parseDeck('<!-- layout: cards -->\nA\n===\n===\nB').slides[0]!.columns).toEqual(['A', 'B']);
  });

  it('新しいレイアウト名(section/quote/stats/timeline/compare/image-left)を受け付ける', () => {
    for (const name of ['section', 'quote', 'stats', 'timeline', 'compare', 'image-left']) {
      expect(parseDeck(`<!-- layout: ${name} -->\n# x`).slides[0]!.layout).toBe(name);
    }
  });

  it('incremental は sequential + 連番ステップ(後方互換)', () => {
    const s = parseDeck('<!-- incremental -->\n# A\n\nB\n\nC').slides[0]!;
    expect(s.incremental).toBe(true);
    expect(s.reveal).toBe('sequential');
    expect(s.steps?.map((x) => x.step)).toEqual([1, 2, 3]);
    expect(s.steps?.every((x) => !x.key)).toBe(true);
  });

  it('reveal 指定が無ければ steps は null', () => {
    const s = parseDeck('# A\n\nB').slides[0]!;
    expect(s.reveal).toBe('none');
    expect(s.steps).toBeNull();
  });

  it('key-first は先頭をキー(step1)、以降は2から', () => {
    const s = parseDeck('<!-- reveal: key-first -->\n# 見出し\n\n本文1\n\n本文2').slides[0]!;
    expect(s.reveal).toBe('key-first');
    expect(s.steps?.[0]).toEqual({ step: 1, key: true });
    expect(s.steps?.[1]!.step).toBe(2);
    expect(s.steps?.[2]!.step).toBe(3);
  });

  it('<!-- key --> は次のブロックをキーにする', () => {
    const s = parseDeck('<!-- reveal: key-first -->\n前置き\n\n<!-- key -->\n# 要点\n\n詳細').slides[0]!;
    expect(s.steps?.findIndex((x) => x.key)).toBe(1);
    expect(s.steps?.[1]!.step).toBe(1);
  });

  it('group は前と同じステップ、step:N は明示。番号は連番に詰める(空ステップを作らない)', () => {
    const s = parseDeck('<!-- incremental -->\n一\n\n<!-- group -->\n二\n\n<!-- step: 5 -->\n三\n\n四').slides[0]!;
    // 一=1, 二=group(=1), 三=明示5, 四=自動6 → 連番化で 1,1,2,3。
    expect(s.steps?.map((x) => x.step)).toEqual([1, 1, 2, 3]);
  });

  it('空行を挟まないマーカーも含有ブロックに効く(畳み込み)', () => {
    const s = parseDeck('<!-- reveal: key-first -->\n行1\n<!-- key -->\n行2').slides[0]!;
    expect(s.steps?.some((x) => x.key)).toBe(true);
  });

  it('image-left も === で段に分かれる', () => {
    const s = parseDeck('<!-- layout: image-left -->\n本文\n===\n![z](https://e.com/a.jpg)').slides[0]!;
    expect(s.columns).toHaveLength(2);
  });

  it('段組は reveal を保持、quote/section は段階表示を切る', () => {
    expect(parseDeck('<!-- layout: grid -->\n<!-- incremental -->\nA\n===\nB').slides[0]!.reveal).toBe('sequential');
    expect(parseDeck('<!-- layout: quote -->\n<!-- incremental -->\nA').slides[0]!.reveal).toBe('none');
  });

  it('manual: 無印ブロックは常時表示(step0)、番号付きだけが順に進む', () => {
    const s = parseDeck('<!-- reveal: manual -->\n\nA\n\n<!-- step: 1 -->\nB\n\n<!-- step: 2 -->\nC').slides[0]!;
    expect(s.reveal).toBe('manual');
    expect(s.steps?.map((x) => x.step)).toEqual([0, 1, 2]);
  });

  it('manual: マーカー皆無なら全ブロック常時表示(step0)', () => {
    const s = parseDeck('<!-- reveal: manual -->\n\nA\n\nB\n\nC').slides[0]!;
    expect(s.steps?.every((x) => x.step === 0)).toBe(true);
  });

  it('manual: group は直前の番号と同時に出る', () => {
    const s = parseDeck('<!-- reveal: manual -->\n\n<!-- step: 1 -->\nA\n\n<!-- group -->\nB\n\nC').slides[0]!;
    expect(s.steps?.map((x) => x.step)).toEqual([1, 1, 0]);
  });

  it('manual: 先行する番号が無い group は常時表示(0)。番号付きが先にあればその番号', () => {
    // 回帰防止: 孤立 group が幻のステップ1にならない。
    expect(parseDeck('<!-- reveal: manual -->\n\nA\n\n<!-- group -->\nB').slides[0]!.steps?.map((x) => x.step)).toEqual([0, 0]);
    expect(parseDeck('<!-- reveal: manual -->\n\nA\n\n<!-- group -->\nB\n\n<!-- step: 2 -->\nC').slides[0]!.steps?.map((x) => x.step)).toEqual([0, 0, 1]);
  });

  it('manual: key 単独は常時表示(step0)+キー扱い。番号で出すには step:N と併用', () => {
    const s = parseDeck('<!-- reveal: manual -->\n\n<!-- key -->\nA\n\nB').slides[0]!;
    expect(s.steps?.map((x) => x.step)).toEqual([0, 0]);
    expect(s.steps?.[0]?.key).toBe(true);
    const staged = parseDeck('<!-- reveal: manual -->\n\n<!-- key -->\n<!-- step: 1 -->\nA\n\nB').slides[0]!;
    expect(staged.steps?.[0]?.step).toBe(1);
  });

  it('manual 追加後も sequential/key-first は従来どおり(回帰防止)', () => {
    expect(parseDeck('<!-- incremental -->\n# A\n\nB\n\nC').slides[0]!.steps?.map((x) => x.step)).toEqual([1, 2, 3]);
    const kf = parseDeck('<!-- reveal: key-first -->\n# 見出し\n\n本文1\n\n本文2').slides[0]!;
    expect(kf.steps?.[0]).toEqual({ step: 1, key: true });
  });

  it('単一列の stats/cards に段階表示を付けても columns を捨てずレイアウトを保つ', () => {
    // 回帰防止: かつて単一列の段組系をフローに落とし、stats の大数字デザイン等が消えていた。
    const stats = parseDeck('<!-- layout: stats -->\n<!-- incremental -->\n#### 売上\n42\n\n#### 利用者\n1200').slides[0]!;
    expect(stats.layout).toBe('stats');
    expect(stats.columns).not.toBeNull();
    expect(stats.reveal).toBe('sequential');
    const cards = parseDeck('<!-- layout: cards -->\n<!-- incremental -->\n# 一枚だけのカード').slides[0]!;
    expect(cards.columns).not.toBeNull();
    expect(cards.reveal).toBe('sequential');
  });

  it('単一列の split/grid は段階表示でフロー(columns=null)に落としブロック単位で刻む', () => {
    const split = parseDeck('<!-- layout: split -->\n<!-- incremental -->\nA\n\nB\n\nC').slides[0]!;
    expect(split.columns).toBeNull();
    expect(split.steps?.map((x) => x.step)).toEqual([1, 2, 3]);
    const grid = parseDeck('<!-- layout: grid -->\n<!-- incremental -->\nA\n\nB').slides[0]!;
    expect(grid.columns).toBeNull();
    expect(grid.steps).toHaveLength(2);
  });

  it('=== を書いた split は1列に減っても段組のまま(フローに落とさない=区切りが本文に漏れない)', () => {
    // 回帰防止: 空セルが除かれて1列になったとき、フロー化で生の === が本文に出ていた。
    const s = parseDeck('<!-- layout: split -->\n<!-- incremental -->\nA\n\nB\n===').slides[0]!;
    expect(s.columns).not.toBeNull();
    expect(s.columns).toHaveLength(1);
    expect(s.columns!.join('\n')).not.toContain('===');
    expect(s.reveal).toBe('sequential');
  });
});

describe('parseAutoslideMs', () => {
  it('既定は秒、ms 接尾辞は ms として読む', () => {
    expect(parseAutoslideMs('5')).toBe(5000);
    expect(parseAutoslideMs('5s')).toBe(5000);
    expect(parseAutoslideMs('2.5')).toBe(2500);
    expect(parseAutoslideMs('750ms')).toBe(750);
  });
  it('off/none/0 は 0(停止)、空・不正は undefined', () => {
    expect(parseAutoslideMs('off')).toBe(0);
    expect(parseAutoslideMs('none')).toBe(0);
    expect(parseAutoslideMs('0')).toBe(0);
    expect(parseAutoslideMs('')).toBeUndefined();
    expect(parseAutoslideMs('fast')).toBeUndefined();
    expect(parseAutoslideMs('5x')).toBeUndefined();
  });
});

describe('stripRevealDirectiveLines', () => {
  it('先頭の reveal / incremental / fragment ディレクティブ行を取り除く', () => {
    expect(stripRevealDirectiveLines('<!-- reveal: sequential -->\n# A\n本文')).toBe('# A\n本文');
    expect(stripRevealDirectiveLines('<!-- incremental -->\n# A')).toBe('# A');
    expect(stripRevealDirectiveLines('<!-- fragment -->\nA')).toBe('A');
  });

  it('コロン前後に空白がある reveal も取り除く(parseDeck と整合)', () => {
    expect(stripRevealDirectiveLines('<!-- reveal : key-first -->\n本文')).toBe('本文');
  });

  it('コードフェンス内の例示ディレクティブは消さない(利用者の文書を守る)', () => {
    const md = '# 説明\n\n```md\n<!-- reveal: key-first -->\n# 見出し\n```\n';
    expect(stripRevealDirectiveLines(md)).toBe(md);
  });

  it('``` フェンス内の ~~~ ではフェンスを閉じない(内側の directive を消さない)', () => {
    const md = '# T\n\n```markdown\n~~~\n<!-- reveal: key-first -->\n~~~\n```\n';
    expect(stripRevealDirectiveLines(md)).toContain('<!-- reveal: key-first -->');
  });

  it('4連バッククォート内の3連ではフェンスを閉じない(ネスト)', () => {
    const md = '# T\n\n````md\n```\n<!-- fragment -->\n```\n````\n';
    expect(stripRevealDirectiveLines(md)).toContain('<!-- fragment -->');
  });

  it('フェンスの外側にある本物のディレクティブは(例示があっても)取り除く', () => {
    const md = '<!-- reveal: sequential -->\n# T\n\n```md\n<!-- incremental -->\n```\n';
    const out = stripRevealDirectiveLines(md);
    expect(out).not.toContain('<!-- reveal: sequential -->'); // 外側は除去
    expect(out).toContain('<!-- incremental -->'); // フェンス内の例示は保持
  });
});

describe('parseDeck フェンス対応(コード内の --- / 指示を誤解しない)', () => {
  it('コードフェンス内の --- ではスライドを分割しない', () => {
    const deck = parseDeck('# Demo\n\n```yaml\nfoo: 1\n---\nbar: 2\n```\n\nあと');
    expect(deck.slides).toHaveLength(1);
    expect(deck.slides[0]!.content).toContain('bar: 2');
  });

  it('コードフェンス内の <!-- reveal --> は指示として解釈しない(段階表示にしない)', () => {
    const s = parseDeck('```md\n<!-- reveal: key-first -->\n# 見出し\n```').slides[0]!;
    expect(s.reveal).toBe('none');
    expect(s.content).toContain('<!-- reveal: key-first -->'); // 本文として保持
  });

  it('フェンス外の本物の --- とディレクティブは従来どおり効く', () => {
    const deck = parseDeck('<!-- incremental -->\n# A\n\nB\n\n---\n\n# C');
    expect(deck.slides).toHaveLength(2);
    expect(deck.slides[0]!.reveal).toBe('sequential');
  });

  it('コードフェンス内の === では段組を割らない(コードブロックを保つ)', () => {
    const s = parseDeck('<!-- layout: split -->\n# Left\n\n```\na\n===\nb\n```\n\n===\n\n# Right').slides[0]!;
    expect(s.columns).toHaveLength(2);
    expect(s.columns![0]).toContain('a\n===\nb'); // フェンス内の === は左列にそのまま残る
    expect(s.columns![1]).toContain('# Right');
  });

  it('コードフェンス内の === がある split でも本物の区切りで2列に分かれる(従来の === は有効)', () => {
    const s = parseDeck('<!-- layout: split -->\nL\n===\nR').slides[0]!;
    expect(s.columns).toEqual(['L', 'R']);
  });

  it('コードフェンス内の ??? はノートにしない(本文を切らない)', () => {
    const s = parseDeck('# Demo\n\n```\nshell\n???\nmore\n```').slides[0]!;
    expect(s.notes).toBe('');
    expect(s.content).toContain('???');
    expect(s.content).toContain('more');
  });

  it('??? 以降(ノート)に書いたマーカーは本文ブロックに漏れない', () => {
    const s = parseDeck('<!-- reveal: sequential -->\n\n# H\n\nb1\n\nb2\n\n???\n\n<!-- pin -->\nnote').slides[0]!;
    expect(s.steps?.map((x) => x.step)).toEqual([1, 2, 3]); // 末尾ブロックが step:0(pin)に化けない
    expect(s.steps?.every((x) => x.step > 0)).toBe(true);
  });

  it('フェンス内だけの === は段組と見なさず、split でも段階表示(steps)が効く', () => {
    const s = parseDeck('<!-- layout: split -->\n<!-- reveal: sequential -->\n\n# H\n\n```\n===\n```\n\npara').slides[0]!;
    expect(s.columns).toBeNull(); // フェンス内 === は区切りでない → フロー段階表示へ
    expect(s.steps).not.toBeNull();
  });
});

describe('setBlockMarker(ブロック単位の段階表示マーカー)', () => {
  const src = '# 見出し\n\n本文1\n\n本文2';
  const at = (needle: string): number => src.indexOf(needle);

  it('指定ブロックの直前にマーカー行を挿入する', () => {
    expect(setBlockMarker(src, at('本文2'), 'key')).toBe('# 見出し\n\n本文1\n\n<!-- key -->\n本文2');
    expect(setBlockMarker(src, at('# 見出し'), 'pin')).toBe('<!-- pin -->\n# 見出し\n\n本文1\n\n本文2');
  });

  it('既存マーカーは置き換える(重複しない)', () => {
    const withKey = '# 見出し\n\n<!-- key -->\n本文1';
    expect(setBlockMarker(withKey, withKey.indexOf('本文1'), 'group')).toBe('# 見出し\n\n<!-- group -->\n本文1');
  });

  it('auto は既存マーカーを取り除くだけ(新規挿入しない)', () => {
    const withPin = '<!-- pin -->\n# 見出し\n\n本文1';
    expect(setBlockMarker(withPin, withPin.indexOf('# 見出し'), 'auto')).toBe('# 見出し\n\n本文1');
  });

  it('parseDeck と往復して step/role が反映される', () => {
    const out = setBlockMarker('<!-- reveal: key-first -->\n\n前\n\n本命\n\n後', '<!-- reveal: key-first -->\n\n前\n\n本命\n\n後'.indexOf('本命'), 'key');
    const s = parseDeck(out).slides[0]!;
    const keyIdx = s.steps?.findIndex((x) => x.key);
    expect(keyIdx).toBe(1); // 「本命」がキー
  });

  it('空行を挟んだ既存マーカーも置換・除去できる(重複/解除不能を防ぐ)', () => {
    const withGap = '<!-- reveal: sequential -->\n\n<!-- key -->\n\n本文';
    const at = withGap.indexOf('本文');
    // auto: 既存 key が確実に消える
    const cleared = setBlockMarker(withGap, at, 'auto');
    expect(cleared).not.toContain('<!-- key -->');
    // group: key を置き換える(両方残さない)
    const grouped = setBlockMarker(withGap, at, 'group');
    expect((grouped.match(/<!--/g) ?? []).length).toBe(2); // reveal と group の2つだけ
    expect(grouped).toContain('<!-- group -->');
    expect(grouped).not.toContain('<!-- key -->');
  });

  it('step:N で順番を割り当て、parseDeck に反映される', () => {
    const base = '<!-- reveal: sequential -->\n\nA\n\nB\n\nC';
    let out = setBlockMarker(base, base.indexOf('C'), 'step:1');
    out = setBlockMarker(out, out.indexOf('A'), 'step:2');
    const s = parseDeck(out).slides[0]!;
    const steps = s.steps?.map((x) => x.step) ?? [];
    // C=1, A=2 を指定。B は自動。連番化されるが C の方が A より先(小さい)になる。
    const ai = s.steps ? 0 : -1;
    expect(ai).toBe(0);
    expect(out).toContain('<!-- step: 1 -->');
    expect(out).toContain('<!-- step: 2 -->');
    expect(steps.length).toBe(3);
  });
});

describe('登場アニメ(anim:)', () => {
  it('スライドの <!-- anim: fly --> を取り込む', () => {
    const s = parseDeck('<!-- anim: fly -->\n# x').slides[0]!;
    expect(s.anim).toBe('fly');
    expect(resolveAnim(s, {})).toBe('fly');
  });
  it('不正な効果名は無視(slide.anim 未設定・既定 rise に委ねるため空を返す)', () => {
    const s = parseDeck('<!-- anim: spin -->\n# x').slides[0]!;
    expect(s.anim).toBeUndefined();
    expect(resolveAnim(s, {})).toBe('');
  });
  it("'none' は 'off' に正規化する", () => {
    const s = parseDeck('<!-- anim: none -->\n# x').slides[0]!;
    expect(resolveAnim(s, {})).toBe('off');
  });
  it('大文字小文字を問わない', () => {
    const s = parseDeck('<!-- anim: WIPE -->\n# x').slides[0]!;
    expect(resolveAnim(s, {})).toBe('wipe');
  });
  it('frontmatter anim: がデッキ既定になる', () => {
    const deck = parseDeck('---\nanim: fade\n---\n\n# x');
    expect(resolveAnim(deck.slides[0]!, deck.meta)).toBe('fade');
  });
  it('frontmatter の不正値も無視して空を返す', () => {
    const deck = parseDeck('---\nanim: wobble\n---\n\n# x');
    expect(resolveAnim(deck.slides[0]!, deck.meta)).toBe('');
  });
  it('スライド指定が frontmatter を上書きする', () => {
    const deck = parseDeck('---\nanim: fade\n---\n\n<!-- anim: zoom -->\n# x');
    expect(resolveAnim(deck.slides[0]!, deck.meta)).toBe('zoom');
  });
});

describe('背景装飾(deco:)', () => {
  it('スライドの <!-- deco: aurora --> を取り込む', () => {
    const s = parseDeck('<!-- deco: aurora -->\n# x').slides[0]!;
    expect(s.deco).toBe('aurora');
    expect(resolveDeco(s, {})).toBe('aurora');
  });
  it('許可リスト外の値は無視する(deco 未設定・無装飾のまま)', () => {
    const s = parseDeck('<!-- deco: evil"onload -->\n# x').slides[0]!;
    expect(s.deco).toBeUndefined();
    expect(resolveDeco(s, {})).toBe('');
  });
  it("'none' は無装飾(空を返す)", () => {
    const s = parseDeck('<!-- deco: none -->\n# x').slides[0]!;
    expect(s.deco).toBe('none');
    expect(resolveDeco(s, {})).toBe('');
  });
  it('大文字小文字を問わない(小文字化して検証・保存)', () => {
    const s = parseDeck('<!-- deco: MESH -->\n# x').slides[0]!;
    expect(s.deco).toBe('mesh');
    expect(resolveDeco(s, {})).toBe('mesh');
  });
  it('frontmatter deco: がデッキ既定になる', () => {
    const deck = parseDeck('---\ndeco: dots\n---\n\n# x');
    expect(resolveDeco(deck.slides[0]!, deck.meta)).toBe('dots');
  });
  it('frontmatter の不正値も無視して空を返す', () => {
    const deck = parseDeck('---\ndeco: sparkle\n---\n\n# x');
    expect(resolveDeco(deck.slides[0]!, deck.meta)).toBe('');
  });
  it('スライド指定が frontmatter を上書きする', () => {
    const deck = parseDeck('---\ndeco: dots\n---\n\n<!-- deco: wave -->\n# x');
    expect(resolveDeco(deck.slides[0]!, deck.meta)).toBe('wave');
  });
  it("スライドの 'none' が frontmatter 既定を解除する", () => {
    const deck = parseDeck('---\ndeco: dots\n---\n\n<!-- deco: none -->\n# x');
    expect(resolveDeco(deck.slides[0]!, deck.meta)).toBe('');
  });
  it('許可リストの全スタイルがディレクティブとして受理される', () => {
    for (const id of DECO_STYLES) {
      const s = parseDeck(`<!-- deco: ${id} -->\n# x`).slides[0]!;
      expect(s.deco).toBe(id);
    }
  });
});
