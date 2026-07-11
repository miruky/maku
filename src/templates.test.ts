import { describe, expect, it } from 'vitest';
import { parseDeck } from './deck';
import { slideHtml } from './render';
import { themeById } from './themes';
import {
  MAKU_CHEATSHEET,
  TEMPLATES,
  buildLlmPrompt,
  llmPromptFilename,
  templateById,
} from './templates';

// deck.ts の LAYOUTS は未export のため、既知の14種をここに写して突き合わせる。
const ALL_LAYOUTS = [
  'default',
  'center',
  'title',
  'full',
  'split',
  'grid',
  'cards',
  'stats',
  'compare',
  'section',
  'quote',
  'timeline',
  'image-left',
  'image-right',
];

// deco: に書ける背景装飾(並行実装中の新機能。未知キーは無害だが、値のtypoはここで検出)。
const DECOS = [
  'aurora', 'mesh', 'dots', 'grid', 'stripes', 'wave', 'seigaiha', 'paper',
  'glass', 'corner', 'ribbon', 'rings', 'blocks', 'spotlight', 'frame', 'gradient',
];

// 各テンプレの想定枚数。--- の書き誤りやフェンス割れでの意図しない分割をここで検出する。
const EXPECTED_SLIDES: Record<string, number> = {
  business: 13,
  'tech-lt': 10,
  research: 14,
  product: 12,
  lecture: 13,
  company: 11,
};

const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

describe('TEMPLATES(テンプレギャラリー6種)', () => {
  it('6本そろい、id は期待どおりで一意', () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual([
      'business',
      'tech-lt',
      'research',
      'product',
      'lecture',
      'company',
    ]);
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(6);
    for (const t of TEMPLATES) {
      expect(t.name, t.id).toBeTruthy();
      expect(t.tagline, t.id).toBeTruthy();
      expect(t.md.trim(), t.id).toBeTruthy();
    }
  });

  it('全テンプレが parseDeck で例外なくパースでき、8枚以上・想定枚数どおり', () => {
    for (const t of TEMPLATES) {
      expect(() => parseDeck(t.md), t.id).not.toThrow();
      const deck = parseDeck(t.md);
      expect(deck.slides.length, t.id).toBeGreaterThanOrEqual(8);
      expect(deck.slides.length, t.id).toBe(EXPECTED_SLIDES[t.id]);
    }
  });

  it('meta.title があり、theme: は themeById で実在テーマに id 完全一致する', () => {
    // themeById は未知IDで既定テーマへ黙ってフォールバックするため、完全一致で検査する。
    for (const t of TEMPLATES) {
      const meta = parseDeck(t.md).meta;
      expect(meta.title, t.id).toBeTruthy();
      expect(meta.theme, t.id).toBeTruthy();
      expect(themeById(meta.theme!).id, `${t.id} の theme: ${meta.theme}`).toBe(meta.theme);
    }
  });

  it('frontmatter に deco: があり、利用可能な値である', () => {
    for (const t of TEMPLATES) {
      const deco = parseDeck(t.md).meta.deco;
      expect(deco, t.id).toBeTruthy();
      expect(DECOS, `${t.id} の deco: ${deco}`).toContain(deco);
    }
  });

  it('各テンプレが layout を3種類以上使う(parseDeck 結果の slide.layout で検査)', () => {
    for (const t of TEMPLATES) {
      const layouts = new Set(parseDeck(t.md).slides.map((s) => s.layout));
      expect(layouts.size, `${t.id}: ${[...layouts].join(',')}`).toBeGreaterThanOrEqual(3);
      for (const l of layouts) expect(ALL_LAYOUTS, t.id).toContain(l);
    }
  });

  it('md 中の <!-- layout: --> 指定がすべて有効(typo は default に落ちるため、パース結果と突き合わせて検出)', () => {
    for (const t of TEMPLATES) {
      const declared = [...t.md.matchAll(/<!--\s*layout:\s*([a-z-]+)\s*-->/g)]
        .map((m) => m[1]!)
        .sort();
      const parsed = parseDeck(t.md)
        .slides.map((s) => s.layout)
        .filter((l) => l !== 'default')
        .sort();
      expect(parsed, t.id).toEqual(declared);
    }
  });

  it('📷 画像プレースホルダが全テンプレに1つ以上ある', () => {
    for (const t of TEMPLATES) {
      expect(count(t.md, '📷'), t.id).toBeGreaterThanOrEqual(1);
    }
  });

  it('発表者ノート(???)の見本が各テンプレに2枚以上ある', () => {
    for (const t of TEMPLATES) {
      const noted = parseDeck(t.md).slides.filter((s) => s.notes !== '');
      expect(noted.length, t.id).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('テンプレ記法と render の突き合わせ(意図したレイアウトに描画される)', () => {
  it('全スライドが slideHtml で例外なく空でないHTMLになる', () => {
    for (const t of TEMPLATES) {
      const deck = parseDeck(t.md);
      deck.slides.forEach((s, i) => {
        const html = slideHtml(s, { meta: deck.meta, index: i, total: deck.slides.length });
        expect(html.length, `${t.id}#${i + 1}`).toBeGreaterThan(40);
      });
    }
  });

  it('stats スライドは大きな数値(stat-figure)を2つ以上描画する', () => {
    for (const t of TEMPLATES) {
      for (const s of parseDeck(t.md).slides.filter((x) => x.layout === 'stats')) {
        expect(count(slideHtml(s), 'stat-figure'), t.id).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('timeline スライドはイベント(tl-event)を2つ以上描画する', () => {
    for (const t of TEMPLATES) {
      for (const s of parseDeck(t.md).slides.filter((x) => x.layout === 'timeline')) {
        expect(count(slideHtml(s), 'tl-event'), t.id).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('quote スライドは出典(quote-by)を描画する(— 出典 行が正しく解釈される)', () => {
    for (const t of TEMPLATES) {
      for (const s of parseDeck(t.md).slides.filter((x) => x.layout === 'quote')) {
        expect(slideHtml(s), t.id).toContain('quote-by');
      }
    }
  });

  it('image-left/right スライドは空枠(media-fig empty)を描画し、📷 の指示文を持つ', () => {
    let found = 0;
    for (const t of TEMPLATES) {
      const media = parseDeck(t.md).slides.filter(
        (x) => x.layout === 'image-left' || x.layout === 'image-right',
      );
      for (const s of media) {
        expect(slideHtml(s), t.id).toContain('media-fig empty');
        expect(s.content, t.id).toContain('📷');
        found += 1;
      }
    }
    expect(found).toBeGreaterThanOrEqual(6); // 全テンプレに画像プレースホルダの見本がある
  });
});

describe('templateById', () => {
  it('既知の id で引ける', () => {
    for (const t of TEMPLATES) expect(templateById(t.id)).toBe(t);
  });
  it('未知の id は undefined', () => {
    expect(templateById('no-such-template')).toBeUndefined();
    expect(templateById('')).toBeUndefined();
  });
});

describe('MAKU_CHEATSHEET(LLM向け記法リファレンス)', () => {
  it('見出しがある', () => {
    expect(MAKU_CHEATSHEET).toContain('## maku 記法リファレンス');
  });

  it('14レイアウト名がすべて載っている', () => {
    for (const l of ALL_LAYOUTS) expect(MAKU_CHEATSHEET, l).toContain(l);
  });

  it('主要記法(区切り・フロントマター・段階表示・数式・図・QR・絵文字・画像オプション・ノート)を網羅する', () => {
    const tokens = [
      '---', '===', '???',
      'title:', 'theme:', 'accent:', 'header:', 'footer:', 'paginate',
      'transition:', 'anim:', 'size:', 'autoslide', 'headingDivider', 'deco:',
      'layout:', 'reveal:', 'step:', 'key-first', 'manual', 'group', 'pin',
      'toc', 'hide', 'bg:', 'on-image',
      '$$', 'KaTeX', 'mermaid', 'qr', ':smile:', 'w:240', '- [ ]', '==ハイライト==',
    ];
    for (const tok of tokens) expect(MAKU_CHEATSHEET, tok).toContain(tok);
  });

  it('全テンプレの theme の色系統がリファレンスの一覧に載っている', () => {
    for (const t of TEMPLATES) {
      const family = parseDeck(t.md).meta.theme!.split('-')[0]!;
      expect(MAKU_CHEATSHEET, `${t.id}: ${family}`).toContain(family);
    }
  });
});

describe('buildLlmPrompt', () => {
  const business = templateById('business')!;

  it('チートシートの見出し・画像依頼の指示・テンプレ本文・topic を含む', () => {
    const prompt = buildLlmPrompt(business, '新しい経費精算フローの提案');
    expect(prompt).toContain('## maku 記法リファレンス');
    expect(prompt).toContain('📷 画像をここに');
    expect(prompt).toContain('## 必要な画像');
    expect(prompt).toContain('???'); // 発表者ノートを書かせる指示
    expect(prompt).toContain(business.md.trimEnd()); // テンプレ全文が骨子として入る
    expect(prompt).toContain('````markdown'); // テンプレ内の ``` を壊さない4連フェンス
    expect(prompt).toContain('発表テーマ: 新しい経費精算フローの提案');
  });

  it('topic が空・空白のみならプレースホルダに置き換わる', () => {
    for (const topic of ['', '   ', '\n']) {
      const prompt = buildLlmPrompt(business, topic);
      expect(prompt).toContain('発表テーマ: 【ここに発表テーマを1〜3文で書いてください】');
    }
  });

  it('全テンプレで生成でき、テンプレ名が識別できる', () => {
    for (const t of TEMPLATES) {
      const prompt = buildLlmPrompt(t, 'テスト発表');
      expect(prompt, t.id).toContain(t.name);
      expect(prompt, t.id).toContain(t.md.trimEnd());
      expect(prompt.length, t.id).toBeGreaterThan(MAKU_CHEATSHEET.length + t.md.length);
    }
  });
});

describe('llmPromptFilename', () => {
  it('maku-prompt-{id}.md の形式', () => {
    expect(llmPromptFilename(templateById('business')!)).toBe('maku-prompt-business.md');
    expect(llmPromptFilename(templateById('tech-lt')!)).toBe('maku-prompt-tech-lt.md');
    for (const t of TEMPLATES) {
      expect(llmPromptFilename(t), t.id).toMatch(/^maku-prompt-[a-z][a-z-]*\.md$/);
    }
  });
});
