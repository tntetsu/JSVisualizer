/**
 * lang/index.js — 言語プロファイルの登録所
 *
 * JSVisualizer のフロントエンドは、言語ごとの違い（実行エンジン・エディタの言語・サンプル・コード表示の色分けなど）を
 * 言語プロファイルから受け取る。既定は JS（lang/javascript.js）。他の言語のアプリ（PyVisualizer など）は、
 * app.js より先に評価されるモジュールで setLanguage() を呼ぶ：
 *
 *   // register-python.js
 *   import { setLanguage } from 'js-visualizer/src/lang/index.js';
 *   setLanguage(pythonProfile);
 *
 *   // 入口
 *   import './register-python.js';   // app.js より先に評価される
 *   import 'js-visualizer/src/app.js';
 *
 * 各部品は、使うときに getLanguage() で取り出す（import した時点の値を保持しない）。
 *
 * @typedef {Object} LanguageProfile
 * @property {string}   id               'javascript' | 'python' など
 * @property {string}   name             表示名
 * @property {Function} Debugger         new Debugger(source, { maxSteps }) でトレースを作るクラス（JSInterpreter の TraceDebugger 互換）。static fromTrace() を持つ
 * @property {Function} ExecutionError   実行時エラー（部分トレースつき）のクラス
 * @property {() => any} editorExtension CodeMirror 6 の言語の拡張を返す
 * @property {Object<string, {label: string, code: string}>} samples  組み込みサンプル
 * @property {{label: string, keys: string[]}[]} sampleGroups サンプル選択の optgroup
 * @property {string}   defaultSample    起動時に表示するサンプルのキー
 * @property {{enter: string[], exit: string[]}} traceRowTypes TraceBuilder.buildHumanIndices（Exec Trace などの行）で、enter / exit で行を作るノード型
 * @property {boolean} [supportsInput] true なら、ソースペインに入力欄を出し、実行時に Debugger へ { stdin } を渡す（Python の input()・JS の readline など）
 * @property {Object<'ja'|'en', {label: string, placeholder: string}>} [inputText]  入力欄の見出しと例（省略できる。
 *   省略すると i18n の input-label・input-placeholder（Python の input() の文言）。Java は Scanner の文言）
 * @property {(message: string, lang: 'ja'|'en') => string} [localizeError]  エラーの表示欄の文字列を表示言語に合わせる。
 *   省略すると JS 用の utils/error-message.js の localizeErrorMessage（JSInterpreter のメッセージの英訳）を使う
 * @property {{classMethods?: boolean, switchCases?: boolean}} [controlFlow]  制御フローのビューの描き方（省略できる）。
 *   classMethods：クラスの中のメソッドをスコープとして描く。switchCases：switch を case ごとの分岐として描く（Java）
 * @property {(name: string, frame: object|null, callStack: object[]) => string|null} [varType]  変数の宣言の型（省略できる）。
 *   コールスタック・メモリのビューが変数名の前に表示する（Java の int x）。frame はその変数のフレーム（グローバルは null）
 * @property {{label?: string, hideEmpty?: boolean}} [globalScope]  コールスタック・メモリのビューのグローバルのスコープの
 *   見出しと、空のときに隠すか（省略できる。Java：static フィールドを置くので { label: 'static', hideEmpty: true }）
 * @property {(flow: object) => string} [flowLabel]  実行の流れ（TraceEvent の flows の 1 つ）の見出し（省略できる。既定は `${kind} ${id}`。
 *   Go：goroutine 2。GoVisualizer の ADR-008）。流れが 2 つ以上あるとき、コールスタックのビューがほかの流れを畳んで並べる
 * @property {{word?: {ja: string, en: string}, words?: Object<string, {ja: string, en: string}>, leak?: boolean}} [generatorFlows]  種類が generator の実行の流れ（yield で止まる流れ）の
 *   見せ方（省略できる。台帳 XR-031）。word：メモリのビューの止まっている流れの箱の見出しの言葉（既定は i18n の memoryview-coro。
 *   Go の iter.Pull の「コルーチン」）。words：流れの種類（kind）ごとの言葉（省略できる。ないときは word。JS の async 関数・async ジェネレーター）。
 *   leak：終わったときに止まったままの流れを「リーク」と書くか（既定 true。Go の iter.Pull は
 *   stop を呼ばなければリーク）。Python：{ word: ジェネレーター, leak: false }（途中まで使って捨てるジェネレーターはふつう）
 * @property {(flow: object) => 'leak'|'waiting'|null} [flowEnd]  プログラムの終わりで終わっていない流れの印（省略できる。省略すると、
 *   generatorFlows.leak が false の generator は印なし、ほかはリーク）。'waiting'：「待ったまま終わった」（目立たない印。
 *   JS の await で待ったまま決まらなかった async 関数。本物の Node は何も言わずに終わる。JSInterpreter の ADR-106 の決定 12）
 * @property {Object<'ja'|'en', Object<string, string>>} [messages]  i18n の文面のうち、言語で言葉が変わるものの差し替え（省略できる。
 *   Java：データ競合の候補・流れの追いかけ・まだ動いていない流れの見出しを、ゴルーチン・go 文でなくスレッド・start() の言葉に。
 *   RsVisualizer の写しの P9-006 と同じ口。JavaVisualizer の ADR-023 ★6）
 * @property {ValueModel} valueModel  値の見せ方（ビューは utils/value-model.js の vm() 経由で使う）
 * @property {{cls: string, re: RegExp}[]} syntaxTokens コード表示の色分けの規則。先頭 2 つ（コメント・文字列）は HTML エスケープ前に、残りはエスケープ後に適用する
 *
 * @typedef {Object} ValueModel  値の見せ方。ビューは整形の規則（切り詰め方など）を持ち、言語で変わる部分だけをこれに尋ねる
 * @property {(v: any) => string} kind  'tdz' | 'undefined' | 'none' | 'bool' | 'number' | 'string' | 'native'（ホストの関数）
 *   | 'function' | 'class' | 'sequence'（配列・list・tuple） | 'mapping'（dict） | 'object'（オブジェクト・インスタンス） | 'other'。
 *   sequence はどの言語でも JS の配列で表す（配列のビューが添字でアクセスするため）
 * @property {(v: any) => number} numberValue  kind が 'number' の値の JS の数値（色分け・棒の長さに使う）
 * @property {(v: any) => string} literal  スカラー（undefined・none・bool・number・string）の書き方（JS: null・true・"abc"、Python: None・True・'abc'）
 * @property {(v: any, opts?: {hidden?: boolean}) => Array<[string|number, any]>} entries  sequence・mapping・object の要素（キーと値の組）。
 *   sequence のキーは添字、mapping のキーは言語の書き方の文字列。hidden: true なら内部用のキー（JS の __ で始まるキー）も含める
 * @property {(v: any, opts?: {hidden?: boolean}) => number} length  要素の数
 * @property {(v: any) => string} label  見出し（JS: Array[3]・Object）
 * @property {(v: any) => string} shortLabel  短い見出し（JS: Array・Obj）
 * @property {(v: any) => [string, string]} brackets  かっこ（JS: [ ]・{ }）
 * @property {(v: any) => string} [otherText]  種類が 'other' の値の書き方（省略できる。省略すると String(v)。utils/value-model.js の textOf が使う。
 *   JS：ジェネレーターは Object [Generator] {}、Date は ISO の形、ゲッターの印は [Getter]。JSInterpreter の ADR-106）
 * @property {(v: any) => boolean} [onHeap]  スカラーでも、メモリのビューでヒープの箱として置いて矢印で指す値か（省略できる。
 *   Java の String：同じリテラルは同じ箱、new String(…) は別の箱になり、== の違いが見える）。箱の見出しは label(v)
 * @property {(v: any) => Array<[string|number, any]>|null} [heapCells]  onHeap の値の箱の中に並べるマス（省略できる。省略すると値の書き方 1 つ。
 *   Go のチャネル：バッファのマスと、待っている流れ。GoVisualizer の ADR-009 の 4）
 * @property {(v: any) => Array<[string|number, any]>|null} [boxCells]  sequence・mapping・object の値の、メモリのビューの箱の中のマス
 *   （省略できる。null なら entries と同じ。ほかのビューの書き方は entries のまま）。値の代わりに utils/box-cells.js の NO_VALUE を置くと
 *   鍵だけのマス、flowRef(id) を置くとその止まっている流れの箱への矢印のマス（流れが止まっていなければ描かない）。
 *   JS の Promise：<pending> と、それを決める async 関数の流れ（JSInterpreter の ADR-106 の決定 9）
 * @property {boolean} [padMapping]  mapping・object のかっこの内側に空白を入れる書き方の箇所で、空白を入れるか（既定 true。
 *   JS: { a: 1 }、Python: {'a': 1}）。utils/value-model.js の wrapItems() が使う
 * @property {(event: object) => any[]} [unreachable]  変数から指されていないが、メモリのビューのヒープの側に描く値（省略できる。
 *   C：プログラムの終わりの、解放し忘れた malloc の領域。ADR-056 の追記）
 * @property {(v: any) => boolean} [leaked]  解放し忘れた箱か（メモリのビューで色を付けて描く。省略できる）
 * @property {(v: any) => ({array: any[], index: number}|null)} [arrayView]  配列ではない値が、配列の中の位置を指すなら
 *   その配列と番号（省略できる。C のポインタ。ADR-057）。配列のビュー（Arrays・ExecTrace）は、いつも 0 番を指す変数を
 *   配列として描き（int *a = malloc(…)・引数 int arr[]）、途中を指す変数をマス目の下の印にする（p = a + 2）
 * @property {(a: any[], b: any[]) => boolean} [sameArray]  2 つの配列が同じ箱か（省略できる。既定は === 。
 *   C はトレースの時点ごとの複製をまたいで比べるため、箱の番号で比べる）
 * @property {(v: any) => string|null} [emptyText]  要素が 0 個のときの書き方（かっこを並べた形と違う場合だけ。Python の set → set()）
 * @property {(v: any, count: number) => boolean} [trailingComma]  要素を count 個すべて並べたとき、最後にコンマを付けるか（Python の 1 要素の tuple → (1,)）
 * @property {(v: any) => ({target: any[], offset: number, len: number, cap: number}|null)} [slice]  スライスなら、元の配列と
 *   範囲（省略できる。Go。GoVisualizer の ADR-006）。メモリのビューは、要素の写しの箱を作らず、len・cap・ptr の 3 マスと
 *   元の配列のマスへの矢印で描き、変数のスライスは元の配列の下に範囲の帯（len までは実線、cap の終わりまでは点線）を描く
 */
import { javascriptProfile } from './javascript.js';
import { setMessages } from '../i18n.js';

/** @type {LanguageProfile} */
let current = javascriptProfile;

/** 言語プロファイルを切り替える（app.js が評価される前に呼ぶ） */
export function setLanguage(profile) {
  current = profile;
  setMessages(profile.messages);
}

/** @returns {LanguageProfile} */
export function getLanguage() {
  return current;
}
