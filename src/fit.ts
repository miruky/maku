// 内容がスライドの枠からはみ出すとき、本文(.slide-body)を等比縮小して収める(縮小のみ・拡大しない)。
// すべて cqh/cqw 基準で組まれているので「はみ出し比」は表示サイズに依存せず一定 → 一度計算すれば
// どの表示サイズ・書き出し寸法でも有効。段階表示で隠れたブロックも opacity:0 で場所を取るため、
// 計測は現在の表示ステップに左右されない(発表中にスケールが揺れない)。
//
// DOM の実レイアウトを測るためブラウザ専用。レイアウトを持たない環境(jsdom 等)では
// clientHeight/scrollHeight が 0 になり、ガードにより何もしない(安全)。
export function fitSlideBody(slide: HTMLElement): void {
  const body = slide.querySelector<HTMLElement>('.slide-body');
  if (!body) return;
  // まず素のサイズで測るため、前回のスケールを解除する。
  body.style.transform = '';
  body.style.transformOrigin = '';
  const cs = getComputedStyle(slide);
  const padX = parseFloat(cs.paddingLeft || '0') + parseFloat(cs.paddingRight || '0');
  const padY = parseFloat(cs.paddingTop || '0') + parseFloat(cs.paddingBottom || '0');
  const availW = slide.clientWidth - padX;
  const availH = slide.clientHeight - padY;
  if (availW <= 0 || availH <= 0) return;
  const needW = body.scrollWidth;
  const needH = body.scrollHeight;
  if (needW <= 0 || needH <= 0) return;
  const scale = Math.min(1, availW / needW, availH / needH);
  // ごく僅かなはみ出しは無視(端数で常時スケールしてにじませない)。
  if (scale < 0.995) {
    // .slide は flex-direction:column で、既定は justify-content:flex-start(本文は上詰め)。
    // layout-center/layout-title は justify-content:center(本文は縦中央寄せ)。
    // flex の位置決めは(transform を無視した)縮小前の自然な高さで計算されるため、
    // 中央寄せレイアウトで本文が枠を大きく超えると、本文の中心は枠の中心と一致するが、
    // 天地はそこから自然な高さの半分ずつはみ出た位置になる。transform-origin を
    // 'top center' のまま縮小すると天辺(はみ出た側)を固定して縮むため、見出しなどの
    // 上端がスライド物理上端(y=0)より上に取り残されて上半分が切れる
    // (toc+layout:center の組み合わせで確認)。中央寄せレイアウトでは本文中心が
    // 既に枠の中心と一致しているため、'center center' を起点に縮めれば天地とも
    // 対称に縮み、枠内に正しく収まる(上詰めレイアウトは従来通り 'top center' のまま
    // 見出しを上端に固定して下側だけ縮める)。
    const centered = cs.justifyContent === 'center';
    body.style.transformOrigin = centered ? 'center center' : 'top center';
    body.style.transform = `scale(${scale.toFixed(4)})`;
  }
}

// スケールを解除する(直接編集に戻るときなど、素のサイズで扱いたい場合)。
export function clearFit(slide: HTMLElement): void {
  const body = slide.querySelector<HTMLElement>('.slide-body');
  if (!body) return;
  body.style.transform = '';
  body.style.transformOrigin = '';
}
