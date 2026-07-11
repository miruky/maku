---
title: layouts-fixture
size: 16:9
header: 検証ヘッダ
footer: 検証フッタ — maku export audit
paginate: true
---

## 目次

<!-- toc -->

???
目次スライドのノート。PPTX の notesSlide に入るはず。

---

## 標準レイアウト

これは default レイアウトの本文です。**強調**と*イタリック*、`インラインコード`を含みます。

- 箇条書き 1
- 箇条書き 2
- 箇条書き 3

???
default スライドのノート(発表者用)。

---

<!-- layout: center -->

# 中央寄せの見出し

center レイアウトの本文。

---

<!-- layout: title -->

# maku 検証デッキ

## エクスポート監査のためのタイトルスライド

---

<!-- layout: full -->

# フル画面レイアウト

余白を最小にした full レイアウトの本文です。

---

<!-- layout: split -->

## 左の段

左側の本文。

- 左の項目 A
- 左の項目 B

===

## 右の段

右側の本文。

1. 右の項目 1
2. 右の項目 2

---

<!-- layout: grid -->

### セル A

グリッド 1 番目。

===

### セル B

グリッド 2 番目。

===

### セル C

グリッド 3 番目。

===

### セル D

グリッド 4 番目。

---

<!-- layout: cards -->

# カードの柱

===

### カード A

要点をまとめた説明文。

===

### カード B

もうひとつの説明文。

===

### カード C

三枚目のカード。

---

<!-- layout: stats -->

#### 継続率

98.6%

前年比 +2.1pt

#### 導入社数

1,240

累計

#### 満足度

4.7

5点満点

---

<!-- layout: compare -->

### A 案

- 速い
- 安い

===

### B 案

- 丁寧
- 確実

---

<!-- layout: section -->

02

===

# セクションの扉

===

ここから第2章が始まります。

---

<!-- layout: quote -->

大切なものは、目に見えない。

— サン=テグジュペリ『星の王子さま』

---

<!-- layout: timeline -->

# 沿革

- 2019 === プロジェクト開始
- 2021 === 正式公開
- 2023 === v2 リリース
- 2026 === エクスポート監査

---

<!-- layout: image-left -->

![検証画像(縞)](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAtElEQVR42u3YMQ3DABAEwWVgDgYadMaS3gxMwDoAyUhfXrXNS9P3c77efR2v92/71Nn71Nn71Nn71Nn71Nn71Nn71Nn71Nn71Nn71Nn71Nn71Nn71Nn71Nn71Nn71OFBPIgH8SAexIN4EA9ShwfxIB7Eg3gQD+JBPEgdHsSDeBAP4kE8iAfxID+OB/EgHsSDeBAP4kE8iAepw4N4EA/iQTyIB/EgHqQOD+JBPIgH8SAe9BP7B6FqekpuIHkGAAAAAElFTkSuQmCC)

## 画像が左

本文は右側に流れます。画像は data: URI なのでオフラインでも確実に出ます。

---

<!-- layout: image-right -->
<!-- header: このスライドだけのヘッダ -->
<!-- footer: このスライドだけのフッタ -->

## 画像が右

ヘッダ・フッタをスライド個別に上書きしています。

![検証画像(縞・緑)](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAtElEQVR42u3YMQ3DABAEwUVhGOYWEOYRQAZlAtYBSEb68qptXpqO7/V65/15vX/bp87ep87ep87ep87ep87ep87ep87ep87ep87ep87ep87ep87ep87ep87ep87epw4P4kE8iAfxIB7Eg3iQOjyIB/EgHsSDeBAP4kHq8CAexIN4EA/iQTyIB/lxPIgH8SAexIN4EA/iQTxIHR7Eg3gQD+JBPIgH8SB1eBAP4kE8iAfxoJ/YPzksydLP2F8oAAAAAElFTkSuQmCC)

---

<!-- hide -->

## 隠しスライド

この文言が書き出し・印刷・一覧に現れたらバグ(HIDDEN SHOULD NOT APPEAR)。
