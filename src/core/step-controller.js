/**
 * step-controller.js — ステップ粒度の統合管理
 *
 * 粒度:
 *   expr  … stepIn  / stepBack         全 AST ノード（最細粒度）
 *   human … humanStep / humanStepBack  人間にわかりやすい変化点
 *   stmt  … #stmtForwardOnce / #stmtBackwardOnce  文単位（1クリック=1文。
 *           Program/BlockStatementを「複数の文の入れ物」として扱い、
 *           dbg.stepOver()をそのまま使わず内部でラップしている）
 *   call  … 呼び出しの変化点           関数呼び出し/リターン境界（最粗粒度）。callDepth か、一番内側のフレームの番号が変わる所
 */

import { sessionLogger } from './session-logger.js';

/** @typedef {'expr'|'stmt'|'call'|'human'} Granularity */

/**
 * 「複数の文の入れ物」ノード種別。文単位ステップがここに滞在している間は
 * dbg.stepOver()（enter→対応するexitへジャンプ）を使わず、中へ入る（stepIn）。
 * これを区別しないと、Program（cursor=0時点の現在ノード）や関数本体の
 * BlockStatement に対して stepOver() を適用してしまい、複数の文をまとめて
 * 1回でスキップしてしまう（実行直後に「文」を押すと最後まで進んでしまう不具合）。
 */
const STMT_CONTAINER_TYPES = new Set(['Program', 'BlockStatement']);

/**
 * 続く 2 つのイベントの間で、同じ深さのまま別の呼び出しに移ったか（組み込み関数から続けて呼ばれた sorted の key・map など。台帳 XR-076）。
 * フレームに番号（callId）のないトレースと、実行の流れの切り替わりは、移ったと数えない
 */
function movesToNextCall(a, b) {
  const x = a.callStack?.[a.callStack.length - 1]?.callId;
  const y = b.callStack?.[b.callStack.length - 1]?.callId;
  return a.flow === b.flow && x != null && y != null && x !== y;
}

export class StepController {
  /** @type {import('./debugger-adapter.js').DebuggerAdapter} */
  #adapter;

  /** @type {Granularity} */
  #granularity = 'human';

  /**
   * @param {import('./debugger-adapter.js').DebuggerAdapter} adapter
   */
  constructor(adapter) {
    this.#adapter = adapter;
  }

  /** 選んだ実行の流れの番号（GoVisualizer の ADR-008。「この流れだけ進む」）。null なら全部の流れのイベントで止まる */
  #flowFilter = null;

  /** @param {number|null} id */
  setFlowFilter(id) {
    this.#flowFilter = id;
  }

  /** @returns {number|null} */
  getFlowFilter() {
    return this.#flowFilter;
  }

  /**
   * once() を 1 回行い、流れを選んでいれば、ほかの流れのイベントにいる間は once() をくり返す。
   * 進む向き（dir：1 は前、-1 は後ろ）に選んだ流れのイベントがもうなければ（流れが終わった・まだ始まっていない）、
   * くり返さずにふつうに 1 回だけ進む（終わりまで飛ばない）
   */
  #withFlow(dbg, once, dir = 1) {
    const start = dbg.cursor;
    once();
    const id = this.#flowFilter;
    if (id === null) return;
    const trace = dbg.trace;
    const ahead = (from) => {
      for (let i = from; i >= 0 && i < trace.length; i += dir) if (trace[i].flow === id) return true;
      return false;
    };
    if (!ahead(start + dir)) return;
    for (;;) {
      const ev = trace[dbg.cursor];
      if (!ev || ev.flow === undefined || ev.flow === id) return;
      const before = dbg.cursor;
      once();
      if (dbg.cursor === before) return;
    }
  }

  // ── 粒度設定 ──────────────────────────────────────────────────────────────

  /**
   * @param {Granularity} g
   */
  setGranularity(g) {
    this.#granularity = g;
  }

  /** @returns {Granularity} */
  getGranularity() {
    return this.#granularity;
  }

  // ── ステップ操作（式単位） ────────────────────────────────────────────────

  /** 式単位で 1 ステップ前進（stepIn） */
  stepExprForward() {
    const dbg = this.#adapter.getDebugger();
    if (!dbg || dbg.isDone()) return;
    const before = dbg.cursor;
    this.#withFlow(dbg, () => dbg.stepIn());
    this.#adapter.moveTo(dbg.cursor);
    const { loc, callDepth } = this.#locInfo(dbg);
    sessionLogger.logStep('exprFwd', before, dbg.cursor, loc, callDepth);
  }

  /** 式単位で 1 ステップ後退（stepBack） */
  stepExprBackward() {
    const dbg = this.#adapter.getDebugger();
    if (!dbg || dbg.cursor === 0) return;
    const before = dbg.cursor;
    this.#withFlow(dbg, () => dbg.stepBack(), -1);
    this.#adapter.moveTo(dbg.cursor);
    const { loc, callDepth } = this.#locInfo(dbg);
    sessionLogger.logStep('exprBack', before, dbg.cursor, loc, callDepth);
  }

  // ── ステップ操作（文単位） ────────────────────────────────────────────────

  /** 文単位で 1 ステップ前進（次の文の完了地点まで、1クリック=1文） */
  stepStmtForward() {
    const dbg = this.#adapter.getDebugger();
    if (!dbg || dbg.isDone()) return;
    const before = dbg.cursor;
    this.#withFlow(dbg, () => this.#stmtForwardOnce(dbg));
    this.#adapter.moveTo(dbg.cursor);
    const { loc, callDepth } = this.#locInfo(dbg);
    sessionLogger.logStep('stmtFwd', before, dbg.cursor, loc, callDepth);
  }

  /** 文単位で 1 ステップ後退（前の文の完了地点まで、1クリック=1文） */
  stepStmtBackward() {
    const dbg = this.#adapter.getDebugger();
    if (!dbg || dbg.cursor === 0) return;
    const before = dbg.cursor;
    this.#withFlow(dbg, () => this.#stmtBackwardOnce(dbg), -1);
    this.#adapter.moveTo(dbg.cursor);
    const { loc, callDepth } = this.#locInfo(dbg);
    sessionLogger.logStep('stmtBack', before, dbg.cursor, loc, callDepth);
  }

  // ── ステップ操作（人間単位） ──────────────────────────────────────────────

  /** 人間単位で 1 ステップ前進（humanStep） */
  stepHumanForward() {
    const dbg = this.#adapter.getDebugger();
    if (!dbg || dbg.isDone()) return;
    const before = dbg.cursor;
    this.#withFlow(dbg, () => dbg.humanStep());
    this.#adapter.moveTo(dbg.cursor);
    const { loc, callDepth } = this.#locInfo(dbg);
    sessionLogger.logStep('humanFwd', before, dbg.cursor, loc, callDepth);
  }

  /** 人間単位で 1 ステップ後退（humanStepBack） */
  stepHumanBackward() {
    const dbg = this.#adapter.getDebugger();
    if (!dbg || dbg.cursor === 0) return;
    const before = dbg.cursor;
    this.#withFlow(dbg, () => dbg.humanStepBack(), -1);
    this.#adapter.moveTo(dbg.cursor);
    const { loc, callDepth } = this.#locInfo(dbg);
    sessionLogger.logStep('humanBack', before, dbg.cursor, loc, callDepth);
  }

  // ── ステップ操作（関数呼び出し単位） ─────────────────────────────────────

  /**
   * 関数呼び出し単位で前進。
   * callDepth が現在と異なるか、別の呼び出しに移った最初の trace イベントへジャンプする。
   * （関数エントリ↑ or リターン↓ のたびに止まる）
   */
  stepCallForward() {
    const dbg = this.#adapter.getDebugger();
    if (!dbg || dbg.isDone()) return;
    const before      = dbg.cursor;
    const trace       = dbg.trace;
    this.#withFlow(dbg, () => {
      if (dbg.cursor >= trace.length) return;
      const startDepth  = trace[dbg.cursor]?.callDepth ?? 0;
      let   next        = dbg.cursor + 1;
      while (next < trace.length && trace[next].callDepth === startDepth && !movesToNextCall(trace[next - 1], trace[next])) {
        next++;
      }
      dbg.cursor = Math.min(next, trace.length);
    });
    const target = dbg.cursor;
    this.#adapter.moveTo(target);
    const { loc, callDepth } = this.#locInfo(dbg);
    sessionLogger.logStep('callFwd', before, target, loc, callDepth);
  }

  /**
   * 関数呼び出し単位で後退。
   * callDepth が現在と異なるか、別の呼び出しだった直前の trace イベントへジャンプする。
   */
  stepCallBackward() {
    const dbg = this.#adapter.getDebugger();
    if (!dbg || dbg.cursor === 0) return;
    const before     = dbg.cursor;
    const trace      = dbg.trace;
    this.#withFlow(dbg, () => {
      if (dbg.cursor === 0) return;
      const startDepth = trace[dbg.cursor]?.callDepth ?? 0;
      let   prev       = dbg.cursor - 1;
      while (prev > 0 && trace[prev].callDepth === startDepth && !(trace[prev + 1] && movesToNextCall(trace[prev], trace[prev + 1]))) {
        prev--;
      }
      dbg.cursor = prev;
    }, -1);
    const prev = dbg.cursor;
    this.#adapter.moveTo(prev);
    const { loc, callDepth } = this.#locInfo(dbg);
    sessionLogger.logStep('callBack', before, prev, loc, callDepth);
  }

  // ── 後方互換: 粒度指定ステップ ───────────────────────────────────────────

  /** @deprecated 式/文ボタンを直接使うこと */
  stepForward() {
    switch (this.#granularity) {
      case 'expr':  this.stepExprForward();  break;
      case 'stmt':  this.stepStmtForward();  break;
      case 'func': {
        const dbg = this.#adapter.getDebugger();
        if (!dbg || dbg.isDone()) return;
        dbg.stepOut();
        this.#adapter.moveTo(dbg.cursor);
        break;
      }
      case 'human': {
        const dbg = this.#adapter.getDebugger();
        if (!dbg || dbg.isDone()) return;
        dbg.humanStep();
        this.#adapter.moveTo(dbg.cursor);
        break;
      }
    }
  }

  /** @deprecated 式/文ボタンを直接使うこと */
  stepBackward() {
    switch (this.#granularity) {
      case 'expr':  this.stepExprBackward();  break;
      case 'stmt':  this.stepStmtBackward();  break;
      case 'func': {
        const dbg = this.#adapter.getDebugger();
        if (!dbg || dbg.cursor === 0) return;
        this.#stepOutBack(dbg);
        this.#adapter.moveTo(dbg.cursor);
        break;
      }
      case 'human': {
        const dbg = this.#adapter.getDebugger();
        if (!dbg || dbg.cursor === 0) return;
        dbg.humanStepBack();
        this.#adapter.moveTo(dbg.cursor);
        break;
      }
    }
  }

  /** 先頭（cursor = 0）へ移動 */
  goToStart() {
    const dbg = this.#adapter.getDebugger();
    const before = dbg?.cursor ?? 0;
    this.#adapter.moveTo(0);
    const { loc, callDepth } = this.#locInfo(dbg);
    sessionLogger.logStep('goStart', before, 0, loc, callDepth);
  }

  /** 末尾（cursor = trace.length）へ移動 */
  goToEnd() {
    const dbg = this.#adapter.getDebugger();
    if (!dbg) return;
    const before = dbg.cursor;
    const target = dbg.trace.length;
    this.#adapter.moveTo(target);
    const { loc, callDepth } = this.#locInfo(dbg);
    sessionLogger.logStep('goEnd', before, target, loc, callDepth);
  }

  /**
   * 任意の cursor 位置へジャンプ（スライダー操作）
   * @param {number} cursor
   */
  jumpTo(cursor) {
    const dbg = this.#adapter.getDebugger();
    const before = dbg?.cursor ?? 0;
    this.#adapter.moveTo(cursor);
    const { loc, callDepth } = this.#locInfo(dbg);
    sessionLogger.logStep('slider', before, cursor, loc, callDepth);
  }

  // ── 内部ヘルパー ──────────────────────────────────────────────────────────

  /**
   * 現在の cursor 位置に対応する loc/callDepth を返す（BhvVisualizer連携ログ用）。
   * @param {*} dbg JSDebugger インスタンス（null 許容）
   * @returns {{ loc: {line:number,column:number}|null, callDepth: number|null }}
   */
  #locInfo(dbg) {
    const ev = dbg?.trace?.[dbg.cursor];
    return { loc: ev?.loc ?? null, callDepth: ev?.callDepth ?? null };
  }

  /**
   * stmt 粒度の前進を1回分進める。
   * - 実際の文の enter に到達するまで、入れ物ノード（STMT_CONTAINER_TYPES）の
   *   enter・前の文の exit を stepIn() で1歩ずつ透過的に読み飛ばす
   * - 実際の文の enter に着いたら stepOver() で対応する exit へ一気に飛ぶ
   *   （これが「1文実行」の着地点）
   */
  #stmtForwardOnce(dbg) {
    if (dbg.isDone()) return;
    while (!dbg.isDone()) {
      const ev = dbg.getCurrentEvent();
      if (ev.phase === 'enter' && !STMT_CONTAINER_TYPES.has(ev.nodeType)) break;
      dbg.stepIn();
    }
    if (!dbg.isDone()) dbg.stepOver();
  }

  /**
   * stmt 粒度の後退を1回分進める。
   * #stmtForwardOnce() を cursor=0 から再生し、目的の cursor の直前の着地点を採用する
   * （前進アルゴリズムと厳密に対称になることをテストで確認済み。ネストしたブロック・
   * ループ・関数呼び出しなど、matchIdx を逆算する素朴な実装では正しく扱えないケースが
   * あったため、この「前進の再生」方式を採用した）。
   */
  #stmtBackwardOnce(dbg) {
    if (dbg.cursor === 0) return;
    const target = dbg.cursor;
    dbg.cursor = 0;
    let last = 0;
    while (dbg.cursor < target && !dbg.isDone()) {
      this.#stmtForwardOnce(dbg);
      if (dbg.cursor >= target) break;
      last = dbg.cursor;
    }
    dbg.cursor = last;
  }

  /**
   * func 粒度の後退:
   * callDepth が増える最初の enter を逆方向に探す。
   */
  #stepOutBack(dbg) {
    if (dbg.cursor === 0) return;
    const currentCallDepth = dbg.getCurrentEvent()?.callDepth ?? 0;

    if (currentCallDepth === 0) {
      dbg.cursor = 0;
      return;
    }

    for (let i = dbg.cursor - 1; i >= 0; i--) {
      const ev = dbg.trace[i];
      if (ev.phase === 'enter' && ev.callDepth < currentCallDepth) {
        dbg.cursor = i;
        return;
      }
    }
    dbg.cursor = 0;
  }
}
