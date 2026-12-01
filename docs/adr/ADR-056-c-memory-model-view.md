# ADR-056: C のメモリの見せ方 — ポインタの矢印・フレームの中の箱（言語プロファイルの省略できる関数）

- ステータス: 採用（作業ブランチ `feature/multilang`。CppVisualizer の Phase 1）
- 日付: 2026-11-26

## 背景

CppVisualizer（C・C++ 版）は、このフロントエンドを言語プロファイル（ADR-055）で使う。C のポインタは「アドレス」という 1 つの値で、配列の要素・構造体のフィールド・ほかの変数を指す。また、関数の中の配列・構造体はスタック（フレームの中）にあり、2 次元配列の行や構造体の中の配列は、外の箱の中に値として入っている。

メモリ・オブジェクトのビューは JS の値の形（オブジェクト・配列はヒープにあり、変数はそれを参照する）を前提にしていて、C のポインタを箱として描くと、2 段の矢印になり、指す要素も分からなかった（CppVisualizer の phase0-report.md 3.3 節）。

## 決定

言語プロファイルの `valueModel` に、**省略できる関数を 4 つ**足す。持たない言語（JS・Python・Java）では、ビューの HTML は変わらない。

| 関数 | 意味 | 使うビュー |
|---|---|---|
| `pointer(v)` | 値が「場所を指す」値なら、指す先を返す：`{ target: 箱, key: 添字・キー }`（箱の中のマス。`key: null` なら箱の全体）か `{ variable: 名前, frame: 呼び出しの番号 \| null }`（変数）。そうでなければ `null` | メモリ（矢印）、オブジェクト（辺・タブの有効化） |
| `inFrame(v)` | 変数の値の箱を、ヒープでなく、その変数のフレームの中に描くか | メモリ |
| `embedded(v)` | 箱の中の箱を、別の箱にせず、外の箱のマスの中に描くか | メモリ |
| `stale(v)` | 解放した・スコープが終わった箱か（点線で薄く描く） | メモリ |

メモリのビュー（`views/memory-view/index.js`）：

- `pointer` があるとき（`cMemory()`）だけ、新しい描き方にする。変数の行に `data-var="呼び出しの番号|名前"`（グローバルは `global|名前`）、箱のマスに `data-cell-key` を付け、ポインタの行・マスに `data-ref-cell="箱の番号|キー"`・`data-ref-var`・`data-ref-heap`（箱の全体）を付ける。矢印は、これらの印から終点の要素を探して描く（`#arrowTarget`）。ポインタの値は `→ #1` でなく、言語プロファイルの書き方（`&a[2]`）
- `buildHeap` は、ポインタが指す箱もヒープの一覧に入れる（ポインタ自身は箱にしない）
- `inFrame` の箱はフレームの中の変数の行に、`embedded` の箱は外の箱のマスの中に描き（`.mv-inline-box`）、ヒープの側には出さない。`stale` の箱は `.mv-heap-obj--stale`
- テストのため `buildHeap` を公開した

オブジェクトのビュー（`views/object-graph/index.js`）：`pointer` の `target` を辺の先にする（変数・箱のマス）。ポインタだけを持つプログラム（連結リストの `head`）でもタブを有効にする（`hasContent`）。

## 例とテスト

C 版で見える変化の例は CppVisualizer の ADR-005 にある（`p = &a[2]` で、p から a の 2 番のマスへ矢印など）。

- `tests/utils/language-hooks.test.js`：JS のプロファイルは持たないこと、C のような値の見せ方で、ポインタの指す箱がヒープに載ること・オブジェクトのビューの辺になること
- **JS 版の表示は変わらない**：組み込みサンプル 21 本と記事の題材 29 本で、5 つのステップ位置 × 全タブの `#view-container` の HTML・コンソール・ステップ数・エラー表示を、変更前のビルド（88da21c）と比べた（PyVisualizer の `scripts/capture-js-dom.mjs`）。結果は下の追記
- Python 版（PyVisualizer のテスト 387 件）・Java 版（JavaVisualizer のテスト 466 件）もすべて通る。Java 版の全サンプル × 全タブの表示も、変更前と変更後の JSVisualizer でビルドして比べた（結果は下の追記）

## 追記（2026-11-27）：変わらないことの確認の結果

- JS 版：組み込みサンプル 21 本・記事の題材 29 本 × 5 時点 × 全タブ、3,050 件が、変更前（88da21c）のビルドとすべて一致（タブを切り替えて 600 ms 待って記録）
- Python 版：全サンプル 27 本・1,917 件、Java 版：全サンプル 30 本・2,130 件が、変更前と変更後の JSVisualizer でビルドしたサイトどうしで、すべて一致（JavaVisualizer の `capture-dom.mjs` の記録と正規化）

## 追記（2026-11-30）：どこからも指されていない箱を描く（C の解放し忘れ）

C 版で、プログラムが終わった時点に、解放し忘れた `malloc` の領域をメモリのビューに描くため（CppVisualizer の ADR-006 の追記）、次を足した。JS・Python・Java のプロファイルは持たないので、画面は変わらない。

- 言語プロファイルの値の見せ方（ValueModel）に、省略できる 2 つの関数：
  - `unreachable(event)`：変数から指されていないが、ヒープの側に描く値の配列（C：最後のイベントの、解放し忘れた箱）。メモリのビューは、変数からたどった箱のあとに、これらも載せる（`buildHeap(scopes, extra)`）。スコープが空（実行の終わり）でも、これがあればヒープを描く
  - `leaked(v)`：色を付けて描く箱か（`mv-heap-obj--leaked`。オレンジの枠）
- ビューに渡す状態（AppState）に `snapshotEvent`（変数を取り出したイベント）を足した。実行が終わると `event` は `null` になるが、変数は最後のイベントのものなので、メモリのビューは `snapshotEvent ?? event` を見る

### 変わらないことの確認

CppVisualizer の `scripts/check-siblings.mjs --all`（CppVisualizer の HAR-015 で、表示が落ち着くまで待つ取り込みにした）で、変更前（`multilang-2026.11.27`）と変更後のビルドを比べ、すべて一致：JS 版 組み込みサンプル 21 本・記事の題材 28 本（止まらない再帰で、止まるステップ数が実行のたびに変わる `06-power-nobase.json` を除く）3,479 件、Python 版 27 本・1,917 件、Java 版 30 本・2,130 件。

## 追記（2026-12-01）：HEAP の箱の番号（CppVisualizer の台帳 XR-006）

メモリのビューの HEAP の箱の見出しの `#0`・`#1`… は、ビューが変数から箱を見つけた順に振っていた（`buildHeap`）。C の連結リストでは、内側のスコープの `cur` が指す最後のノードが `#0` になり、C を学ぶ人は「確保した順番」と読みやすい（CppVisualizer のマニュアルには「確保した順番ではありません」と断っていた）。

- **決定**：言語プロファイルの値の見せ方に、省略できる関数 `heapOrder(v)`（箱を並べる鍵の数。なければ `null`）を足す。持つ言語では、`buildHeap` が見つけ終えた箱を鍵の順に並べ、番号（`id`・マスの `heapId`・`refMap`）を振り直す。鍵のない箱は、鍵のある箱のあとに見つけた順で置く。C は確保した順の番号（`__c.id`）を返し、`#0` が最初に確保した箱になる。持たない言語（JS・Python・Java）は見つけた順のまま
- **確かめ方**：`tests/utils/language-hooks.test.js`（持つ・持たない・鍵のない箱。直す前の `buildHeap` で失敗する）、CppVisualizer の `tests/ui-memory.test.js`（`19_linked_list` で `#0` が `value: 1`）、JS・Python・Java の画面が変わらないこと（CppVisualizer の `check-siblings.mjs --all`）

## 追記（2026-12-01）：派生クラスの箱のフィールドのまとまり（CppVisualizer の台帳 XR-008）

C++ の派生クラスのオブジェクトは、基底クラスのフィールドと自分のフィールドを平らに並べて持つ。メモリのビューの箱も区別せずに並べていたので、どのフィールドが基底クラスから受け継いだものか分からなかった（gdb は `{<Animal> = {name = "Tama"}, lives = 9}` と入れ子にして見せる）。

```text
class Cat : public Animal { int lives; … };   Cat c("Tama");
表示される：Cat c の箱が  [Animal  name: "Tama"]  [Cat  lives: 9]  （クラスの名前を添えた点線の枠）
基底クラスのないクラス（Animal a）・C の構造体は、これまでどおり枠なし
```

- **決定**：言語プロファイルの値の見せ方に、省略できる関数 `fieldGroups(v)`（`[{ label, keys }]` か `null`）を足す。持つ言語では、メモリのビューが箱のマス（`#cellsHtml`。フレームの中の箱・ヒープの箱・中に描く箱のどれも）を、まとまりごとに `.mv-field-group`（`data-group` にクラスの名前）で囲み、`.mv-field-group-label` にクラスの名前を書く。マスの印（`data-cell-key`）は変えないので、矢印の先は変わらない。持たない言語（JS・Python・Java）は従来どおり
- **確かめ方**：CppVisualizer の `tests/ui-memory.test.js`（`41_inheritance` の `Cat c`・`Dog d`・`Animal a`・ヒープの `new Cat`）と `tests/adr-examples.test.js`（ADR-011 例 12）。どちらも直す前のコードで失敗することを確かめた。JS・Python・Java の画面が変わらないこと（`check-siblings.mjs --all`）

## 追記（2026-12-01）：文字列リテラルを Static の小見出しの下に（CppVisualizer の台帳 XR-003）

C の文字列リテラルは静的な領域にあり、ヒープではないが、`malloc` の領域と同じ HEAP の欄に描いていた。

```text
const char *msg = "hi";   int *a = malloc(sizeof(int) * 2);
表示される：右の欄の Heap に malloc int [2]、その下の小見出し Static に string literal char [3]
```

- **決定**：言語プロファイルの値の見せ方に、省略できる関数 `heapSection(v)`（区分の名前か `null`）を足す。持つ言語では、メモリのビューが、区分のある箱を HEAP の箱のあとに、区分の小見出し（`.mv-heap-section-title`。文言は `memoryview-section-<区分>`。C は `static` → `Static`）の下の `.mv-heap-section` に描く。欄を 3 つにすると幅が狭くなるので、右の欄の中で分ける。箱の番号・矢印の先は変わらない。持たない言語（JS・Python・Java）は従来どおり
- **確かめ方**：CppVisualizer の `tests/ui-memory.test.js`（直す前の画面で失敗することを確かめた）、JS・Python・Java の画面が変わらないこと（`check-siblings.mjs --all`）
