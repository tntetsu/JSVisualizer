# ADR-057: 配列のビューで、配列の中を指す値（C のポインタ）を見せる（言語プロファイルの省略できる関数）

- ステータス: 採用（作業ブランチ `feature/multilang`。CppVisualizer の ADR-008）
- 日付: 2026-11-30

## 背景

配列のビュー（Arrays）と実行トレースの「配列」列（ADR-037・ADR-048）は、値が配列（`Array.isArray`）の変数だけを配列として描く。C では、`int *a = malloc(…)` の `a` も、配列を受け取る関数の引数（`int arr[]` は先頭の要素へのポインタ）も、ポインタという 1 つの値なので配列にならない。引数の `arr` は呼び出し元の同じ名前の配列を隠すので、バブルソートの関数の中で、配列タブが「この時点ではこの配列は使えません」になっていた。

また、マス目は `kind` が `'string'` の値を JS の文字列として書いていたので、C の `char`（文字の値のオブジェクト）が `ct Ob` と表示されていた。

## 決定

言語プロファイルの `valueModel` に、**省略できる関数を 2 つ**足す。持たない言語（JS・Python・Java）では、ビューの HTML は変わらない。

| 関数 | 意味 |
|---|---|
| `arrayView(v)` | 配列ではない値が、配列の中の位置を指すなら `{ array, index }`。そうでなければ `null` |
| `sameArray(a, b)` | 2 つの配列が同じ箱か（既定は `===`。C はトレースの時点ごとの複製をまたいで、箱の番号で比べる） |

`utils/array-grid.js`：

- `arrayVarNamesIn(envMaps)`：配列として描く変数の名前。値が配列のことがある変数と、**実行の間ずっと `arrayView` の `index` が 0 の変数**
- `resolveArray(v)`：配列そのもの、または先頭を指す値の配列
- `detectPointerVars`：配列の中を指す値（`arrayView`）で、`sameArray` がその配列と答えるものを、**添字に使われていなくても**印にする（途中を指すポインタ `p = a + 2`）
- `renderArrayGrid`：`kind` が `'string'` で JS の文字列でない値は、`literal(v)` で書く

`views/color-box/index.js`（Arrays）と `views/exec-trace/index.js`（「配列」列）は、上の関数で配列と印を決める。Arrays の `hasContent` も同じ判定にする（スコープごとに調べるのは従来どおり）。

## 確かめたこと

- JS 版・Python 版・Java 版の画面が変わらないこと：CppVisualizer の `scripts/check-siblings.mjs --all`
- `tests/utils/language-hooks.test.js`：JS のプロファイルでは従来どおり、C のような見せ方では先頭を指す変数を配列に・途中を指す変数を印に・別の時点の複製でも同じ箱なら印に、`char` の書き方

## 追記（2026-12-01）：構造体の配列のマスの幅（CppVisualizer の台帳 XR-007）

C 版の `11_sort_structs`・`33_struct` の配列タブで、構造体の要素のマスが 1 つ 450px ほどの正方形になり、画面に収まらなかった。マスの幅は要素の文字数から見積もる（`#cellWidth`）。見積もり（`formatObjectPlain`）は入れ子をすべてたどり、構造体の中の `char name[8]` を 1 文字ずつ数えていた。マスに描く `formatValue()` は、入れ子を `{…}` と省き（`Student{name: {…}, score: 82}`）、項目を 4 つ・要素を 8 つまでにする。

- **決定**：見積もりを、マスに描く `formatValue()` の HTML から文字だけを取り出した長さにする（`renderedTextLength`）。入れ子のない要素（JS の `{name: 'Alice', score: 90}` など）は、これまでの見積もりと同じ長さになる。入れ子のある要素だけ、描く文字に合わせて狭くなる
- **確かめ方**：CppVisualizer の `tests/ui-arrays.test.js`（ADR-008 の追記。マスが 260px 未満で、文字がはみ出さない。直す前の画面では 454px で失敗する）。JS・Python・Java の全サンプルと記事の題材の表示が変わらないこと（CppVisualizer の `node scripts/check-siblings.mjs --all`）
