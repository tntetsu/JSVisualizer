/**
 * debugger-adapter.js — デバッガー（言語プロファイルの Debugger。JS は JSDebugger）のラッパー
 *
 * 責務:
 *  - JSDebugger のライフサイクル管理（load / moveTo）
 *  - AppState への正規化
 *  - 前後スナップショット差分検出（changedVars）
 *  - 'ready' / 'step' カスタムイベントの発火
 */

import { getLanguage } from '../lang/index.js';
import { joinConsoleLines } from '../utils/console-lines.js';

// ── ヘルパー ────────────────────────────────────────────────────────────────

/**
 * env スナップショット（スコープチェーン配列）をフラット化して
 * { name: value } の Map を返す。内側スコープが外側を上書きする。
 * @param {Object[]} envChain
 * @returns {Map<string, any>}
 */
function flattenEnv(envChain) {
  const map = new Map();
  if (!envChain) return map;
  // env[0] が最内スコープ、末尾がグローバル → 外→内の順で上書き
  for (let i = envChain.length - 1; i >= 0; i--) {
    for (const [k, v] of Object.entries(envChain[i] ?? {})) {
      map.set(k, v);
    }
  }
  return map;
}

/**
 * 2 つの値が「表示上同じ」かを判定する簡易比較。
 * オブジェクト・配列はシリアライズ比較（循環参照は同一参照扱い）。
 * @param {any} a
 * @param {any} b
 * @returns {boolean}
 */
function shallowEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (typeof a === 'object') {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return a === b;
    }
  }
  return false;
}

/**
 * 変化した変数名の配列を返す。
 * @param {Map<string, any>} prev
 * @param {Map<string, any>} curr
 * @returns {string[]}
 */
function detectChanges(prev, curr) {
  const changed = [];
  for (const [name, val] of curr) {
    if (!shallowEqual(val, prev.get(name))) {
      changed.push(name);
    }
  }
  // 削除された変数（スコープを抜けた場合）
  for (const name of prev.keys()) {
    if (!curr.has(name)) changed.push(name);
  }
  return changed;
}

// ── DebuggerAdapter ─────────────────────────────────────────────────────────

/**
 * @typedef {Object} AppState
 * @property {number}        cursor        現在の cursor 値
 * @property {number}        totalSteps    trace.length
 * @property {Object|null}   event         現在の TraceEvent（null = 完了）
 * @property {Object}        variables     全スコープをフラット化した変数マップ
 * @property {Object[][]}    scopes        env[] スコープチェーン（配列の配列）
 * @property {Object[]}      callStack     現在のコールスタック
 * @property {Object[]}      frameEnvs     各アクティブフレームの変数のスナップショット（外→内の順、callStack と対応）。呼び出した地点から見える変数を含む
 * @property {Object}        globalBlockVars 関数の呼び出し中に、グローバルのブロック（for の本体など）にある変数
 * @property {Object[]|null} flows         実行の流れ（ゴルーチンなど）が 2 つ以上あるときの全部の流れ（GoVisualizer の ADR-008）。
 *   { id, name, kind, state, wait, loc, createdAt, callStack }。動いている流れは callStack・loc が null（コールスタックは上の callStack）
 * @property {number|null}   flow          動いている流れの番号（flows がないときは null）
 * @property {Object[]|null} races         このイベントで見つかったデータ競合の候補（GoVisualizer の ADR-009 の 3）。
 *   { name, write, line, flow, prev: { write, line, flow } }
 * @property {string[]}      raceVars      トレース全体で、データ競合の候補になった変数の名前（ビューが印を付ける）
 * @property {string[]}      changedVars   前ステップから変化した変数名
 * @property {Object[]}      consoleOutput 現在 cursor までのコンソール出力
 * @property {boolean}       done          実行完了フラグ
 * @property {string|null}   error         エラーメッセージ（正常時 null）
 */

export class DebuggerAdapter extends EventTarget {
  /** @type {JSDebugger|null} */
  #dbg = null;

  /** トレース全体のデータ競合の候補の変数の名前（トレースごとに 1 回だけ求める） */
  #raceVars = { dbg: null, names: [] };

  #raceVarsOf() {
    if (this.#raceVars.dbg !== this.#dbg) {
      const names = new Set();
      for (const ev of this.#dbg?.trace ?? []) for (const r of ev.races ?? []) names.add(r.name);
      this.#raceVars = { dbg: this.#dbg, names: [...names] };
    }
    return this.#raceVars.names;
  }

  /** @type {Map<string, any>} 前ステップの変数マップ（差分検出用） */
  #prevFlat = new Map();

  // ── 公開 API ──────────────────────────────────────────────────────────────

  /**
   * ソースコードをロードして全ステップを記録する。
   * 成功時に 'ready' イベント、失敗時に 'error' イベントを dispatch する。
   * @param {string} source
   * @param {Object} [options] 言語ごとの実行の指定（Python の stdin など）
   */
  load(source, options = {}) {
    try {
      const { Debugger } = getLanguage();
      // options：言語ごとの実行の指定（Python の stdin など。JS 版では渡さない）
      this.#dbg = new Debugger(source, { maxSteps: 50_000, ...options });
      this.#prevFlat = new Map();
      this.dispatchEvent(new CustomEvent('ready', { detail: this.#buildState([]) }));
    } catch (err) {
      this.#dbg = null;
      // 実行エラー（maxSteps 超過・スタックオーバーフロー等）:
      // 部分トレースで閲覧可能にしてからエラーバッジを表示する
      const { Debugger, ExecutionError } = getLanguage();
      if (err instanceof ExecutionError) {
        if (err.partialTrace?.length > 0) {
          this.#dbg = Debugger.fromTrace(
            err.partialSource, err.partialTrace, err.partialAst, err.partialConsoleLogs
          );
          this.#prevFlat = new Map();
          this.dispatchEvent(new CustomEvent('ready', { detail: this.#buildState([]) }));
        }
        this.dispatchEvent(new CustomEvent('error', {
          detail: { message: err.message, errorType: 'runtime' },
        }));
        return;
      }
      // SyntaxError・パーサー/レキサーエラーはパースエラー、それ以外は実行時エラーとして区別する
      const msg = err?.message ?? '';
      const isParseError = err instanceof SyntaxError
        || err?.name === 'SyntaxError'
        || /^\[(Parser|Lexer)\]/i.test(msg)
        || /^(Unexpected token|Unexpected end of|SyntaxError|Invalid or unexpected)/i.test(msg);
      // エラー位置情報を抽出
      // 優先順: RuntimeError.loc → ParseError/LexError .line/.column → メッセージ解析フォールバック
      let errLoc = null;
      if (err?.loc && typeof err.loc.line === 'number' && err.loc.line > 0) {
        errLoc = err.loc;
      } else if (typeof err?.line === 'number' && err.line > 0) {
        errLoc = { line: err.line, column: err.column ?? 0 };
      } else {
        // "[Parser] 5:10: ..." / "[Lexer] 3:2: ..." / "[Runtime] 7:4: ..." 形式をパース
        const m = msg.match(/^\[(?:Parser|Lexer|Runtime)\]\s+(\d+):(\d+):/);
        if (m) errLoc = { line: +m[1], column: +m[2] };
      }
      // コンパイルエラー（Java の静的な検査。エラーの name が 'CompileError'）は 'compile'。JS・Python は作らない（ADR-055 追記）
      const isCompileError = err?.name === 'CompileError';
      this.dispatchEvent(new CustomEvent('error', {
        detail: {
          message:   err.message ?? String(err),
          errorType: isCompileError ? 'compile' : isParseError ? 'parse' : 'runtime',
          loc:       errLoc,
        },
      }));
    }
  }

  /**
   * cursor を指定位置に移動して状態を更新する。
   * 'step' イベントを dispatch する（payload = AppState）。
   * @param {number} nextCursor
   */
  moveTo(nextCursor) {
    if (!this.#dbg) return;
    const clamped = Math.max(0, Math.min(nextCursor, this.#dbg.trace.length));
    this.#dbg.cursor = clamped;
    const changed = this.#calcChanged();
    const state = this.#buildState(changed);
    this.dispatchEvent(new CustomEvent('step', { detail: state }));
  }

  /**
   * 正規化された現在の AppState を返す。
   * @returns {AppState}
   */
  getState() {
    return this.#buildState([]);
  }

  /**
   * trace 配列全体を返す（TraceBuilder 用）。
   * @returns {Object[]}
   */
  getTrace() {
    return this.#dbg?.trace ?? [];
  }

  /** JSDebugger インスタンスを直接返す（StepController 用）。 */
  getDebugger() {
    return this.#dbg;
  }

  /** 解析済み AST を返す（TraceBuilder.buildCFG() 用）。 */
  getAST() {
    return this.#dbg?.ast ?? null;
  }

  /** ロード済みか */
  isLoaded() {
    return this.#dbg !== null;
  }

  // ── 内部ヘルパー ──────────────────────────────────────────────────────────

  /**
   * 前スナップショットと現在スナップショットの差分変数名を計算し、
   * 前スナップショットを現在値に更新する。
   * @returns {string[]}
   */
  #calcChanged() {
    const currFlat = flattenEnv(this.#snapshotEvent()?.env ?? []);
    const changed = detectChanges(this.#prevFlat, currFlat);
    this.#prevFlat = currFlat;
    return changed;
  }

  /**
   * 変数の状態を取り出すイベントを返す。
   * 実行が終わると現在のイベントは null になるが、変数は最後のイベントのまま残っている。
   */
  #snapshotEvent() {
    return this.#dbg.getCurrentEvent() ?? this.#dbg.trace[this.#dbg.trace.length - 1] ?? null;
  }

  /**
   * @param {string[]} changedVars
   * @returns {AppState}
   */
  #buildState(changedVars) {
    if (!this.#dbg) {
      return {
        cursor: 0, totalSteps: 0, event: null,
        variables: {}, scopes: [], callStack: [],
        changedVars: [], consoleOutput: [], done: true, error: null,
      };
    }

    const ev   = this.#dbg.getCurrentEvent();
    const snap = this.#snapshotEvent();
    const flat = flattenEnv(snap?.env ?? []);
    const variables = Object.fromEntries(flat);

    return {
      cursor:        this.#dbg.cursor,
      totalSteps:    this.#dbg.trace.length,
      event:         ev,
      // 変数を取り出したイベント（実行が終わると event は null だが、変数は最後のイベントのもの。ADR-056 の追記）
      snapshotEvent: snap,
      variables,
      scopes:        snap?.env ?? [],
      callStack:     ev ? this.#dbg.getCallStack() : snap?.callStack ?? [],
      frameEnvs:     snap?.frameEnvs ?? [],
      globalBlockVars: snap?.globalBlockVars ?? {},
      flows:         snap?.flows ?? null,
      flow:          snap?.flow ?? null,
      races:         snap?.races ?? null,
      raceVars:      this.#raceVarsOf(),
      changedVars,
      consoleOutput: joinConsoleLines(this.#dbg.getConsoleOutput()),
      done:          this.#dbg.isDone(),
      error:         null,
    };
  }
}
