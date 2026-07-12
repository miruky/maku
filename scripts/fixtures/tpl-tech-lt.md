---
title: 5分でわかる〇〇
theme: sumi-yoru-gothic
deco: grid
anim: fly
transition: fade
paginate: true
---

<!-- layout: title -->

# 5分でわかる〇〇

## 明日から使える△△の話

@your_handle | 2026-07 社内LT

---

<!-- layout: center -->

# みなさん、□□で消耗していませんか？

???
挙手をお願いして聴衆を巻き込む。

---

<!-- layout: stats -->

## 数字でみる□□のつらさ

===

#### ビルド待ち
4.5分
1回あたり(体感は無限)

===

#### 1日の回数
30回
合計2時間超が消える

===

#### 集中の戻り
23分
中断からの回復時間

---

<!-- layout: center -->
<!-- reveal: sequential -->

# 〇〇とは

- ひとことで言うと「△△を自動化する仕組み」
- 設定ファイル1枚で動く
- 既存プロジェクトに後付けできる

---

<!-- layout: center -->

## 使い方は3行

```bash
npm install -D example-tool
npx example-tool init
npx example-tool run
```

設定より規約。まず動かして、あとから調整。

---

<!-- layout: split -->

## 仕組み

変更のあったモジュールだけを
依存グラフから逆引きして処理します。

===

```mermaid
flowchart TD
  A[変更検知] --> B{依存グラフ}
  B --> C[影響範囲だけ再ビルド]
  C --> D[キャッシュ保存]
```

---

<!-- layout: compare -->

### Before

- フルビルド 4.5分
- CIの順番待ち
- 「ビルド中です」が口癖

===

### After

- 差分ビルド 12秒
- PRごとに並列実行
- レビューが先に終わる

---

<!-- layout: image-right -->

## 実際の画面

- 変更ファイルと影響範囲が色分けされる
- 遅いタスクはひと目で特定できる

> 📷 画像をここに: ツール実行結果のターミナルかダッシュボードのスクリーンショット(ダーク系)。右の空き枠へドラッグ&ドロップ

---

<!-- layout: quote -->

計測せずに最適化するな。**まず測れ。**

— 先人の教え

---

<!-- layout: center -->

# まとめ: 今日から試せます

- リポジトリ: `github.com/example/tool`
- 質問は #tech-lt チャンネルへ

```qr
https://github.com/example/tool
```

???
時間が余ったらデモ。余らなければQRを示して終わる。
