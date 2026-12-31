# 引継ぎ（feature/multilang）

この文書には、作業ブランチ `feature/multilang`（言語プロファイルの画面。PyVisualizer・JavaVisualizer・CppVisualizer・GoVisualizer が使う）の**今の状態だけ**を書く。
次のセッションが、これだけを読んで始められるようにする。セッションが変わったら、古い「0. 最新」は消さずに、このファイルの末尾の「履歴」の先頭へ移す。
main（授業で稼働中の JS 版）には学期後にマージする（台帳 XR-001）。

## 0. 最新（2026-12-07。JS の画面を新しいエンジン（JSInterpreter の feature/js-lezer）に置き換え中。JSInterpreter の Phase 5 の 5-3 まで。タグは付けていない）

### 今の状態

- **英語の表示に混ざっていた日本語を直した（2026-12-31。台帳 XR-067）**：ヒートマップの回数（英語は `2 / 6`）・変数のビューの列の見出しのツールチップ・評価実験のボタンと入力欄の見本を `i18n.js` に通した。言語を切り替えたら、表示中のビューを作り直す（`view-switcher.js` の `setLang`）。日本語の表示は変わらない。JS の組み込みサンプル 29 本 × 全タブを英語表示で走査し、残りはサンプルのコメントだけ。タグの前の比べは XR-076 と一緒にする
- **呼び出しツリーの箱を、呼び出しごとに分けた（2026-12-31。台帳 XR-076。ADR-027 の追記）**：`trace-builder.js` の `#syncCalls`・`#returnValue`、`step-controller.js` の `movesToNextCall`、ライフタイムの `buildFlameSegments`。JS のエンジンもフレームに `callId` を付けた（JSInterpreter-lezer）。5 つの言語の題材で新旧の木を比べた。push 済み（307493e）。**残り**：6 つの言語すべての画面の比べ → タグ（段取りは JSInterpreter-lezer の `docs/handoff.md`）
- **JS の入力欄（2026-12-15。JSInterpreter の ADR-107 の B7・台帳 XR-050・060）**：JS のプロファイルに `supportsInput`・`inputText`、サンプル `readlineInput`、`build:interp` に `--keep-names`、マニュアル（日英）に「入力を読むとき」。決定は ADR-055 の 2026-12-15 の追記。
  `npm test` 278 件・ブラウザで確かめ、JS の画面は前のタグ `multilang-2026.12.12` と 57 本とも違い 0（JSInterpreter-lezer の `scripts/check-siblings.mjs --only js`）。**残り**：6 つの言語すべての比べ → タグ → 試しの公開（段取りは JSInterpreter-lezer の `docs/handoff.md`）。
  マニュアル以外の文書の「サンプル 21 種」とスクリーンショットは古いまま（マージのときに直す）
- **JSInterpreter の Phase 5**（段取りは JSInterpreter-lezer の `docs/phase5-plan.md`、決定は同じリポジトリの ADR-106）。田中さんの決定：今の JS 版は**置き換える**、JS の画面の違いはすべて JSInterpreter の違いの一覧（`docs/differences.md`）の D-番号に当てる
- **5-2（画面をつなぐ）でしたこと**：
  - `npm run build:interp` は `../JSInterpreter-lezer/src/engine/debugger.js` をまとめる（`--platform=browser`）
  - `src/lang/javascript.js` を書き直した：値の見分けはエンジンの `describeValue`・`flowOf` だけ。インスタンスは `P { x: 1 }`、Map・Set・Promise・Date・ジェネレーター・ゲッターは本物の console.log に近い書き方。
    `flowOf`・`generatorFlows: { word: ジェネレーター, leak: false }`・`flowLabel`（エンジンの付けた名前 `gen: count(3)`）。エラーは日本語は `messageJa`、英語は本物の Node の文面（`localizeError`）
  - 言語プロファイルに省ける項目 `valueModel.otherText`（種類 other の値の書き方）を足し、`String(v)` で書いていた 9 か所を `utils/value-model.js` の `textOf` に通した（持たない言語は従来どおり `String(v)`）
  - 置換のビューの「利用者の関数の呼び出しか」に、ホストの関数で言語プロファイルが `function` と答えるものを足した（ほかの言語の判定はそのまま）
  - テストのうち 6 つ（`samples` など）は、今の JS 版のエンジンでなく画面と同じバンドルを読むようにした（それまで組み込みサンプルも今の JS 版で確かめていた）。`error-message.test.js` だけは今の JS 版の文型を確かめるので `../JSInterpreter` のまま
  - `npm test`：237 件すべて通る（22 秒）
- **画面を目で見た**（12-07、田中さんの許可で Playwright の Chromium。JSInterpreter-lezer の ADR-106 の「結果（画面を目で見た）」）：
  - 決まっていない Promise が `Promise { }` と出た（言語プロファイルの `Promise { <pending> }` を HTML にそのまま入れ、`<pending>` がタグとして消えた）。
    `utils/value-model.js` の `wrapItems`・`elided` に `html` を足し、`utils/format.js` の HTML に入れる所ではかっこと空の書き方をエスケープする（C++ の `pair<int, int>{…}` も同じだったはず。5-4 で確かめる）。テストは `tests/utils/format.test.js`。239 件すべて通る
  - エンジンの側の 2 つ（まとめたときの `Promise3`、Set の中の同じ物が 2 つの箱）は JSInterpreter-lezer の 3380ea1 で直した（このリポジトリは `npm run build:interp` で取り込む）
  - ほかの言語の画面の手元のビルドが、JS のエンジンの stub に `describeValue`・`flowOf` がなくて落ちる（CppVisualizer の HAR-038。Python・Java・Go は台帳 XR-036）
- **5-3（流れと Promise の見せ方）でしたこと**（12-07。決定は JSInterpreter-lezer の ADR-106 の決定 9〜12。田中さんが画面の下書きを見て選んだ）：
  - 言語プロファイルに省ける項目を 3 つ：`valueModel.boxCells`（メモリのビューの箱のマス。JS の Promise は `<pending>` と「決める流れ」の矢印）・
    `generatorFlows.words`（流れの種類ごとの箱の言葉。async 関数・async ジェネレーター）・`flowEnd`（終わったときの印。JS は await で待ったままなら「待ったまま終わった」）。
    特別なマスの印（`NO_VALUE`・`flowRef`）は `src/utils/box-cells.js`（何も読み込まない。`value-model.js` に置くと読み込みが輪になる）
  - メモリのビュー：await で待っている流れは「N 行目の await で待っている」。コールスタックのビュー：見出しと名前が同じなら重ねない
  - どれも JS のプロファイルだけが使うので、ほかの言語の画面は変わらないはず（5-4 で確かめる）。テストは `tests/utils/js-flows.test.js`。245 件すべて通る
- **まだしていないこと**：
  - ほかの言語の画面との比べ（`check-siblings --all`。5-4）。`check-siblings` は比べる相手にも今のバンドルを使うので、JS の比べは相手を今の JS 版のエンジンで作る手当てが要る
- **ほかの言語の CI への影響**：Go・Java・Python の CI は、このブランチのタグを取って `npm run build:interp` を動かす。このブランチの新しいタグに上げるときは、CI で JSInterpreter の feature/js-lezer を `../JSInterpreter-lezer` に取ってくる必要がある（5-5 で台帳に載せる）。今のタグのままなら影響はない

### 次のセッションの最初にやること

1. JSInterpreter-lezer の `docs/handoff.md` を読む（Phase 5 の正はそちら）
2. 5-4（比べる）

### 決まっていること

- push・タグの push・使う側の CI のタグを上げること・公開は、その回ごとに利用者の確認を取る
- 画面を変えたら：
  1. CppVisualizer の `node scripts/check-siblings.mjs --all` で JS・Python・Java の画面を比べる。Go は GoVisualizer の `test:dom` で比べる
  2. 意図して変えた画面は、どの言語の何が変わったかを ADR に書く
  3. 比べる相手をタグを付けるコミットにして流し直し、印を書いてからタグ `multilang-YYYY.MM.DD[.N]` を付ける
- 台帳（agentic-coding-notes の `cross-repo/`）を変えたら `node cross-repo/index.mjs` で一覧を作り直す。コミットは自分が変えたファイルだけを名指しする

## 履歴

### 2026-12-05（台帳 XR-031：Python のジェネレーターを画面で見せた。タグ `multilang-2026.12.05.2`）

#### 今の状態

- **台帳 XR-031（済み）**：`14106a4`（push 済み）
  - メモリのビューは、参照のモデルの言語（Python）でも、`yield` で止まっている流れの箱を描き、変数から矢印を引く（前は C の形の言語（Go）だけ）
  - 言語プロファイルに省ける項目 `generatorFlows: { word, leak }` を足した（`src/lang/index.js`）
    - word：箱の見出しの言葉。既定は i18n の `memoryview-coro`（「コルーチン」）
    - leak：終わったときに止まったままの流れを「リーク」と書くか。既定は true
  - 省くと今の Go の表示のまま。流れの種類は Go の iter.Pull も Python も `generator` で区別できないうえ、Go は stop を呼ばなければ本当にリークなので、言語で選ぶ形にした
  - Python の言語プロファイル（PyVisualizer `892073f`）は `{ word: ジェネレーター, leak: false }`。設計の記録は PyVisualizer の ADR-018 の追記
- **画面の比較**：
  - 前のタグ `multilang-2026.12.05` と比べて（CppVisualizer の `node scripts/check-siblings.mjs --all`）、変わったのは Python の `28_generators` の 4 件だけ。Java・JS はすべて同じ
  - GoVisualizer の `test:dom` もすべて同じ（iter.Pull の箱は「コルーチン」のまま）
  - C は比べていない（`generatorFlows` を持たないので変わらないはず）
- **タグ** `multilang-2026.12.05.2` を `14106a4` に付けて push した
  - 付ける前に、比べる相手を `14106a4` にして `check-siblings --all` を流し直し、すべて同じで印を書いた。タグの前に CppVisualizer の hook がこの印を照らし合わせる
- **使う側**：PyVisualizer の CI の `VISUALIZER_REF` を新しいタグに上げて公開した（`29e94b2`、公開の run 47525266392）。GoVisualizer・JavaVisualizer・CppVisualizer の CI はまだ前のタグのまま
  - 今回の変更でその 3 つの画面は変わらないので、上げなくてよい
- `npm test`：237 件すべて通る

#### 次のセッションの最初にやること

1. 決まった次の作業はない。利用者に聞く
2. ジェネレーターの画面のテストは足していない（CLAUDE.md の「利用者に見える ADR には例とテストを付ける」）
   - 今回の画面の決定は PyVisualizer の ADR-018 に書いたので、このリポジトリの ADR にはしていない
   - テストを足すなら、メモリのビューの箱を作る部分を関数に切り出してテストする
3. JS のジェネレーター（台帳 XR-029、JSInterpreter の `feature/interp-core`）が流れを記録するようになったら、`src/lang/javascript.js` に `valueModel.flowOf` と `generatorFlows: { word: ジェネレーター, leak: false }` を足す

#### 決まっていること

- push・タグの push・使う側の CI のタグを上げること・公開は、その回ごとに利用者の確認を取る
- 画面を変えたら：
  1. CppVisualizer の `node scripts/check-siblings.mjs --all` で JS・Python・Java の画面を比べる。Go は GoVisualizer の `test:dom` で比べる
  2. 意図して変えた画面は、どの言語の何が変わったかを ADR に書く
  3. 比べる相手をタグを付けるコミットにして流し直し、印を書いてからタグ `multilang-YYYY.MM.DD[.N]` を付ける
- 台帳（agentic-coding-notes の `cross-repo/`）を変えたら `node cross-repo/index.mjs` で一覧を作り直す。コミットは自分が変えたファイルだけを名指しする

