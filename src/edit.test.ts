// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown';
import { parseDeck } from './deck';
import { blockToMd, upsertFrontmatterKey } from './edit';

// Markdown → 描画HTML → Markdown が安定する(往復しても変わらない)ことを確かめる。
function first(md: string): Element {
  const div = document.createElement('div');
  div.innerHTML = renderMarkdown(md);
  return div.firstElementChild!;
}

describe('blockToMd(view → md)', () => {
  it('見出し', () => {
    expect(blockToMd(first('## まとめ'))).toBe('## まとめ');
    expect(blockToMd(first('# 表題'))).toBe('# 表題');
  });

  it('段落と装飾', () => {
    expect(blockToMd(first('**太字** と *斜体* と `コード`'))).toBe('**太字** と *斜体* と `コード`');
    expect(blockToMd(first('~~消~~ も残す'))).toBe('~~消~~ も残す');
  });

  it('ハイライト/上付き/下付きを往復で保つ', () => {
    expect(blockToMd(first('==重要== な点'))).toBe('==重要== な点');
    expect(blockToMd(first('面積は x^2^ です'))).toBe('面積は x^2^ です');
    expect(blockToMd(first('水は H~2~O'))).toBe('水は H~2~O');
  });

  it('記法に戻せない上付き/下付き(空白混入など)は壊れた ~/^ を残さずプレーンに落とす', () => {
    // 編集で sub/sup の中身に空白が入ると ~x~/^x^ 記法では表せない。素のテキストへ。
    const p = document.createElement('p');
    p.innerHTML = 'H<sub>2 と 3</sub>O';
    expect(blockToMd(p)).toBe('H2 と 3O');
    const p2 = document.createElement('p');
    p2.innerHTML = 'x<sup>n m</sup>';
    expect(blockToMd(p2)).toBe('xn m');
    // 落とした結果が打消し ~~ や別記法に化けないこと。
    expect(blockToMd(p)).not.toContain('~');
  });

  it('リンク', () => {
    expect(blockToMd(first('[名](https://e.com)'))).toBe('[名](https://e.com)');
  });

  it('箇条書き(入れ子)', () => {
    const md = '- 親\n  - 子\n- 親2';
    expect(blockToMd(first(md))).toBe(md);
  });

  it('番号付き', () => {
    expect(blockToMd(first('1. 一\n2. 二'))).toBe('1. 一\n2. 二');
  });

  it('タスクリスト(チェック状態を保つ)', () => {
    const md = '- [x] 完了\n- [ ] 未了';
    expect(blockToMd(first(md))).toBe(md);
  });

  it('表(配置を保つ)', () => {
    expect(blockToMd(first('| 名 | 値 |\n|:--|--:|\n| a | 1 |'))).toBe(
      '| 名 | 値 |\n| :-- | --: |\n| a | 1 |',
    );
  });

  it('引用', () => {
    expect(blockToMd(first('> 引用文'))).toBe('> 引用文');
  });

  it('コードブロック', () => {
    const md = '```ts\nconst a = 1;\n```';
    expect(blockToMd(first(md))).toBe(md);
  });

  it('コードfenceの情報文字列(title=/lineNumbers)を往復で保つ(回帰防止)', () => {
    const md = '```ts title=app.ts lineNumbers\nconst a = 1;\n```';
    expect(blockToMd(first(md))).toBe(md);
  });

  it('コピーボタン(.code-copy)は <code> 外なので往復で混入しない', () => {
    const md = '```js\nconst a = 1;\nfn();\n```';
    const pre = first(md);
    expect(pre.querySelector('.code-copy')).not.toBeNull(); // 描画にはボタンがある
    expect(blockToMd(pre)).toBe(md); // でも原文には出てこない
  });

  it('数式(インライン/ブロック)を data-tex から往復で保つ', () => {
    expect(blockToMd(first('$$\nE = mc^2\n$$'))).toBe('$$\nE = mc^2\n$$');
    expect(blockToMd(first('式 $a^2$ だ'))).toBe('式 $a^2$ だ');
  });

  it('Mermaid 図を data-mermaid から ```mermaid 往復で保つ', () => {
    const md = '```mermaid\ngraph TD\n  A-->B\n```';
    const block = first(md);
    expect(block.classList.contains('mermaid-block')).toBe(true);
    expect(blockToMd(block)).toBe(md);
  });

  it('QR を data-qr から ```qr 往復で保つ', () => {
    const md = '```qr\nhttps://example.com/maku?a=1&b=2\n```';
    const block = first(md);
    expect(block.classList.contains('qr-block')).toBe(true);
    expect(blockToMd(block)).toBe(md);
  });

  it('行ハイライト({2})+複数行コメントのコードを往復ロスレスで保つ', () => {
    const md = '```ts {2}\nconst a = 1;\n/* multi\nline */\nconst b = 2;\n```';
    const block = first(md);
    expect(block.querySelector('.cl-hl')).not.toBeNull(); // 行ラップされている
    expect(blockToMd(block)).toBe(md); // 改行・コメント・メタ({2})まで完全復元
  });

  it('段階表示の番号バッジは本文に直列化しない', () => {
    // 回帰防止: 編集中に付く .step-badge の数字が見出し/段落に混入し Markdown が壊れていた。
    const h = first('# 表題');
    const badge = document.createElement('span');
    badge.className = 'step-badge';
    badge.textContent = '1';
    h.appendChild(badge);
    expect(blockToMd(h)).toBe('# 表題');
    const p = first('本文です');
    const b2 = document.createElement('span');
    b2.className = 'step-badge';
    b2.textContent = '常';
    p.appendChild(b2);
    expect(blockToMd(p)).toBe('本文です');
  });
});

describe('upsertFrontmatterKey(frontmatter の追加・置換・削除)', () => {
  const doc = '---\ntitle: 提案\ntheme: ai-hiru-mincho\n---\n\n# 表紙\n';

  it('既存キーの行を置換する', () => {
    expect(upsertFrontmatterKey('---\ndeco: dots\n---\n\n# A\n', 'deco', 'aurora')).toBe(
      '---\ndeco: aurora\n---\n\n# A\n',
    );
  });

  it('キーが無ければ閉じ --- の直前に追加する', () => {
    expect(upsertFrontmatterKey(doc, 'deco', 'aurora')).toBe(
      '---\ntitle: 提案\ntheme: ai-hiru-mincho\ndeco: aurora\n---\n\n# 表紙\n',
    );
  });

  it('frontmatter が無い文書には先頭に新設する', () => {
    expect(upsertFrontmatterKey('# 表紙\n\n本文\n', 'deco', 'aurora')).toBe(
      '---\ndeco: aurora\n---\n\n# 表紙\n\n本文\n',
    );
    expect(upsertFrontmatterKey('', 'deco', 'aurora')).toBe('---\ndeco: aurora\n---\n\n');
  });

  it("value='none' は既存キー行を削除する", () => {
    expect(upsertFrontmatterKey('---\ntitle: t\ndeco: dots\n---\n\n# A\n', 'deco', 'none')).toBe(
      '---\ntitle: t\n---\n\n# A\n',
    );
  });

  it("value='none' でキー行が無ければ無変更(frontmatter の有無どちらも)", () => {
    expect(upsertFrontmatterKey(doc, 'deco', 'none')).toBe(doc);
    expect(upsertFrontmatterKey('# A\n', 'deco', 'none')).toBe('# A\n');
  });

  it('空値も削除として扱う', () => {
    expect(upsertFrontmatterKey('---\ndeco: dots\n---\n\n# A\n', 'deco', '')).toBe('---\n---\n\n# A\n');
  });

  it('大文字・空白ゆれの既存行も同じキーとして置換する(deck.ts は小文字化して取り込む)', () => {
    expect(upsertFrontmatterKey('---\nDeco : dots\n---\n\n# A\n', 'deco', 'grid')).toBe(
      '---\ndeco: grid\n---\n\n# A\n',
    );
  });

  it('重複キー行は1本にまとめる(後勝ち取り込みで値が割れないように)', () => {
    expect(upsertFrontmatterKey('---\ndeco: dots\ntitle: t\ndeco: wave\n---\n\n# A\n', 'deco', 'aurora')).toBe(
      '---\ndeco: aurora\ntitle: t\n---\n\n# A\n',
    );
  });

  it('本文中の --- 区切りや deco: と書かれた本文行には触れない', () => {
    const md = '---\ntitle: t\n---\n\n# A\n\n---\n\ndeco: これは本文\n';
    expect(upsertFrontmatterKey(md, 'deco', 'aurora')).toBe(
      '---\ntitle: t\ndeco: aurora\n---\n\n# A\n\n---\n\ndeco: これは本文\n',
    );
  });

  it('閉じの無い先頭 --- は frontmatter とみなさず、新設側に倒す(deck.ts と同じ判定)', () => {
    expect(upsertFrontmatterKey('# A', 'deco', 'aurora')).toBe('---\ndeco: aurora\n---\n\n# A');
  });

  it('書き換え結果を parseDeck が正しく取り込む(統合往復)', () => {
    const set = upsertFrontmatterKey(doc, 'deco', 'aurora');
    expect(parseDeck(set).meta.deco).toBe('aurora');
    const cleared = upsertFrontmatterKey(set, 'deco', 'none');
    expect(parseDeck(cleared).meta.deco).toBeUndefined();
    expect(cleared).toBe(doc);
  });
});
