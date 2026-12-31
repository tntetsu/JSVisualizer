/**
 * i18n.js — 日本語 / 英語 切り替えモジュール
 *
 * 使い方:
 *   import { t, getLang, setLang } from './i18n.js';
 *   t('btn-edit')   // 現在言語の文字列を返す
 *   setLang('en')   // 言語変更 → 'langchange' カスタムイベントを発火
 */

const STRINGS = {
  ja: {
    // ── ヘッダー ──────────────────────────────────────────────
    'btn-edit':              '✏ 編集',
    'btn-run':               '▶ 実行',
    // ── ソースペイン ──────────────────────────────────────────
    'source-title':          'ソース',
    // ── サンプルセレクト ──────────────────────────────────────
    'sample-ph':             '— サンプル —',
    'editor-hint':           'コードは自由に編集して実行できます',
    // ── 入力欄（言語プロファイルが supportsInput のとき） ──────
    'input-label':           '入力（input() で 1 行ずつ読みます）',
    'input-placeholder':     '例：\n太郎\n20',
    // ── ステップボタンラベル ──────────────────────────────────
    'label-func':            '関数',
    'label-human':           '人',
    'label-stmt':            '文',
    'label-expr':            '式',
    'flow-follow':           'この流れだけ進む',
    'flow-follow-title':     'ステップのボタンで、このゴルーチン（流れ）のイベントだけに止まる（ほかの流れのイベントは飛ばす）',
    'race-var':              'データ競合の候補：ほかのゴルーチンが同期なしで読み書きする',
    'race-found':            'データ競合の候補',
    'race-write':            '書き込み',
    'race-read':             '読み込み',
    'race-prev':             '先の',
    'flow-leak':             'リーク（main が終わったときに残っていた）',
    'flow-ended-waiting':    '待ったまま終わった',
    'flow-join':             '上はジェネレーター、下は next() を呼んだ流れ',
    'flow-join-title':       'ジェネレーター（Go の iter.Pull のコルーチン）は、next() を呼んだ流れのスタックの上につながって動き、yield で止まると切り離される',
    // ── ExprTrace ビュー ──────────────────────────────────────
    'exprtrace-col-expr':    '式',
    'exprtrace-empty':       '式評価ステップが検出されませんでした',
    // ── ExecTrace ビュー ──────────────────────────────────────
    'exectrace-empty':       'ステップがありません',
    'exectrace-col-line':    '行',
    'exectrace-col-code':    'コード',
    'exectrace-col-array':   '配列',
    // ── ColorBox（配列）ビュー ─────────────────────────────────
    'colorbox-empty':        '選択された配列が見つかりません',
    'colorbox-no-arrays':    '配列変数が見つかりません',
    'colorbox-array-empty':  '配列が空です',
    'colorbox-out-of-scope': 'この時点ではこの配列は使えません',
    'colorbox-undef-note':   '「—」の要素は undefined（値が入っていない）です',
    // ── CallTree / RecursionTree ビュー（アクセシビリティラベル） ─
    'calltree-aria':         '呼び出しツリー',
    'recursiontree-aria':    '再帰ツリー',
    // ── BarChart / Timeline ビュー（非アクティブタブ） ──────────
    'barchart-empty':        'ステップを進めると棒グラフが表示されます',
    'timeline-empty':        '数値型の変数が見つかりません',
    // ── ControlFlow ビュー ─────────────────────────────────────
    'controlflow-global':    '◀▶ グローバル',
    // ── MemoryView ビュー ──────────────────────────────────────
    'memoryview-empty':      'オブジェクトなし',
    'memoryview-coro':       'コルーチン',
    'memoryview-coro-paused': '{line} 行目の yield で止まっている',
    'memoryview-coro-awaiting': '{line} 行目の await で待っている',
    'memoryview-coro-running': '実行中',
    'memoryview-coro-on-stack': '変数はスタックの枠にある',
    'memoryview-flow-running': '実行中',
    'memoryview-flow-next':    'next() で待っている',
    'memoryview-flow-waiting': '{line} 行目で待っている（{wait}）',
    'memoryview-flow-runnable': '{line} 行目で、動く順番を待っている',
    'memoryview-flow-not-started': '{line} 行目の go 文で作られ、まだ動いていない',
    'memoryview-settled-by': '決める流れ',
    'memoryview-section-static': 'Static',   // C の文字列リテラルの小見出し（Stack・Heap と同じく英語。ADR-056 の追記）
    // ── ScopeView / CallStackView（非アクティブタブ） ───────────
    'view-waiting':          '実行待ち',
    'scopeview-empty':       'スコープなし',
    'scopeview-no-vars':     '（変数なし）',
    // ── LineTrace ビュー（列表示切替ボタン） ────────────────────
    'action-hide':           '非表示',
    'action-show':           '表示',
    'linetrace-col-drag':    '{name}（ドラッグで列移動）',
    // ── Heatmap ビュー ────────────────────────────────────────
    'heatmap-count':         '{count}回 / {total}回',
    // ── 評価実験のマーカー（study-panel.js） ───────────────────
    'study-start':           '開始',
    'study-hint':            'ヒント',
    'study-done':            '完了',
    'study-marker-ph':       '自由マーカー（任意）',
    // ── コンソール ────────────────────────────────────────────
    'console-title':         'コンソール',
    // ── 設定パネル ────────────────────────────────────────────
    'settings-title':        '設定',
    'settings-theme-title':  'テーマ',
    'settings-light':        'ライト',
    'settings-dark':         'ダーク',
    // ── 使い方ボタン ──────────────────────────────────────────
    'help-title':            '使い方',
    // ── 各ビューのデータなし表示 ──────────────────────────────
    'view-no-data':          '実行データがありません',
    'view-no-source':        'ソースコードがありません',
    'view-no-func-calls':    '関数呼び出しがありません',
    'subst-empty':           '関数呼び出しが検出されませんでした',
    'recursiontree-empty':   '再帰呼び出しがありません',
    'objgraph-no-vars':      '変数がありません',
    'objgraph-no-objects':   'オブジェクトがありません',
    'barchart-no-data':      '数値の変数や配列が見つかりません',
  },
  en: {
    'btn-edit':              '✏ Edit',
    'btn-run':               '▶ Run',
    'source-title':          'Source',
    'sample-ph':             '— Sample —',
    'editor-hint':           'You can freely edit and run this code',
    'input-label':           'Input (read one line per input() call)',
    'input-placeholder':     'e.g.\nTaro\n20',
    'label-func':            'Func',
    'label-human':           'Human',
    'label-stmt':            'Stmt',
    'label-expr':            'Expr',
    'flow-follow':           'Follow this flow',
    'flow-follow-title':     'Step buttons stop only at events of this goroutine (flow); events of other flows are skipped',
    'race-var':              'Data race candidate: another goroutine reads or writes it without synchronization',
    'race-found':            'Data race candidate',
    'race-write':            'write',
    'race-read':             'read',
    'race-prev':             'previous ',
    'flow-leak':             'leaked (left when main ended)',
    'flow-ended-waiting':    'ended while waiting',
    'flow-join':             'generator above, the flow that called next() below',
    'flow-join-title':       'A generator (in Go, the coroutine of iter.Pull) runs on top of the stack of the flow that called next(), and is detached when it stops at yield',
    'exprtrace-col-expr':    'Expression',
    'exprtrace-empty':       'No expression evaluation steps detected',
    'exectrace-empty':       'No steps',
    'exectrace-col-line':    'Line',
    'exectrace-col-code':    'Code',
    'exectrace-col-array':   'Array',
    'colorbox-empty':        'No selected arrays found',
    'colorbox-no-arrays':    'No array variables found',
    'colorbox-array-empty':  'The array is empty',
    'colorbox-out-of-scope': 'This array is not in scope here',
    'colorbox-undef-note':   '"—" marks an element that is undefined (holds no value)',
    'calltree-aria':         'Call tree',
    'recursiontree-aria':    'Recursion tree',
    'barchart-empty':        'Step forward to see the bar chart',
    'timeline-empty':        'No numeric variables found',
    'controlflow-global':    '◀▶ Global',
    'memoryview-empty':      'No objects',
    'memoryview-coro':       'coroutine',
    'memoryview-coro-paused': 'paused at yield, line {line}',
    'memoryview-coro-awaiting': 'waiting at await, line {line}',
    'memoryview-coro-running': 'running',
    'memoryview-coro-on-stack': 'variables are in the stack frame',
    'memoryview-flow-running': 'running',
    'memoryview-flow-next':    'waiting in next()',
    'memoryview-flow-waiting': 'waiting at line {line} ({wait})',
    'memoryview-flow-runnable': 'runnable at line {line}',
    'memoryview-flow-not-started': 'created by the go statement at line {line}, not started yet',
    'memoryview-settled-by': 'settled by',
    'memoryview-section-static': 'Static',
    'view-waiting':          'Waiting to run',
    'scopeview-empty':       'No scope',
    'scopeview-no-vars':     '(no variables)',
    'action-hide':           'Hide',
    'action-show':           'Show',
    'linetrace-col-drag':    '{name} (drag to move column)',
    'heatmap-count':         '{count} / {total}',
    'study-start':           'Start',
    'study-hint':            'Hint',
    'study-done':            'Done',
    'study-marker-ph':       'Free marker (optional)',
    'console-title':         'Console',
    'settings-title':        'Settings',
    'settings-theme-title':  'Theme',
    'settings-light':        'Light',
    'settings-dark':         'Dark',
    'help-title':            'User manual',
    'view-no-data':          'No execution data',
    'view-no-source':        'Source code unavailable',
    'view-no-func-calls':    'No function calls',
    'subst-empty':           'No function calls detected',
    'recursiontree-empty':   'No recursive calls',
    'objgraph-no-vars':      'No variables',
    'objgraph-no-objects':   'No objects',
    'barchart-no-data':      'No numeric variables or arrays found',
  },
};

const STORAGE_KEY = 'jsv-lang';

/**
 * ブラウザの優先言語の一覧から表示言語を決める（ADR-046）。
 * 先頭の言語が日本語（ja, ja-JP など）なら 'ja'、それ以外なら 'en'。一覧が空なら従来どおり 'ja'。
 * @param {readonly string[]|undefined|null} languages  navigator.languages（優先順）
 * @returns {'ja'|'en'}
 */
export function detectLang(languages) {
  const first = languages?.find(Boolean);
  if (!first) return 'ja';
  return /^ja(-|$)/i.test(first) ? 'ja' : 'en';
}

// 保存された設定があればそれを使い、なければブラウザの言語から決める（決めた値は保存しない）
let currentLang = (() => {
  let saved = null;
  try { saved = localStorage.getItem(STORAGE_KEY); } catch { /* localStorage が使えない環境 */ }
  if (saved === 'ja' || saved === 'en') return saved;
  const nav = typeof navigator === 'undefined' ? null : navigator;
  return detectLang(nav?.languages?.length ? nav.languages : [nav?.language]);
})();

/**
 * 現在言語のキーに対応する文字列を返す。
 * 見つからない場合は英語フォールバック、それでもなければキー自体を返す。
 * @param {string} key
 * @returns {string}
 */
export function t(key) {
  return overrides?.[currentLang]?.[key] ?? STRINGS[currentLang]?.[key] ?? STRINGS['en']?.[key] ?? key;
}

/** 言語プロファイルの messages：言語ごとに差し替える文面（{ ja: { key: 文面 }, en: { … } }）。lang/index.js の setLanguage が渡す */
let overrides = null;

/** 差し替える文面を決める（null で元に戻す） */
export function setMessages(messages) {
  overrides = messages ?? null;
}

/** @returns {'ja'|'en'} */
export function getLang() {
  return currentLang;
}

/**
 * 言語を切り替え、'langchange' イベントを document に発火する。
 * @param {'ja'|'en'} lang
 */
export function setLang(lang) {
  if (lang === currentLang) return;
  currentLang = lang;
  try { localStorage.setItem(STORAGE_KEY, lang); } catch { /* ignore */ }
  document.dispatchEvent(new CustomEvent('langchange', { detail: lang }));
}
