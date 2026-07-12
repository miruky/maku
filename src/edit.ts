// view側(描画済みスライド)の編集内容を、元のMarkdownブロックへ書き戻すためのシリアライザ。
// renderMarkdown が生成する範囲のHTML(見出し・段落・リスト・引用・表・コード・強調等)を
// 対象に、対応するMarkdownを再構成する。双方向編集の「view → md」方向を担う。

const ELEMENT = 1;
const TEXT = 3;

// frontmatter のキーを追加・置換・削除する純関数。テーマモーダルの背景装飾(deco)ピッカーなど、
// UI からデッキ既定を書き換える操作が使う。frontmatter の判定は deck.ts の extractFrontmatter と
// 同じ(1行目が正確に `---`、以降で最初に /^---/ にマッチする行が閉じ)。
// - value が 'none' または空 … キー行を削除する(行が無ければ入力をそのまま返す)
// - frontmatter が無い文書に設定 … 先頭に frontmatter を新設する
// - 既存のキー行がある … 最初の行を置換し、重複行は取り除く(deck.ts は後勝ちで取り込むため、
//   置換後に古い行が残ると値が割れる)
// key は英数字とハイフンのみを想定(deck.ts が受理するキー形式。正規表現に埋め込むため)。
export function upsertFrontmatterKey(md: string, key: string, value: string): string {
  const remove = value === 'none' || value.trim() === '';
  const lines = md.split('\n');
  const keyRe = new RegExp(`^${key}\\s*:`, 'i');
  let close = -1;
  if (lines[0] === '---') {
    for (let i = 1; i < lines.length; i += 1) {
      if (/^---/.test(lines[i]!)) {
        close = i;
        break;
      }
    }
  }
  if (close === -1) {
    // frontmatter なし。削除は無変更、設定は先頭に新設する。
    if (remove) return md;
    return `---\n${key}: ${value}\n---\n\n${md}`;
  }
  const out: string[] = [];
  let done = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (i > 0 && i < close && keyRe.test(lines[i]!.trim())) {
      if (!remove && !done) {
        out.push(`${key}: ${value}`);
        done = true;
      }
      continue; // 削除対象、または置換済みの重複行は落とす
    }
    if (i === close && !remove && !done) {
      out.push(`${key}: ${value}`); // キー行が無ければ閉じ --- の直前に追加
      done = true;
    }
    out.push(lines[i]!);
  }
  return out.join('\n');
}

// インライン要素をMarkdownへ。テキストはそのまま、装飾は記法に戻す。
export function inlineToMd(node: Node): string {
  if (node.nodeType === TEXT) return node.textContent ?? '';
  if (node.nodeType !== ELEMENT) return '';
  const el = node as Element;
  // 段階表示の番号バッジなど、本文ではないオーバーレイ用要素は無視する(誤って直列化しない)。
  if (el.classList.contains('step-badge')) return '';
  // 数式は KaTeX 描画後に中身が別物になるため、元の TeX(data-tex)から $…$ を復元する。
  if (el.classList.contains('math-inline')) return '$' + (el.getAttribute('data-tex') ?? '') + '$';
  const kids = (): string => Array.from(el.childNodes).map(inlineToMd).join('');
  switch (el.tagName) {
    case 'BR':
      return '\n';
    case 'STRONG':
    case 'B':
      return `**${kids()}**`;
    case 'EM':
    case 'I':
      return `*${kids()}*`;
    case 'DEL':
    case 'S':
    case 'STRIKE':
      return `~~${kids()}~~`;
    case 'MARK':
      return `==${kids()}==`;
    // 上付き/下付きは英数記号のみ往復可能。空白等で記法に戻せない中身(編集で混入)は
    // 壊れた ~ / ^ を残さず素のテキストにフォールバックする(再パースで打消し等に化けない)。
    case 'SUP': {
      const k = kids();
      return /^[0-9A-Za-z+\-().]+$/.test(k) ? `^${k}^` : k;
    }
    case 'SUB': {
      const k = kids();
      return /^[0-9A-Za-z+\-().]+$/.test(k) ? `~${k}~` : k;
    }
    case 'CODE':
      return '`' + (el.textContent ?? '') + '`';
    case 'A':
      return `[${kids()}](${el.getAttribute('href') ?? ''})`;
    case 'IMG':
      return `![${el.getAttribute('alt') ?? ''}](${el.getAttribute('src') ?? ''})`;
    // contenteditable が改行で挿入しがちなブロック要素は改行として扱う。
    case 'DIV':
    case 'P':
      return (el.previousSibling ? '\n' : '') + kids();
    default:
      return kids();
  }
}

function inlineChildren(el: Element): string {
  return Array.from(el.childNodes).map(inlineToMd).join('');
}

// 描画済みのブロック要素1つを、対応するMarkdownへ戻す。
export function blockToMd(el: Element): string {
  const tag = el.tagName;
  // ブロック数式は data-tex から $$…$$ を復元(KaTeX 描画後の中身を直列化しない)。
  if (el.classList.contains('math-block')) return '$$\n' + (el.getAttribute('data-tex') ?? '') + '\n$$';
  // Mermaid 図は data-mermaid から ```mermaid フェンスを復元(SVG描画後の中身を直列化しない)。
  if (el.classList.contains('mermaid-block'))
    return '```mermaid\n' + (el.getAttribute('data-mermaid') ?? '') + '\n```';
  // QR は data-qr から ```qr フェンスを復元(SVG描画後の中身を直列化しない)。
  if (el.classList.contains('qr-block'))
    return '```qr\n' + (el.getAttribute('data-qr') ?? '') + '\n```';
  if (/^H[1-6]$/.test(tag)) {
    const level = Number(tag[1]);
    return '#'.repeat(level) + ' ' + inlineChildren(el).trim();
  }
  if (tag === 'UL' || tag === 'OL') return listToMd(el, 0);
  if (tag === 'BLOCKQUOTE') return blockquoteToMd(el);
  if (tag === 'TABLE') return tableToMd(el);
  if (tag === 'PRE') return preToMd(el);
  // P やその他は段落として扱う(<br> は改行)。
  return inlineChildren(el).replace(/\n+$/, '').trim();
}

function listToMd(listEl: Element, depth: number): string {
  const ordered = listEl.tagName === 'OL';
  const pad = '  '.repeat(depth);
  const lines: string[] = [];
  let n = 1;
  for (const li of Array.from(listEl.children)) {
    if (li.tagName !== 'LI') continue;
    const marker = ordered ? `${n}.` : '-';
    n += 1;
    const label = li.querySelector(':scope > label.task');
    if (label) {
      const cb = label.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
      const mark = cb && cb.checked ? 'x' : ' ';
      const text = Array.from(label.childNodes)
        .filter((c) => !(c.nodeType === ELEMENT && (c as Element).tagName === 'INPUT'))
        .map(inlineToMd)
        .join('')
        .trim();
      lines.push(`${pad}${marker} [${mark}] ${text}`);
      continue;
    }
    const nested: Element[] = [];
    const inlineNodes: Node[] = [];
    for (const c of Array.from(li.childNodes)) {
      if (c.nodeType === ELEMENT && ((c as Element).tagName === 'UL' || (c as Element).tagName === 'OL')) {
        nested.push(c as Element);
      } else {
        inlineNodes.push(c);
      }
    }
    const text = inlineNodes.map(inlineToMd).join('').trim();
    lines.push(`${pad}${marker} ${text}`);
    for (const nl of nested) lines.push(listToMd(nl, depth + 1));
  }
  return lines.join('\n');
}

function blockquoteToMd(el: Element): string {
  const blockChildren = Array.from(el.children).filter((c) => c.nodeType === ELEMENT);
  const inner = blockChildren.length
    ? blockChildren.map((c) => blockToMd(c)).join('\n\n')
    : inlineChildren(el).trim();
  return inner
    .split('\n')
    .map((l) => (l ? `> ${l}` : '>'))
    .join('\n');
}

function cellAlign(cell: Element): string {
  const s = cell.getAttribute('style') ?? '';
  if (/center/.test(s)) return ':-:';
  if (/right/.test(s)) return '--:';
  if (/left/.test(s)) return ':--';
  return '---';
}

function cellText(cell: Element): string {
  return inlineChildren(cell).replace(/\|/g, '\\|').trim();
}

function tableToMd(table: Element): string {
  const ths = Array.from(table.querySelectorAll('thead th'));
  const header = '| ' + ths.map(cellText).join(' | ') + ' |';
  const sep = '| ' + ths.map(cellAlign).join(' | ') + ' |';
  const rows = Array.from(table.querySelectorAll('tbody tr')).map(
    (tr) => '| ' + Array.from(tr.children).map(cellText).join(' | ') + ' |',
  );
  return [header, sep, ...rows].join('\n');
}

function preToMd(pre: Element): string {
  const lang = pre.getAttribute('data-lang') ?? '';
  // フェンス情報文字列(title=app.ts {lineNumbers} 等)を原文へ戻す(編集の往復で失わないため)。
  const meta = pre.getAttribute('data-meta') ?? '';
  const code = pre.querySelector('code');
  // textContent だと contenteditable が改行に入れる <div>/<br> が潰れて行が連結してしまう。
  // inlineToMd は BR/DIV/P を改行へ写すので、それで本来の改行を保つ。
  const text = code ? Array.from(code.childNodes).map(inlineToMd).join('') : '';
  return '```' + lang + (meta ? ' ' + meta : '') + '\n' + text.replace(/\n$/, '') + '\n```';
}
