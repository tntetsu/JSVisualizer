/**
 * trace-builder.js — trace 配列の事前集計
 *
 * JSDebugger が記録した trace[] を一度だけ走査して、
 * 各ビューが必要とする集計データを生成する。
 */

import { flattenEnv, BUILTIN_NAMES } from '../utils/format.js';
import { getLanguage } from '../lang/index.js';
import { vm } from '../utils/value-model.js';
import { walkPost } from './tree-walk.js';

/** 関数・クラス値か判定（列/変数に載せない対象） */
function isFunctionVal(v) {
  if (typeof v === 'function') return true;
  if (v && typeof v === 'object') {
    return v.__type__ === 'JSFunction' || v.__type__ === 'JSClass';
  }
  return false;
}

export class TraceBuilder {
  /** @type {Object[]} TraceEvent の配列 */
  #trace;

  /** @type {string} 元ソースコード */
  #source;

  /** @type {Set<number>|null} キャッシュ */
  #humanIndicesCache = null;

  /** @type {Map<number, number>|null} キャッシュ */
  #heatmapCache = null;

  /** @type {Object[]|null} キャッシュ（全関数呼び出し） */
  #fullCallTreeCache = null;

  /** @type {Object[]|null} キャッシュ（再帰呼び出しのみ） */
  #recursionTreeCache = null;

  /** @type {Object[]|null} キャッシュ（全関数呼び出しツリー公開用） */
  #callTreeCache = null;

  /** @type {Object[]|null} キャッシュ */
  #lifetimeCache = null;

  /** @type {Object|null} キャッシュ（旧 buildControlFlow 用） */
  #controlFlowCache = null;

  /** @type {Object|null} AST（buildCFG 用） */
  #ast = null;

  /** @type {Object[]|null} キャッシュ（buildCFG 用） */
  #cfgCache = null;

  /**
   * @param {Object[]} trace   JSDebugger.trace
   * @param {string}  [source] 元ソースコード
   * @param {Object}  [ast]    JSDebugger.ast（制御フロービュー用）
   */
  constructor(trace, source = '', ast = null) {
    this.#trace  = trace;
    this.#source = source;
    this.#ast    = ast;
  }

  // ── Phase 1 ───────────────────────────────────────────────────────────────

  /**
   * humanStep で停止するインデックスの Set を返す。
   *
   * 停止条件（JSDebugger._getHumanIndices と同定義）:
   *   enter: ExpressionStatement / IfStatement / LoopStatement / BreakStatement / ContinueStatement
   *   exit:  VariableDeclaration / AssignmentExpression / UpdateExpression
   *          / ReturnStatement / ThrowStatement / CallExpression
   *
   * VariableDeclaration / ReturnStatement / ThrowStatement は exit を使う。
   * exit 時点で初めて値が env に確定するため（enter 時点では未確定）。
   *
   * @returns {Set<number>}
   */
  buildHumanIndices() {
    if (this.#humanIndicesCache) return this.#humanIndicesCache;

    const set = new Set();

    // 行を作るノード型は言語プロファイルの traceRowTypes（JS は lang/javascript.js）。
    // WhileStatement / ForStatement は条件式評価ごとに個別追加するため enter には含めない
    const { enter, exit } = getLanguage().traceRowTypes;
    const HUMAN_ENTER_TYPES = new Set(enter);
    const HUMAN_EXIT_TYPES  = new Set(exit);

    for (let i = 0; i < this.#trace.length; i++) {
      const ev = this.#trace[i];
      if (ev.phase === 'enter' && HUMAN_ENTER_TYPES.has(ev.nodeType)) {
        set.add(i);
      } else if (ev.phase === 'exit' && HUMAN_EXIT_TYPES.has(ev.nodeType)) {
        set.add(i);
      }

      // WhileStatement / DoWhileStatement: 条件式 exit を全イテレーション分追加
      if (ev.phase === 'enter' &&
          (ev.nodeType === 'WhileStatement' || ev.nodeType === 'DoWhileStatement')) {
        const loopDepth = ev.depth;
        const endIdx    = ev.matchIdx ?? this.#trace.length;
        for (let j = i + 1; j < endIdx; j++) {
          const inner = this.#trace[j];
          if (inner.phase === 'exit' &&
              inner.depth === loopDepth + 1 &&
              inner.nodeType !== 'BlockStatement') {
            set.add(j);
          }
        }
      }

      // ForStatement: テスト式 exit と更新式 exit を全イテレーション分追加
      // init（VariableDeclaration）は HUMAN_EXIT_TYPES で既にカバー
      if (ev.phase === 'enter' && ev.nodeType === 'ForStatement') {
        const forDepth = ev.depth;
        const endIdx   = ev.matchIdx ?? this.#trace.length;
        for (let j = i + 1; j < endIdx; j++) {
          const inner = this.#trace[j];
          if (inner.phase === 'exit' &&
              inner.depth === forDepth + 1 &&
              inner.nodeType !== 'VariableDeclaration' &&
              inner.nodeType !== 'BlockStatement') {
            set.add(j);
          }
        }
      }
    }

    if (this.#trace.length > 0) set.add(0);

    this.#humanIndicesCache = set;
    return set;
  }

  // ── Phase 3 ───────────────────────────────────────────────────────────────

  /**
   * 行ごとの実行回数を返す。
   * @returns {Map<number, number>}  Map<行番号(1始まり), 実行回数>
   */
  buildHeatmap() {
    if (this.#heatmapCache) return this.#heatmapCache;

    const map = new Map();
    for (const ev of this.#trace) {
      if (ev.phase === 'enter' && ev.loc) {
        const line = ev.loc.line;
        map.set(line, (map.get(line) ?? 0) + 1);
      }
    }

    this.#heatmapCache = map;
    return map;
  }

  // ── Phase 4 ───────────────────────────────────────────────────────────────

  /**
   * 全関数呼び出しツリーを構築する（内部メソッド）。
   *
   * ノード構造:
   *   { id, funcName, args, returnVal,
   *     callStepIdx, returnStepIdx, treeDepth, children[] }
   *
   * 関数の進入／復帰は、呼び出しの深さの増減と、フレームの番号（callId）の変化で検出する（#syncCalls）。
   *
   * @returns {Object[]} ルートノードの配列
   */
  #buildFullCallTree() {
    if (this.#fullCallTreeCache !== null) return this.#fullCallTreeCache;
    if (this.#trace.some(ev => ev.flows)) return (this.#fullCallTreeCache = this.#buildFlowCallTree());

    const roots = [];
    const stack = [];   // 開いている呼び出し（外→内）。{ node, callId, bodyDepth, last }
    const ids = { next: 0 };
    const base = this.#trace[0]?.callDepth ?? 0;

    for (let i = 1; i < this.#trace.length; i++) {
      const ev = this.#trace[i];
      const cs = ev.callStack;
      // 番号のあるトレースは、callDepth でなくフレームの数で見る（番号とフレームを 1 つずつ合わせるため）
      const depth = (cs?.length && cs[cs.length - 1].callId != null ? cs.length : (ev.callDepth ?? 0)) - base;
      this.#syncCalls(stack, cs, base, depth, i, ids, roots, () => null);
    }

    // 未クローズのノードを閉じる（例: 実行途中で停止）
    const lastIdx = this.#trace.length - 1;
    while (stack.length > 0) {
      const { node } = stack.pop();
      if (node.returnStepIdx === null) node.returnStepIdx = lastIdx;
    }

    this.#fullCallTreeCache = roots;
    return roots;
  }

  /**
   * 実行の流れ（ゴルーチン・ジェネレーター）があるトレースの呼び出しツリー（GoVisualizer の ADR-008 の 4・台帳 XR-027）。
   *
   * 流れを切り替えると callDepth は別の流れの深さになるので、流れごとにノードのスタックと前の深さを持ち、
   * そのイベントの流れ（ev.flow）の深さの増減とフレームの番号だけを見る。next() でつながったジェネレーターは、callStack の base から上が自分のフレーム。
   * 流れの最初の呼び出しは、その流れを作った時（flows に初めて現れたイベント）に動いていた流れの、一番内側の呼び出しの子にし、
   * spawned（点線の枝）を付ける。流れが終わった（状態 done）ら、開いたままの呼び出しを閉じる。終わらなかった流れの呼び出しは開いたまま。
   * flows のないイベント（流れが 1 つの間）は main の流れ。ジェネレーターを何度再開しても、1 つの呼び出しは 1 つのノード
   */
  #buildFlowCallTree() {
    const roots = [];
    const ids = { next: 0 };
    const MAIN = Symbol('main');
    const st = new Map();   // 流れ → 開いている呼び出し（外→内。#syncCalls の stack）
    const get = (k) => { if (!st.has(k)) st.set(k, []); return st.get(k); };
    const spawnParent = new Map();   // 流れ → 作った時の親のノード（null なら根）
    const known = new Set();
    const closed = new Set();
    let mainId = null;
    const keyOf = (id) => (id === undefined || id === null || id === mainId ? MAIN : id);
    const mainBase = this.#trace[0]?.callDepth ?? 0;

    for (let i = 1; i < this.#trace.length; i++) {
      const ev = this.#trace[i];
      const flows = ev.flows ?? null;
      if (flows) {
        if (mainId === null) mainId = flows.find(f => f.kind === 'main')?.id ?? flows[0]?.id ?? null;
        const creator = get(keyOf(ev.flow));
        for (const f of flows) {
          if (known.has(f.id)) continue;
          known.add(f.id);
          if (f.id === mainId) continue;
          // 初めて現れた流れ：作ったのは、前のイベントの時点で動いていた流れ（このイベントの流れが新しい流れなら、前のイベントの流れ）
          const prevFlow = this.#trace[i - 1]?.flow;
          const by = ev.flow === f.id ? get(keyOf(prevFlow)) : creator;
          spawnParent.set(f.id, by[by.length - 1]?.node ?? null);
        }
      }
      const key = keyOf(ev.flow);
      const me = flows?.find(f => f.id === ev.flow);
      const base = (me?.base ?? 0) + (key === MAIN ? mainBase : 0);
      const depth = (ev.callStack ? ev.callStack.length : (ev.callDepth ?? 0)) - base;
      this.#syncCalls(get(key), ev.callStack, base, depth, i, ids, roots, (node) => {
        if (key === MAIN) return null;
        node.spawned = true;
        node.flow = key;
        return spawnParent.get(key) ?? null;
      });

      // 終わった流れの、開いたままの呼び出しを閉じる
      if (flows) {
        for (const f of flows) {
          if (f.state !== 'done' || closed.has(f.id) || f.id === mainId) continue;
          closed.add(f.id);
          const fs = st.get(f.id);
          while (fs?.length) { const { node } = fs.pop(); if (node.returnStepIdx === null) node.returnStepIdx = i; }
        }
      }
    }

    // 終わりまで開いたままの呼び出し（リーク・デッドロックで止まったままの流れ）は、returnStepIdx を null のまま残す（最後まで「実行中」に見せる）
    return roots;
  }

  /**
   * 開いている呼び出し stack を、イベント i のコールスタックに合わせる：なくなった呼び出しを閉じ、新しい呼び出しの箱を開く。
   *
   * 組み込み関数から続けて呼ばれた呼び出し（sorted の key・map・sort のコールバック）は、間に浅いイベントがなく、深さが変わらない。
   * そこで、深さが同じでもフレームの番号（callId）が変わったら別の呼び出しとする。番号のないトレースは、深さだけで見る（台帳 XR-076）
   * @param {{ node: object, callId: number|null, bodyDepth: number|null, last: object|null }[]} stack
   *   bodyDepth は本体の深さ（フレームの中で一番浅い ev.depth）、last は本体の exit（その後に続きのイベントがあれば null）
   * @param {Object[]|undefined} frames  イベントのコールスタック（base から上が、この木で見るフレーム）
   * @param {number} base
   * @param {number} depth  base から数えた呼び出しの深さ
   * @param {number} i      イベントの位置
   * @param {{ next: number }} ids  次のノードの番号
   * @param {Object[]} roots
   * @param {(node: object) => object|null} outerParent  stack が空のときの親（なければ null で、根になる）
   */
  #syncCalls(stack, frames, base, depth, i, ids, roots, outerParent) {
    const ev = this.#trace[i];
    // 番号は呼び出しごとに違うので、内側から見て同じ呼び出しがあれば、その外側も同じ（深い再帰でも、毎回全部は比べない）
    let keep = Math.min(stack.length, Math.max(depth, 0));
    while (keep > 0) {
      const id = frames?.[base + keep - 1]?.callId ?? null;
      const open = stack[keep - 1].callId;
      if (open === null || id === null || open === id) break;
      keep--;
    }

    for (let innermost = true; stack.length > keep; innermost = false) {
      const call = stack.pop();
      call.node.returnStepIdx = i;
      const direct = stack.length === keep && depth === keep;   // ev は、この呼び出しを呼んだ側のイベント
      // 番号のないトレースは、浅くなったイベントの値を、一番内側の呼び出しの戻り値とする
      const value = call.callId === null ? (innermost ? ev.value : undefined) : this.#returnValue(call, direct ? ev : null);
      if (value !== undefined) call.node.returnVal = value;
    }

    while (stack.length < depth) {
      const frame = frames?.[base + stack.length] ?? frames?.[frames.length - 1];
      const node = {
        id:             ids.next++,
        funcName:       frame?.name ?? '(anonymous)',
        args:           Array.isArray(frame?.args) ? frame.args.slice() : [],
        returnVal:      undefined,
        callStepIdx:    i,
        returnStepIdx:  null,
        treeDepth:      0,
        children:       [],
      };
      const parent = stack.length > 0 ? stack[stack.length - 1].node : outerParent(node);
      if (parent) {
        node.treeDepth = parent.treeDepth + 1;
        parent.children.push(node);
      } else {
        roots.push(node);
      }
      stack.push({ node, callId: frame?.callId ?? null, bodyDepth: null, last: null });
    }

    const top = stack[stack.length - 1];
    if (top) {
      // 引数の既定値・C++ の初期化子は、本体より先に、本体より深い所で動くことがある
      top.bodyDepth = Math.min(top.bodyDepth ?? Infinity, ev.depth);
      top.last = ev.phase === 'exit' && ev.depth === top.bodyDepth ? ev : null;
    }
  }

  /**
   * 終わった呼び出しの戻り値。
   *
   * 呼んだ側の式の値は、組み込み関数が呼んだときは組み込み関数の結果（sorted が返すリストなど）なので、そのままは使えない。
   * - 呼んだ側の式が、その関数を名前で直接呼んだもの：式の値（戻り値の型に直した後の値。Java の double の関数の return 6 は 6.0）
   * - ほか：本体の値（どの言語のエンジンも、return の値を本体の exit に載せる）。フレームの最後のイベントが本体の exit で
   *   なければ、例外で抜けたので、値はない
   * - 本体の値がない（コンストラクター・Python の return のない関数）：作った物・None のときだけ、式の値
   * - プログラムが呼んだ main：値を出さない（今までどおり）
   * @param {{ node: object, last: object|null }} call
   * @param {object|null} callerEv  呼び出しのすぐ後の、呼んだ側のイベント（なければ null）
   */
  #returnValue(call, callerEv) {
    if (callerEv?.nodeType === 'Program') return undefined;
    const outer = callerEv?.phase === 'exit' ? callerEv.value : undefined;
    let kind = null;
    if (outer !== undefined) {
      const callee = this.#trace[callerEv.matchIdx + 1];   // 式の最初の子。関数を名前で呼ぶ式なら、呼ばれる関数
      const fn = callee?.phase === 'enter' ? this.#trace[callee.matchIdx]?.value : undefined;
      if (fn !== undefined) kind = vm().kind(fn);
      if ((kind === 'function' || kind === 'class') && fn.name === call.node.funcName) return outer;
    }
    if (!call.last) return undefined;
    if (call.last.value !== undefined || outer === undefined) return call.last.value;
    const made = kind === 'class' || (/^(New|Construct)Expression$/.test(callerEv.nodeType) && kind !== 'native');
    return made || vm().kind(outer) === 'none' ? outer : undefined;
  }

  /**
   * ノードの cost（subtree サイズ）を計算して付与する（葉=1、内部ノード=1+子の合計）。
   * buildRecursionTree()・buildCallTree() で共有する。
   * @param {Object} node
   * @returns {number}
   */
  #computeCost(node) {
    // 帰りがけ順で、子の cost を先に求める（深い再帰でも JS のスタックを使わない。XR-021）
    walkPost([node], n => { n.cost = 1 + n.children.reduce((s, c) => s + c.cost, 0); });
    return node.cost;
  }

  /**
   * 再帰呼び出しのみを含むツリーを返す。
   *
   * 全呼び出しツリーから「子の funcName === 親の funcName」となる
   * 再帰的な呼び出しのみを再帰的にフィルタリングする。
   * 再帰ノードが存在する場合は cost プロパティも付与する（葉=1、親=1+子の合計）。
   *
   * @returns {Object[]} ルートノードの配列（再帰呼び出しがない場合は空配列）
   */
  buildRecursionTree() {
    if (this.#recursionTreeCache !== null) return this.#recursionTreeCache;

    const fullRoots = this.#buildFullCallTree();

    // 再帰的フィルタリング: 同名関数の子のみ保持（明示的なスタックで写す。深い再帰でも JS のスタックを使わない。XR-021）
    function filterRecursive(root) {
      const top = { ...root, children: [] };
      const stack = [[root, top]];
      while (stack.length) {
        const [node, copy] = stack.pop();
        for (const c of node.children) {
          if (c.funcName !== node.funcName) continue;
          const cc = { ...c, children: [] };
          copy.children.push(cc);
          stack.push([c, cc]);
        }
      }
      return top;
    }

    // 再帰的な子を持つルートのみ保持
    const filtered = fullRoots
      .map(r => filterRecursive(r))
      .filter(r => r.children.length > 0);

    filtered.forEach(r => this.#computeCost(r));

    this.#recursionTreeCache = filtered;
    return filtered;
  }

  /**
   * 全関数呼び出しツリーのルートノード配列を返す。
   *
   * 再帰に限らず全関数呼び出しを含む。CallTree ビューが利用する。
   * 各ノードに cost（subtree サイズ）を付与する。
   *
   * @returns {Object[]} ルートノードの配列
   */
  buildCallTree() {
    if (this.#callTreeCache !== null) return this.#callTreeCache;
    this.#callTreeCache = this.#buildFullCallTree();
    this.#callTreeCache.forEach(r => this.#computeCost(r));
    return this.#callTreeCache;
  }

  /**
   * 変数ライフタイム情報を返す。
   *
   * 各エントリ: { varName, callDepth, startHi, endHi }
   *   startHi / endHi は getHumanStepList() 配列のインデックス（0始まり）。
   *
   * 同名変数が異なる callDepth で現れる場合は別エントリとして記録する。
   *
   * @returns {Array<{varName:string, callDepth:number, startHi:number, endHi:number}>}
   */
  buildLifetime() {
    if (this.#lifetimeCache !== null) return this.#lifetimeCache;

    const humanSteps = this.getHumanStepList();

    // key = `${callDepth}:${varName}` → { varName, callDepth, startHi, endHi }
    const varMap = new Map();

    for (let hi = 0; hi < humanSteps.length; hi++) {
      const si = humanSteps[hi];
      const ev = this.#trace[si];
      if (!ev?.env) continue;

      const callDepth = ev.callDepth ?? 0;
      const vars      = flattenEnv(ev.env);

      for (const [name, val] of vars) {
        if (BUILTIN_NAMES.has(name)) continue;
        if (isFunctionVal(val))      continue;

        const key = `${callDepth}:${name}`;
        if (!varMap.has(key)) {
          varMap.set(key, { varName: name, callDepth, startHi: hi, endHi: hi });
        } else {
          varMap.get(key).endHi = hi;
        }
      }
    }

    this.#lifetimeCache = [...varMap.values()]
      .sort((a, b) => a.startHi - b.startHi || a.varName.localeCompare(b.varName));
    return this.#lifetimeCache;
  }

  /**
   * 制御フローグラフデータを返す。
   *
   * 返り値:
   *   nodes: CFGNode[]  { lineNo, text, count, firstSeen }
   *   edges: CFGEdge[]  { from, to, count }
   *   humanSteps: number[]
   *
   * humanStep を順に辿り、行番号の遷移からグラフを構築する。
   *
   * @returns {{ nodes: Object[], edges: Object[], humanSteps: number[] }}
   */
  buildControlFlow() {
    if (this.#controlFlowCache !== null) return this.#controlFlowCache;

    const humanSteps  = this.getHumanStepList();
    const sourceLines = this.#source.split('\n');

    // Map<lineNo, { lineNo, text, count, firstSeen }>
    const nodeMap = new Map();
    // Map<`${from}->${to}`, { from, to, count }>
    const edgeMap = new Map();

    let firstSeenCounter = 0;
    let prevLine = -1;

    for (const si of humanSteps) {
      const ev = this.#trace[si];
      if (!ev?.loc) continue;

      const lineNo = ev.loc.line;
      const text   = (sourceLines[lineNo - 1] ?? '').trimStart();

      if (!nodeMap.has(lineNo)) {
        nodeMap.set(lineNo, { lineNo, text, count: 0, firstSeen: firstSeenCounter++ });
      }
      nodeMap.get(lineNo).count++;

      if (prevLine !== -1 && prevLine !== lineNo) {
        const key = `${prevLine}->${lineNo}`;
        if (!edgeMap.has(key)) {
          edgeMap.set(key, { from: prevLine, to: lineNo, count: 0 });
        }
        edgeMap.get(key).count++;
      }

      prevLine = lineNo;
    }

    this.#controlFlowCache = {
      nodes: [...nodeMap.values()].sort((a, b) => a.firstSeen - b.firstSeen),
      edges: [...edgeMap.values()],
      humanSteps,
    };
    return this.#controlFlowCache;
  }

  /**
   * AST から構造的 CFG スコープ配列を生成する（制御フロービュー用）。
   * 返り値: Array<{ name:string, params:string[], items:CfgItem[] }>
   * CfgItem の type: 'stmt'|'return'|'jump'|'if'|'while'|'for'|'do-while'|'seq'
   * while・for の else_ は、ループの else（Python の orelse。break しなかったときに実行する）。ない言語・ループでは null
   * @returns {Object[]}
   */
  buildCFG() {
    if (this.#cfgCache !== null) return this.#cfgCache;
    if (!this.#ast) { this.#cfgCache = []; return []; }
    const b = new CfgBuilder(this.#trace, this.#source);
    this.#cfgCache = b.build(this.#ast);
    return this.#cfgCache;
  }

  // ── ユーティリティ ────────────────────────────────────────────────────────

  /**
   * humanStep インデックスの配列をソート済みで返す。
   * @returns {number[]}
   */
  getHumanStepList() {
    return [...this.buildHumanIndices()].sort((a, b) => a - b);
  }

  /** trace 全体の長さ */
  get length() {
    return this.#trace.length;
  }

  /** 生の trace 配列（ビュー側での参照用） */
  get trace() {
    return this.#trace;
  }

  /** 元ソースコード */
  get source() {
    return this.#source;
  }
}

// ── CfgBuilder ────────────────────────────────────────────────────────────

class CfgBuilder {
  #lines;      // string[]  ソース行（1-indexed: lines[0] = 行1）
  #execOf;     // Map<lineNo, count>
  #seq = 0;

  constructor(trace, source) {
    this.#lines  = source.split('\n');
    this.#execOf = new Map();
    // 前回カウントした行と異なる行への enter 時だけカウントする。
    // 同一行に複数の AST ノード enter が来ても 1 実行として扱う。
    let prevLine = -1;
    for (const ev of trace) {
      if (ev.phase === 'enter' && ev.loc?.line) {
        const l = ev.loc.line;
        if (l !== prevLine) {
          this.#execOf.set(l, (this.#execOf.get(l) ?? 0) + 1);
          prevLine = l;
        }
      }
    }
  }

  build(ast) {
    const scopes = [];
    // グローバルスコープ。クラスの中のメソッドを描く言語（Java）で、プログラムの直下に文がないときは出さない
    const globalItems = this.#region(ast.body ?? []);
    if (!(this.#opts.classMethods && globalItems.length === 0)) scopes.push({ name: 'global', params: [], items: globalItems });
    // 各関数定義をスコープとして追加
    this.#collectFuncs(ast.body ?? [], scopes);
    return scopes;
  }

  /** 言語プロファイルの controlFlow（省略できる。JS は持たない）：classMethods・switchCases */
  get #opts() { return getLanguage().controlFlow ?? {}; }

  // ── ID 生成 ───────────────────────────────────────────────────────────────

  #id() { return `cf${this.#seq++}`; }

  // ── ソース取得 ────────────────────────────────────────────────────────────

  #text(lineNo) {
    if (lineNo < 1 || lineNo > this.#lines.length) return '';
    return this.#lines[lineNo - 1].trim();
  }

  #exec(lineNo) { return this.#execOf.get(lineNo) ?? 0; }

  // ── 文列を CfgItem 配列に変換 ─────────────────────────────────────────────

  #region(stmts) {
    const items = [];
    for (const s of stmts ?? []) {
      const item = this.#stmt(s);
      if (item !== null) items.push(item);
    }
    return items;
  }

  #body(node) {
    if (!node) return [];
    if (node.type === 'BlockStatement') return this.#region(node.body ?? []);
    const item = this.#stmt(node);
    return item ? [item] : [];
  }

  #stmt(node) {
    if (!node) return null;
    const line = node.loc?.line ?? 0;

    switch (node.type) {
      case 'IfStatement':
        return {
          type: 'if', id: this.#id(),
          condLine:  line,
          condLabel: this.#text(line),
          execCount: this.#exec(line),
          then_: this.#body(node.consequent),
          else_: node.alternate ? this.#body(node.alternate) : null,
        };

      case 'WhileStatement':
        return {
          type: 'while', id: this.#id(),
          condLine:  line,
          condLabel: this.#text(line),
          execCount: this.#exec(line),
          body: this.#body(node.body),
          else_: node.orelse ? this.#body(node.orelse) : null,
        };

      case 'DoWhileStatement':
        return {
          type: 'do-while', id: this.#id(),
          condLine:  node.test?.loc?.line ?? line,
          condLabel: this.#text(line),
          execCount: this.#exec(line),
          body: this.#body(node.body),
        };

      case 'ForStatement':
      case 'ForOfStatement':
      case 'ForInStatement':
        return {
          type: 'for', id: this.#id(),
          condLine:  line,
          condLabel: this.#text(line),
          execCount: this.#exec(line),
          body: this.#body(node.body),
          else_: node.orelse ? this.#body(node.orelse) : null,
        };

      case 'ReturnStatement':
        return {
          type: 'return', id: this.#id(),
          lineStart: line, lineEnd: line,
          label: this.#text(line),
          execCount: this.#exec(line),
        };

      case 'BreakStatement':
      case 'ContinueStatement':
        return {
          type: 'jump', id: this.#id(),
          lineStart: line, lineEnd: line,
          label: this.#text(line),
          execCount: this.#exec(line),
        };

      case 'FunctionDeclaration':
      case 'ClassDeclaration':
      case 'EmptyStatement':
        return null;

      // ── Python だけの文（JS の AST には現れない。PyVisualizer の ADR-012） ──
      case 'DecoratedStatement':   // @dec def …：定義そのものと同じ（関数はスコープとして別に描く）
        return this.#stmt(node.definition);

      case 'WithStatement': {      // with …:：見出しの行のあとに本体の文を並べる
        const items = [{
          type: 'stmt', id: this.#id(), lineStart: line, lineEnd: line,
          label: this.#text(line), execCount: this.#exec(line),
        }, ...this.#body(node.body)];
        return { type: 'seq', id: this.#id(), children: items };
      }

      case 'MatchStatement': {     // match …:：見出しの行のあとに、case を if … else の連なりとして描く
        let chain = null;
        for (let i = (node.cases ?? []).length - 1; i >= 0; i--) {
          const c = node.cases[i];
          const cl = c.loc?.line ?? line;
          chain = {
            type: 'if', id: this.#id(),
            condLine: cl, condLabel: this.#text(cl), execCount: this.#exec(cl),
            then_: this.#body(c.body),
            else_: chain ? [chain] : null,
          };
        }
        const head = { type: 'stmt', id: this.#id(), lineStart: line, lineEnd: line, label: this.#text(line), execCount: this.#exec(line) };
        return { type: 'seq', id: this.#id(), children: chain ? [head, chain] : [head] };
      }

      // switch を case ごとの if … else の連なりとして描く（言語プロファイルの controlFlow.switchCases。Java。
      // JS の switch は従来どおり 1 つの文として描く）。break のない case から次の case へ進む（フォールスルー）は描かない
      case 'SwitchStatement': {
        if (!this.#opts.switchCases) return this.#plainStmt(line);
        const cases = node.cases ?? [];
        const bodyOf = (c) => (c.consequent ?? []).flatMap(st => this.#body(st));
        const def = cases.find(c => c.default);
        const defItems = def ? bodyOf(def) : null;   // default は最後の else として描く
        let chain = null;
        for (const c of cases.filter(x => !x.default).reverse()) {
          const cl = c.loc?.line ?? line;
          chain = {
            type: 'if', id: this.#id(),
            condLine: cl, condLabel: this.#text(cl), execCount: this.#exec(cl),
            then_: bodyOf(c),
            else_: chain ? [chain] : defItems,
          };
        }
        const head = { type: 'stmt', id: this.#id(), lineStart: line, lineEnd: line, label: this.#text(line), execCount: this.#exec(line) };
        const children = [head, ...(chain ? [chain] : defItems ?? [])];
        return { type: 'seq', id: this.#id(), children };
      }

      case 'BlockStatement': {
        const items = this.#region(node.body ?? []);
        if (items.length === 0) return null;
        if (items.length === 1) return items[0];
        return { type: 'seq', id: this.#id(), children: items };
      }

      default: return this.#plainStmt(line);
    }
  }

  /** 1 行の文 */
  #plainStmt(line) {
    const label = this.#text(line);
    if (!label) return null;
    return {
      type: 'stmt', id: this.#id(),
      lineStart: line, lineEnd: line,
      label,
      execCount: this.#exec(line),
    };
  }

  // ── 関数定義を再帰的に収集 ────────────────────────────────────────────────

  #collectFuncs(stmts, scopes) {
    for (const s of stmts ?? []) this.#extractFunc(s, scopes);
  }

  #extractFunc(node, scopes) {
    if (!node) return;
    switch (node.type) {
      case 'FunctionDeclaration': {
        const name   = node.id?.name ?? '(anonymous)';
        const params = (node.params ?? []).map(p => this.#pname(p));
        scopes.push({ name, params, items: this.#region(node.body?.body ?? []) });
        this.#collectFuncs(node.body?.body ?? [], scopes);
        break;
      }
      case 'VariableDeclaration':
        for (const d of node.declarations ?? []) this.#extractFunc(d.init, scopes);
        break;
      case 'ExpressionStatement':
        this.#extractFunc(node.expression, scopes);
        break;
      case 'AssignmentExpression':
        this.#extractFunc(node.right, scopes);
        break;
      case 'FunctionExpression':
      case 'ArrowFunctionExpression': {
        const name   = node.id?.name ?? '(anonymous)';
        const params = (node.params ?? []).map(p => this.#pname(p));
        const stmts  = node.body?.type === 'BlockStatement'
          ? node.body.body ?? []
          : [{ type: 'ReturnStatement', argument: node.body, loc: node.body?.loc }];
        scopes.push({ name, params, items: this.#region(stmts) });
        this.#collectFuncs(stmts, scopes);
        break;
      }
      case 'IfStatement':
        this.#extractFunc(node.consequent, scopes);
        this.#extractFunc(node.alternate, scopes);
        break;
      case 'WhileStatement':
      case 'DoWhileStatement':
      case 'ForStatement':
      case 'ForOfStatement':
      case 'ForInStatement':
        this.#extractFunc(node.body, scopes);
        this.#extractFunc(node.orelse, scopes);
        break;
      case 'BlockStatement':
        this.#collectFuncs(node.body ?? [], scopes);
        break;
      // クラスの中のメソッド・コンストラクタ（言語プロファイルの controlFlow.classMethods。Java。
      // JS のクラスのメソッドは従来どおり描かない）
      case 'ClassDeclaration':
        if (!this.#opts.classMethods) break;
        for (const m of node.body?.body ?? []) {
          if (m.type !== 'MethodDefinition' || m.value?.body?.type !== 'BlockStatement') continue;
          const name = m.kind === 'constructor' ? (node.id?.name ?? 'constructor') : (m.key?.name ?? '(anonymous)');
          const params = (m.value.params ?? []).map(p => this.#pname(p));
          scopes.push({ name, params, items: this.#region(m.value.body.body ?? []) });
          this.#collectFuncs(m.value.body.body ?? [], scopes);
        }
        break;
      // Python だけの文（PyVisualizer の ADR-012）
      case 'DecoratedStatement':
        this.#extractFunc(node.definition, scopes);
        break;
      case 'WithStatement':
        this.#extractFunc(node.body, scopes);
        break;
      case 'MatchStatement':
        for (const c of node.cases ?? []) this.#extractFunc(c.body, scopes);
        break;
    }
  }

  #pname(p) {
    if (!p) return '?';
    if (p.type === 'Identifier')        return p.name;
    if (p.type === 'AssignmentPattern') return this.#pname(p.left) + '=…';
    if (p.type === 'RestElement')       return '…' + this.#pname(p.argument);
    return '?';
  }
}
