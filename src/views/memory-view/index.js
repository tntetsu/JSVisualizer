/**
 * memory-view/index.js — メモリモデルビュー
 *
 * 左列: スタック（スコープチェーンをフレームとして表示）
 * 右列: ヒープ（オブジェクト・配列を ID 付きボックスで表示）
 * SVG オーバーレイ: スタックの参照セル → ヒープオブジェクトへの矢印
 *
 * スコープチェーン env[0] が最内スコープ（コールスタック最上位と対応）。
 */

import { BaseView }                      from '../base-view.js';
import { formatValue, BUILTIN_NAMES, esc, mergeScopesForDisplay, formatFrameLabel } from '../../utils/format.js';
import { vm, textOf, isContainer, truncLiteral, varTypeHtml, globalScopeOptions } from '../../utils/value-model.js';
import { NO_VALUE, isFlowRef } from '../../utils/box-cells.js';
import { t, getLang }                    from '../../i18n.js';
import { getLanguage }                   from '../../lang/index.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// ── ヘルパー ──────────────────────────────────────────────────────────────

/** SVG 要素生成 */
function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

/**
 * ヒープに乗るべき値か（オブジェクト・配列・dict など、関数除く）。
 * 言語プロファイルの valueModel.onHeap(v) が true の値（Java の String）も、ヒープの箱として置く（ADR-055 追記）
 */
function isHeapVal(v) {
  return isContainer(v) || isHeapScalar(v);
}

/** ヒープに置くスカラー（Java の String）か。JS・Python の valueModel は onHeap を持たない */
function isHeapScalar(v) {
  const f = vm().onHeap;
  return !!f && v !== null && typeof v === 'object' && f(v);
}

// ── C のメモリの見せ方（言語プロファイルの valueModel の省略できる関数。JS・Python・Java は持たない。ADR-056） ──

/** ポインタの値の指す先（{ target, key } か { variable, frame }）。言語プロファイルが pointer を持たなければ null */
const pointerOf = (v) => vm().pointer?.(v) ?? null;
/** C のメモリの見せ方を使うか（pointer を持つ言語プロファイル）。使わないときは、HTML を従来と同じにする */
const cMemory = () => typeof vm().pointer === 'function';
/** 変数の箱を、ヒープでなくフレームの中に描くか（C のスタックの配列・構造体） */
const drawnInFrame = (v) => !!vm().inFrame?.(v);
/** 箱の中の箱を、中に描くか（C の 2 次元配列の行・構造体の中の配列） */
const drawnInside = (v) => !!vm().embedded?.(v);
/** 解放した・スコープが終わった箱か（薄く描く） */
const isStale = (v) => !!vm().stale?.(v);
/** どこからも指されていないが描く箱（C の解放し忘れた malloc の領域。プログラムの終わり）。持たなければ [] */
const unreachableOf = (event) => vm().unreachable?.(event) ?? [];
/** 解放し忘れた箱か（色を付けて描く） */
const isLeaked = (v) => !!vm().leaked?.(v);
/** 箱のフィールドのまとまり（C++ の派生クラス：[{ label: 'Animal', keys: ['name'] }, …]）。持たなければ null（CppVisualizer の台帳 XR-008） */
const fieldGroupsOf = (v) => vm().fieldGroups?.(v) ?? null;
/** 箱を HEAP でなく、別の小見出しの下に描く区分（C の文字列リテラル：'static'）。持たなければ null（CppVisualizer の台帳 XR-003） */
const heapSectionOf = (v) => vm().heapSection?.(v) ?? null;
/** ヒープの箱を並べる鍵（C：確保した順の番号）。持たなければ null（見つけた順のまま。CppVisualizer の台帳 XR-006） */
const heapOrderOf = (v) => vm().heapOrder?.(v) ?? null;
/**
 * スライス（Go）：{ target（元の配列）, offset, len, cap }。持たなければ null（GoVisualizer の ADR-006・台帳 XR-020）。
 * スライスは要素の写しの箱を作らず、元の配列の箱を指す 3 マス（ptr・len・cap）で描く
 */
const sliceOf = (v) => vm().slice?.(v) ?? null;
/**
 * フレームの中に描く、名前のない箱（Go：エスケープしないスライスの元の配列。本物はフレームに置く）。引数はフレームの変数（名前 → 値）。
 * 持たなければ []（GoVisualizer の ADR-011）
 */
const frameBoxesOf = (vars) => vm().frameBoxes?.(vars) ?? [];
/**
 * 関数の値が、どの実行の流れ（コルーチン）のものか（Go の iter.Pull の next・stop）。持たなければ null（台帳 XR-027）。
 * yield で止まっているコルーチンは、HEAP に変数つきの箱で描き、next・stop の変数から矢印を引く
 */
const flowOfVal = (v) => vm().flowOf?.(v) ?? null;
/**
 * 止まっている流れの箱の見出しの言葉（言語プロファイルの generatorFlows.words の流れの種類のもの、なければ word。既定は「コルーチン」。
 * 台帳 XR-031。JS の async 関数・async ジェネレーターは JSInterpreter の ADR-106）
 */
const coroWord = (f) => {
  const g = getLanguage().generatorFlows;
  return g?.words?.[f?.kind]?.[getLang()] ?? g?.word?.[getLang()] ?? t('memoryview-coro');
};
/** 止まっている流れの、止まっている所の書き方（await で待っている流れは「await で待っている」。ほかは「yield で止まっている」） */
const pausedText = (f) => t(f.wait === 'await' ? 'memoryview-coro-awaiting' : 'memoryview-coro-paused').replace('{line}', String(f.loc?.line ?? '?'));
/** スライスの ptr が指す先（cap が 0 なら指すマスがないので、箱の見出し） */
const slicePointer = (sl) => ({ target: sl.target, key: sl.cap > 0 ? sl.offset : null });
/** 範囲の帯 1 本の高さ（px） */
const BAND_H = 11;
/**
 * 配列の箱に描くマスの数の上限。スライスを持つ言語（Go）は 100 個まで描き、10 個ずつの行に折り返す
 * （スライスは元の配列の後ろの方を指すことがあり、24 個で切ると矢印と帯の先がなくなる。GoVisualizer の ADR-006 の追記）。
 * 持たない言語（JS・Python・Java・C/C++）は今までどおり 24 個を 1 行に
 */
const seqLimit = () => (typeof vm().slice === 'function' ? 100 : 24);
/** 折り返す行のマスの数（スライスを持つ言語だけ） */
const ROW_CELLS = 10;

/**
 * 動いているジェネレーター・async 関数の流れと、その流れの一番下の枠の番号（callStack の添字）。
 * 今の流れから joinedTo（next() でつながった流れ）をたどる。流れの枠は callStack の base から（共通コアの FlowRecorder）。main は含めない
 * @param {object[]|undefined} flows  TraceEvent の flows
 * @param {number|undefined} current  TraceEvent の flow
 * @param {object[]} callStack
 * @returns {Map<number, number>}  流れの番号 → 枠の番号
 */
export function runningFlows(flows, current, callStack) {
  const byId = new Map((flows ?? []).map(f => [f.id, f]));
  const out = new Map();
  let f = byId.get(current);
  while (f && f.kind !== 'main' && !out.has(f.id)) {
    const start = f.joinedTo ? f.base : 0;
    if (callStack[start]) out.set(f.id, start);
    f = f.joinedTo ? byId.get(f.joinedTo) : null;
  }
  return out;
}

/** 矢印の先を示す属性（箱の全体：data-ref-heap、箱の中のマス：data-ref-cell、変数：data-ref-var） */
function pointerAttrs(p, refMap) {
  if (p.variable !== undefined) return ` data-ref-var="${esc(`${p.frame ?? 'global'}|${p.variable}`)}"`;
  const id = refMap.get(p.target);
  if (id === undefined) return '';
  return p.key === null || p.key === undefined ? ` data-ref-heap="${id}"` : ` data-ref-cell="${esc(`${id}|${p.key}`)}"`;
}

/** ヒープエントリのラベル */
function heapLabel(v) {
  return vm().label(v);
}

/**
 * スコープチェーンをスキャンしてヒープレジストリを構築する。
 *
 * ヒープエントリ: { id, ref, label, entries: [{key, val, heapId|null}] }
 * ref が WeakMap のキーとして機能するのでオブジェクトの同一性を正確に追跡できる。
 *
 * @param {Object[]} scopes  ev.env（env[0] = 最内スコープ）
 * @param {any[]} [extra]  変数から指されていないが描く値（言語プロファイルの unreachable。C の解放し忘れ）
 * @returns {{ heap: Object[], refMap: WeakMap }}
 */
export function buildHeap(scopes, extra = []) {
  const heap   = [];
  const refMap = new WeakMap(); // object reference → heapId

  function register(v, depth = 0) {
    const sl = sliceOf(v);
    if (sl) {   // スライス：箱は作らず、元の配列を載せる
      if (sl.target) register(sl.target, depth);
      return null;
    }
    if (!isHeapVal(v)) return null;
    if (refMap.has(v)) return refMap.get(v);

    const id = heap.length;
    refMap.set(v, id);

    // エントリを先に push してから entries を埋める（循環参照対策）
    const entry = { id, ref: v, label: heapLabel(v), entries: [] };
    heap.push(entry);
    if (isHeapScalar(v)) {
      // 言語プロファイルが箱の中のマスを返すなら、マスを並べる（Go のチャネル：バッファのマスと待っている流れ。GoVisualizer の ADR-009 の 4）
      const cells = vm().heapCells?.(v);
      if (cells) { for (const [k, x] of cells) entry.entries.push({ key: k, val: x, heapId: null }); return id; }
      entry.scalar = true;   // 中身はその値の書き方 1 つ（"hello"）
      return id;
    }

    const isArr    = vm().kind(v) === 'sequence';
    // 言語プロファイルが箱のマスを決めるなら、それを使う（JS の Promise。鍵だけのマス・流れへの矢印のマス）
    const rawEntries = vm().boxCells?.(v) ?? vm().entries(v).slice(0, isArr ? seqLimit() : 12);

    for (const [k, x] of rawEntries) {
      if (x === NO_VALUE || isFlowRef(x)) { entry.entries.push({ key: k, val: x, heapId: null }); continue; }
      const childId = depth < 5 ? register(x, depth + 1) : null;
      entry.entries.push({ key: k, val: x, heapId: childId });
      // ポインタが指す箱も、ヒープに載せる（C。矢印の先）
      const p = pointerOf(x);
      if (p?.target && depth < 5) register(p.target, depth + 1);
    }

    return id;
  }

  for (const scope of scopes) {
    for (const [name, val] of Object.entries(scope ?? {})) {
      if (BUILTIN_NAMES.has(name)) continue;
      register(val);
      const p = pointerOf(val);
      if (p?.target) register(p.target);
    }
  }
  for (const v of extra) register(v);

  // 言語プロファイルが箱の並べ方（heapOrder）を持てば、鍵の順に並べて番号を振り直す（C：#0 が最初に確保した箱）。
  // 鍵のない箱は、鍵のある箱のあとに、見つけた順で置く。持たない言語（JS・Python・Java）は、見つけた順のまま
  if (typeof vm().heapOrder === 'function' && heap.length > 1) {
    const key = (e) => { const k = heapOrderOf(e.ref); return typeof k === 'number' ? k : Infinity; };
    const sorted = heap.map((e, i) => ({ e, i, k: key(e) })).sort((a, b) => a.k - b.k || a.i - b.i).map(x => x.e);
    const newId = new Map(sorted.map((e, i) => [e.id, i]));
    for (const e of sorted) {
      e.id = newId.get(e.id);
      for (const en of e.entries) if (en.heapId !== null && en.heapId !== undefined) en.heapId = newId.get(en.heapId);
      refMap.set(e.ref, e.id);
    }
    heap.splice(0, heap.length, ...sorted);
  }

  return { heap, refMap };
}

/** プリミティブ値の短い HTML 表現 */
function fmtPrim(v) {
  const m = vm();
  switch (m.kind(v)) {
    case 'tdz':       return '<span class="lt-empty">—</span>';   // 宣言前の let/const（ADR-038）
    case 'undefined': return '<span class="v-undef">undef</span>';
    case 'none':      return `<span class="v-null">${m.literal(v)}</span>`;
    case 'bool':      return `<span class="v-bool">${m.literal(v)}</span>`;
    case 'number':    return `<span class="v-num">${m.literal(v)}</span>`;
    case 'string':    return `<span class="v-str">${esc(truncLiteral(m.literal(v), 14))}</span>`;
    case 'function':  return `<span class="v-fn">ƒ ${esc(v.name || '(anonymous)')}</span>`;
    case 'class':     return `<span class="v-fn">class ${esc(v.name || '(anonymous)')}</span>`;
    case 'native':    return '<span class="v-fn">[native]</span>';
  }
  return `<span>${esc(textOf(v))}</span>`;
}

/** ヒープの箱に置くスカラーの書き方（切り詰めを長めにする） */
function fmtPrimFull(v) {
  return `<span class="v-str">${esc(truncLiteral(vm().literal(v), 40))}</span>`;
}

// ── MemoryView ────────────────────────────────────────────────────────────

export class MemoryView extends BaseView {
  #container  = null;
  #layoutEl   = null;
  #stackEl    = null;
  #heapEl     = null;
  #svgEl      = null;
  #rafId      = null;
  #inline     = new Set();   // フレームの中・ほかの箱の中に描くヒープ要素の id（C。ADR-056）
  #refMap     = new WeakMap();
  #coros      = new Map();   // yield で止まっているコルーチン：流れの番号 → 流れ（TraceEvent の flows の 1 つ。vars を持つ）（Go。XR-027）
  #running    = new Map();   // 動いている流れ（generatorFlows を持つ言語だけ）：流れの番号 → スタックの枠の見出し（その流れの一番下の枠の名前）
  #frameFlow  = new Map();   // スタックの枠（callStack の 1 つ）→ その枠から始まる、動いている流れの番号
  #sections   = new Map();   // 流れの段（flowStacks。Go。XR-039）：流れの番号 → 流れ（終わっていないもの）
  #bands      = [];          // 変数のスライスの範囲の帯：{ id（元の配列の箱）, name, offset, len, cap }（Go。ADR-006）

  // ── BaseView ──────────────────────────────────────────────────────────────

  init(container, _builder) {
    this.#container = container;
    container.innerHTML = `
      <div class="mv-wrap">
        <div class="mv-layout">
          <div class="mv-panel mv-stack-panel">
            <div class="mv-panel-title">Stack</div>
            <div class="mv-stack-content"></div>
          </div>
          <div class="mv-panel mv-heap-panel">
            <div class="mv-panel-title">Heap</div>
            <div class="mv-heap-content"></div>
          </div>
        </div>
        <svg class="mv-arrows" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <marker id="mv-arr" markerWidth="8" markerHeight="8"
                    refX="6" refY="3" orient="auto">
              <path class="mv-arrow-marker" d="M0,0 L0,6 L8,3 z"/>
            </marker>
          </defs>
        </svg>
      </div>`;

    this.#layoutEl = container.querySelector('.mv-layout');
    this.#stackEl  = container.querySelector('.mv-stack-content');
    this.#heapEl   = container.querySelector('.mv-heap-content');
    this.#svgEl    = container.querySelector('.mv-arrows');
    this.#stackEl.addEventListener('mouseover', (e) => this.#hoverFrame(e));
    this.#stackEl.addEventListener('mouseleave', (e) => this.#hoverFrame(e));
  }

  update(state) {
    if (!this.#stackEl) return;

    const { scopes, callStack, changedVars, frameEnvs, globalBlockVars } = state;
    const changed = new Set(changedVars ?? []);
    const extra = unreachableOf(state.snapshotEvent ?? state.event);

    if ((!scopes || scopes.length === 0) && extra.length === 0) {
      this.#stackEl.innerHTML = '<p class="placeholder">—</p>';
      this.#heapEl.innerHTML  = '<p class="placeholder">—</p>';
      this.#clearArrows();
      return;
    }

    // 呼び出し元のフレームだけが持つ配列・オブジェクトもヒープに載せる（ADR-049）。
    // JSInterpreter が同じ値を同じクローンで記録するので、共有している値は 1 つのヒープ要素になる
    // ゴルーチンごとのスタック（言語プロファイルの flowStacks。Go。台帳 XR-039）：止まっている流れのフレームの変数も箱の元にする
    const flowStacks = !!getLanguage().flowStacks && (state.flows?.length ?? 0) >= 2;
    const flowFrames = flowStacks ? (state.snapshotEvent ?? state.event)?.flowFrames ?? {} : {};
    const { heap, refMap } = buildHeap([...(scopes ?? []), ...(frameEnvs ?? []), globalBlockVars ?? {}, ...Object.values(flowFrames).flat()], extra);

    this.#inline = new Set();
    this.#bands = [];
    // yield で止まっているコルーチン・ジェネレーター（言語プロファイルが flowOf を持つ言語だけ。Go・Python・JS）
    this.#coros = new Map();
    this.#running = new Map();
    this.#frameFlow = new Map();
    // 流れの段（flowStacks）：終わっていない流れ。iter.Pull の next・stop の変数から、そのコルーチンの段の見出しへ矢印
    this.#sections = flowStacks ? new Map(state.flows.filter(f => f.state !== 'done').map(f => [f.id, f])) : new Map();
    if (typeof vm().flowOf === 'function' && !flowStacks) {
      // ジェネレーター・async 関数（generatorFlows を持つ言語。JS・Python）は、動いている間も HEAP の箱を置いたままにし、
      // 箱には「実行中」と書いて、スタックのその流れの枠から矢印を引く（変数は、動く間はスタックの枠に、止まる間は箱に移る。2026-12-07、田中さんの決定）。
      // 動いている流れの連なりは、今の流れから joinedTo をたどる（next() でつながった流れ。その流れの枠は callStack の base から）
      if (getLanguage().generatorFlows) {
        const cs = callStack ?? [];
        for (const [id, start] of runningFlows(state.flows, state.flow, cs)) { this.#running.set(id, cs[start].name); this.#frameFlow.set(cs[start], id); }
      }
      for (const f of state.flows ?? []) {
        if (this.#running.has(f.id) || (f.vars && f.id !== state.flow)) this.#coros.set(f.id, f);
      }
    }
    this.#refMap = refMap;
    if (!scopes || scopes.length === 0) this.#stackEl.innerHTML = '<p class="placeholder">—</p>';
    else if (flowStacks) this.#renderFlowStacks(state, scopes, callStack ?? [], changed, refMap, heap, frameEnvs ?? [], globalBlockVars ?? {}, flowFrames);
    else this.#renderStack(scopes, callStack ?? [], changed, refMap, heap, frameEnvs ?? [], globalBlockVars ?? {});
    this.#renderHeap(heap);
    this.#reserveBandSpace();

    // DOM が確定してから矢印を描画
    if (this.#rafId) cancelAnimationFrame(this.#rafId);
    this.#rafId = requestAnimationFrame(() => this.#drawArrows());
  }

  reset() {}

  destroy() {
    if (this.#rafId) cancelAnimationFrame(this.#rafId);
    if (this.#container) this.#container.innerHTML = '';
    this.#container = null;
    this.#layoutEl  = null;
    this.#stackEl   = null;
    this.#heapEl    = null;
    this.#svgEl     = null;
    this.#rafId     = null;
  }

  // ── レンダリング ──────────────────────────────────────────────────────────

  /**
   * スタックパネルを更新する。
   * mergeScopesForDisplay を使い scope-view と同じラベルで表示する。
   * @param {Object[]} scopes      env スコープチェーン
   * @param {Object[]} callStack   コールスタック
   * @param {Set<string>} changed
   * @param {WeakMap}     refMap
   * @param {Object[]}    heap
   * @param {Object[]}    frameEnvs 各フレームの変数のスナップショット
   * @param {Object}      globalBlockVars 関数の呼び出し中に、グローバルのブロックにある変数
   */
  #renderStack(scopes, callStack, changed, refMap, heap, frameEnvs = [], globalBlockVars = {}) {
    let html = '';

    const displayScopes = mergeScopesForDisplay(scopes, callStack ?? [], frameEnvs, globalBlockVars);

    let fi = -1;
    for (const scope of displayScopes) html += this.#frameHtml(scope, ++fi, changed, refMap, heap);

    this.#stackEl.innerHTML = html || '<p class="placeholder">—</p>';
  }

  /**
   * フレーム 1 つ（mergeScopesForDisplay の 1 つ）の HTML。変数がなくて描かないときは空文字列
   * @param {{label: string, vars: object, isInnermost: boolean, frame: object|null, callStack: object[]}} scope
   * @param {number} fi  フレームの番号（スライスの帯をフレームと結ぶ）
   */
  #frameHtml({ label, vars, isInnermost, frame, callStack: cs }, fi, changed, refMap, heap) {
    let html = '';
    {
      const entries = Object.entries(vars).filter(([k]) => !BUILTIN_NAMES.has(k));

      // 変数なし かつ グローバルでもない外側フレームはスキップ。グローバルも、言語プロファイルが
      // 空のときに隠すとしていればスキップ（Java の static フィールド。ADR-055 追記）
      const g = globalScopeOptions();
      if (entries.length === 0 && (label !== 'global' || g.hideEmpty)) return '';

      // フレームの番号は、スライスの帯をフレームと結ぶのに使う（スライスを持つ言語だけ。ほかの言語の HTML は今までどおり）
      const fiAttr = typeof vm().slice === 'function' ? ` data-frame-index="${fi}"` : '';
      // 動いているジェネレーター・async 関数の一番下の枠：見出しから HEAP の流れの箱へ矢印
      const flowId = frame ? this.#frameFlow.get(frame) : undefined;
      const flowAttr = flowId !== undefined ? ` data-ref-heap="g${flowId}"` : '';
      const flowMark = flowId !== undefined ? ` <span class="mv-ref-indicator mv-frame-flow">→ ${esc(coroWord(this.#coros.get(flowId)))}</span>` : '';
      html += `<div class="mv-frame${isInnermost ? ' mv-frame--top' : ''}"${fiAttr}>
        <div class="mv-frame-name"${flowAttr}>${esc(label === 'global' ? (g.label ?? label) : label)}${flowMark}</div>
        <div class="mv-frame-vars">`;

      for (const [name, val] of entries) {
        const changedCls = changed.has(name) ? ' mv-var--changed' : '';
        const ptr = pointerOf(val);

        if (cMemory()) {
          // C：変数の行に、矢印の先として探せる印（フレームの呼び出しの番号と名前）を付ける
          const varKey = esc(`${frame?.callId ?? 'global'}|${name}`);
          const nameHtml = `<span class="mv-var-name">${varTypeHtml(name, frame, cs, 'mv-var-type')}${esc(name)}</span>`;
          const sl = sliceOf(val);
          if (sl) {
            // スライス（Go）：len・cap・ptr の 3 マス（ptr を右端に。右へ出る矢印が len・cap を横切らない）。ptr から元の配列のマスへ矢印、元の配列の下に範囲の帯（ADR-006）
            if (sl.target && refMap.has(sl.target)) this.#bands.push({ id: refMap.get(sl.target), name, offset: sl.offset, len: sl.len, cap: sl.cap, frame: fi, current: !!isInnermost });
            html += `<div class="mv-var-row mv-var-row--slice${changedCls}" data-var="${varKey}">
            ${nameHtml}
            <span class="mv-slice-header"><span class="mv-heap-cell" data-slice-len="${sl.len}"><span class="mv-cell-key">len</span><span class="mv-cell-val">${sl.len}</span></span><span class="mv-heap-cell" data-slice-cap="${sl.cap}"><span class="mv-cell-key">cap</span><span class="mv-cell-val">${sl.cap}</span></span><span class="mv-heap-cell mv-heap-cell--ref mv-slice-ptr"${pointerAttrs(slicePointer(sl), refMap)}><span class="mv-ref-indicator">ptr</span></span></span>
          </div>`;
            continue;
          }
          const coro = flowOfVal(val);
          if (coro !== null && (this.#coros.has(coro) || this.#sections.has(coro))) {
            // iter.Pull の next・stop：止まっているコルーチンの箱へ矢印（XR-027）。流れの段があれば、その段の見出しへ（XR-039）
            html += `<div class="mv-var-row${changedCls}" data-var="${varKey}" data-ref-heap="g${coro}">
            ${nameHtml}
            <span class="mv-ref-indicator">${fmtPrim(val)}</span>
          </div>`;
            continue;
          }
          if (ptr) {
            html += `<div class="mv-var-row${changedCls}" data-var="${varKey}"${pointerAttrs(ptr, refMap)}>
            ${nameHtml}
            <span class="mv-ref-indicator">${esc(vm().literal(val))}</span>
          </div>`;
            continue;
          }
          if (isHeapVal(val) && drawnInFrame(val) && refMap.has(val)) {
            const id = refMap.get(val);
            this.#inline.add(id);
            html += `<div class="mv-var-row mv-var-row--box${changedCls}" data-var="${varKey}">
            ${nameHtml}
            <span class="mv-inline-box${this.#rowsCls(heap[id])}" data-heap-id="${id}">${this.#cellsHtml(heap[id], heap, refMap)}</span>
          </div>`;
            continue;
          }
          if (!isHeapVal(val)) {
            html += `<div class="mv-var-row${changedCls}" data-var="${varKey}">
            ${nameHtml}
            <span class="mv-var-val">${fmtPrim(val)}</span>
          </div>`;
            continue;
          }
        }

        const coro = flowOfVal(val);
        if (coro !== null && this.#coros.has(coro)) {
          // yield で止まっているジェネレーター（Python）：止まっている流れの箱へ矢印（台帳 XR-031）
          html += `<div class="mv-var-row${changedCls}" data-ref-heap="g${coro}">
            <span class="mv-var-name">${varTypeHtml(name, frame, cs, 'mv-var-type')}${esc(name)}</span>
            <span class="mv-ref-indicator">${fmtPrim(val)}</span>
          </div>`;
          continue;
        }
        if (isHeapVal(val)) {
          const heapId = refMap.get(val) ?? '?';
          html += `<div class="mv-var-row${changedCls}" data-ref-heap="${heapId}">
            <span class="mv-var-name">${varTypeHtml(name, frame, cs, 'mv-var-type')}${esc(name)}</span>
            <span class="mv-ref-indicator">→ #${heapId}</span>
          </div>`;
        } else {
          html += `<div class="mv-var-row${changedCls}">
            <span class="mv-var-name">${varTypeHtml(name, frame, cs, 'mv-var-type')}${esc(name)}</span>
            <span class="mv-var-val">${fmtPrim(val)}</span>
          </div>`;
        }
      }

      // 言語プロファイルが返す、フレームの中の名前のない箱（Go：スタックに置いたスライスの元の配列。GoVisualizer の ADR-011）を、
      // 変数の行の後ろに描く。見出しは箱の名前（[4]int（元の配列））。持たない言語の HTML は今までどおり
      for (const box of frameBoxesOf(vars)) {
        if (!refMap.has(box)) continue;
        const id = refMap.get(box);
        if (this.#inline.has(id)) continue;
        this.#inline.add(id);
        html += `<div class="mv-var-row mv-var-row--box mv-var-row--anon">
            <span class="mv-var-name mv-var-name--anon">${esc(heapLabel(box))}</span>
            <span class="mv-inline-box${this.#rowsCls(heap[id])}" data-heap-id="${id}">${this.#cellsHtml(heap[id], heap, refMap)}</span>
          </div>`;
      }

      html += `</div></div>`;
    }
    return html;
  }

  /**
   * ゴルーチンごとのスタック（言語プロファイルの flowStacks。Go。台帳 XR-039）：流れごとに見出しつきの段を、流れの番号の順に上から並べる
   * （切り替わっても段の位置は動かない）。動いている流れの段を目立たせる。止まっている流れの段には、止まっている所と、
   * そのフレームの今の変数（TraceEvent の flowFrames。動いている流れと同じ物は同じ写しなので、同じ箱を指す）。
   * iter.Pull のコルーチンも自分の段（本物の Go でも別のゴルーチンのスタックで動く）。next() でつながって動いている間は、
   * イベントのコールスタックの base から上がコルーチンの段、下が next() を呼んだ流れの段。終わった流れの段は描かない。グローバルは最後に 1 つ
   */
  #renderFlowStacks(state, scopes, callStack, changed, refMap, heap, frameEnvs, globalBlockVars, flowFrames) {
    const display = mergeScopesForDisplay(scopes, callStack, frameEnvs, globalBlockVars);
    const global = display.filter(d => d.label === 'global');
    const own = display.filter(d => d.label !== 'global');
    const byId = new Map(state.flows.map(f => [f.id, f]));
    // 動いている流れと、それが next() でつながっている下の流れ：イベントのコールスタックの範囲 [start, end)
    const ranges = new Map();
    let end = callStack.length;
    for (let f = byId.get(state.flow); f && !ranges.has(f.id); f = f.joinedTo ? byId.get(f.joinedTo) : null) {
      const start = f.joinedTo ? f.base : 0;
      ranges.set(f.id, [start, end]);
      end = start;
    }
    const label = getLanguage().flowLabel ?? (f => `${f.kind} ${f.id}`);
    let html = '';
    let fi = -1;
    for (const f of state.flows) {
      if (f.state === 'done') continue;
      const running = f.id === state.flow;
      let scopesOf;
      if (ranges.has(f.id)) {
        const [a, b] = ranges.get(f.id);
        scopesOf = own.filter(d => { const i = callStack.indexOf(d.frame); return i >= a && i < b; });
      } else {
        const cs = f.callStack ?? [];
        const vs = flowFrames[f.id] ?? [];
        scopesOf = cs.map((fr, i) => ({ label: formatFrameLabel(fr), vars: { ...(vs[i] ?? {}) }, isInnermost: false, frame: fr, callStack: cs })).reverse();
      }
      let frames = '';
      for (const sc of scopesOf) frames += this.#frameHtml(sc, ++fi, running ? changed : new Set(), refMap, heap);
      const title = label(f) === f.name ? f.name : `${label(f)} · ${f.name}`;
      html += `<div class="mv-flow${running ? ' mv-flow--running' : ''}${this.#leaked(state, f) ? ' mv-flow--leak' : ''}" data-flow="${f.id}">
        <div class="mv-flow-head" data-heap-id="g${f.id}"><span class="mv-flow-name">${esc(title)}</span><span class="mv-flow-state">${esc(this.#flowStateText(state, f, ranges))}</span></div>
        ${frames}</div>`;
    }
    for (const sc of global) html += this.#frameHtml(sc, ++fi, changed, refMap, heap);
    this.#stackEl.innerHTML = html || '<p class="placeholder">—</p>';
  }

  /** 終わった時点で止まったままの流れ（リーク）か（コールスタックのビューと同じ決め方） */
  #leaked(state, f) {
    if (!state.done || f.state === 'done' || f.id === state.flow) return false;
    const end = getLanguage().flowEnd ? getLanguage().flowEnd(f)
      : (f.kind === 'generator' && getLanguage().generatorFlows?.leak === false ? null : 'leak');
    return end === 'leak';
  }

  /** 流れの段の見出しの状態（動いている・止まっている所） */
  #flowStateText(state, f, ranges) {
    const line = String(f.loc?.line ?? '?');
    let text;
    if (f.id === state.flow) text = t('memoryview-flow-running');
    else if (ranges.has(f.id)) text = t('memoryview-flow-next');
    else if (f.kind === 'generator' && f.state === 'waiting') text = pausedText(f);
    else if (!f.callStack?.length) text = t('memoryview-flow-not-started').replace('{line}', line);
    else if (f.state === 'waiting') text = t('memoryview-flow-waiting').replace('{line}', line).replace('{wait}', f.wait ?? '');
    else text = t('memoryview-flow-runnable').replace('{line}', line);
    return this.#leaked(state, f) ? `${t('flow-leak')} · ${text}` : text;
  }

  /** 配列の箱のマスを 10 個ずつの行に折り返す印（スライスを持つ言語で、マスが 10 個を超える配列だけ。ADR-006 の追記） */
  #rowsCls(item) {
    if (typeof vm().slice !== 'function' || !item || item.scalar || vm().kind(item.ref) !== 'sequence') return '';
    return item.entries.length > ROW_CELLS ? ' mv-cells-rows' : '';
  }

  /** ヒープ要素 item が、ほかの箱の中に描かれる（C の 2 次元配列の行など）か */
  #isInside(item, heap) {
    return heap.some(h => h !== item && h.entries.some(e => e.heapId === item.id) && drawnInside(item.ref));
  }

  /**
   * 言語プロファイルの boxCells が置く特別なマス（NO_VALUE：鍵だけのマス、flowRef：止まっている流れの箱への矢印のマス。JS の Promise）。
   * 特別なマスでなければ null。流れが止まっていなければ空文字列（描かない）
   */
  #specialCell(key, val) {
    const k = esc(String(key));
    if (val === NO_VALUE) return `<span class="mv-heap-cell mv-heap-cell--key-only" data-cell-key="${k}"><span class="mv-cell-key">${k}</span></span>`;
    if (!isFlowRef(val)) return null;
    const f = this.#coros.get(val.flow);
    if (!f) return '';
    const top = this.#running.get(val.flow) ?? f.callStack?.[f.callStack.length - 1]?.name ?? f.name;
    return `<span class="mv-heap-cell mv-heap-cell--ref" data-cell-key="${k}" data-ref-heap="g${val.flow}"><span class="mv-cell-key">${k}</span><span class="mv-cell-sep">:</span><span class="mv-ref-indicator">→ ${esc(coroWord(f))} ${esc(top)}</span></span>`;
  }

  /**
   * 箱の中身のマス（C）。中に描く箱（2 次元配列の行・構造体の中の配列）は入れ子にし、ポインタは指す先への印にする。
   * どのマスにも、矢印の先として探せる印（data-cell-key）を付ける
   */
  #cellsHtml(item, heap, refMap) {
    let html = '';
    if (item.scalar) return `<span class="mv-heap-cell"><span class="mv-cell-val">${fmtPrimFull(item.ref)}</span></span>`;
    const groups = fieldGroupsOf(item.ref);
    const byKey = new Map();   // まとまりで囲むときの、キーごとのマス
    for (const { key, val, heapId } of item.entries) {
      if (groups) html = '';
      const k = esc(String(key));
      const keyHtml = `<span class="mv-cell-key">${k}</span><span class="mv-cell-sep">:</span>`;
      const special = this.#specialCell(key, val);
      if (special !== null) {
        html += special;
        if (groups && special) byKey.set(String(key), html);
        continue;
      }
      const ptr = pointerOf(val);
      const sl = sliceOf(val);
      if (sl) {
        // 箱の中のスライス（Go の [][]int の行・構造体のフィールド）：len・cap を書き、元の配列のマスへ矢印。帯は描かない（ADR-006）
        html += `<span class="mv-heap-cell mv-heap-cell--ref" data-cell-key="${k}"${pointerAttrs(slicePointer(sl), refMap)}>${keyHtml}<span class="mv-ref-indicator">len ${sl.len} cap ${sl.cap}</span></span>`;
      } else if (heapId !== null && heapId !== undefined && drawnInside(val)) {
        this.#inline.add(heapId);
        html += `<span class="mv-heap-cell mv-heap-cell--box" data-cell-key="${k}">${keyHtml}<span class="mv-inline-box${this.#rowsCls(heap[heapId])}" data-heap-id="${heapId}">${this.#cellsHtml(heap[heapId], heap, refMap)}</span></span>`;
      } else if (heapId !== null && heapId !== undefined) {
        html += `<span class="mv-heap-cell mv-heap-cell--ref" data-cell-key="${k}" data-ref-heap="${heapId}">${keyHtml}<span class="mv-ref-indicator">→#${heapId}</span></span>`;
      } else if (ptr) {
        html += `<span class="mv-heap-cell mv-heap-cell--ref" data-cell-key="${k}"${pointerAttrs(ptr, refMap)}>${keyHtml}<span class="mv-ref-indicator">${esc(vm().literal(val))}</span></span>`;
      } else {
        html += `<span class="mv-heap-cell" data-cell-key="${k}">${keyHtml}<span class="mv-cell-val">${fmtPrim(val)}</span></span>`;
      }
      if (groups) byKey.set(String(key), html);
    }
    if (groups) {
      // フィールドのまとまり（基底クラスから受け継いだもの・自分のもの）を薄い枠で囲み、クラスの名前を添える。マスの印（data-cell-key）は変えない
      html = '';
      const used = new Set();
      for (const g of groups) {
        const cells = g.keys.filter(k => byKey.has(String(k))).map(k => { used.add(String(k)); return byKey.get(String(k)); }).join('');
        if (cells) html += `<span class="mv-field-group" data-group="${esc(g.label)}"><span class="mv-field-group-label">${esc(g.label)}</span>${cells}</span>`;
      }
      for (const [k, cell] of byKey) if (!used.has(k)) html += cell;
    }
    const seqLen = item.ref && vm().kind(item.ref) === 'sequence' ? vm().length(item.ref) : 0;
    const lim = seqLimit();
    if (seqLen > lim) html += `<span class="mv-heap-overflow">+${seqLen - lim}…</span>`;
    return html;
  }

  /** ヒープパネルを更新する */
  #renderHeap(heap) {
    if (heap.length === 0 && this.#coros.size === 0) {
      this.#heapEl.innerHTML = `<p class="placeholder">${esc(t('memoryview-empty'))}</p>`;
      return;
    }

    let html = '';

    if (cMemory()) {
      // C：フレームの中に描いた箱と、ほかの箱の中に描く箱は、ヒープの側に出さない
      const shown = heap.filter(item => !this.#inline.has(item.id) && !this.#isInside(item, heap));
      const box = (item) => `<div class="mv-heap-obj${isStale(item.ref) ? ' mv-heap-obj--stale' : ''}${isLeaked(item.ref) ? ' mv-heap-obj--leaked' : ''}" data-heap-id="${item.id}">
        <div class="mv-heap-title">#${item.id} ${esc(item.label)}</div>
        <div class="mv-heap-cells${this.#rowsCls(item)}">${this.#cellsHtml(item, heap, this.#refMap)}</div></div>`;
      // 言語プロファイルが区分（heapSection）を返す箱は、HEAP の箱のあとに、区分の小見出しの下に描く
      // （C の文字列リテラルは静的な領域にあり、ヒープではない。ADR-056 の追記）
      const sections = new Map();
      for (const item of shown) {
        const sec = heapSectionOf(item.ref);
        if (sec) { if (!sections.has(sec)) sections.set(sec, []); sections.get(sec).push(item); }
        else html += box(item);
      }
      html += this.#corosHtml();
      for (const [sec, items] of sections) {
        html += `<div class="mv-panel-title mv-heap-section-title" data-section="${esc(sec)}">${esc(t(`memoryview-section-${sec}`))}</div>`;
        html += `<div class="mv-heap-section" data-section="${esc(sec)}">${items.map(box).join('')}</div>`;
      }
      this.#heapEl.innerHTML = html || `<p class="placeholder">${esc(t('memoryview-empty'))}</p>`;
      return;
    }

    for (const item of heap) {
      html += `<div class="mv-heap-obj" data-heap-id="${item.id}">
        <div class="mv-heap-title">#${item.id} ${esc(item.label)}</div>
        <div class="mv-heap-cells">`;

      if (item.scalar) html += `<span class="mv-heap-cell"><span class="mv-cell-val">${fmtPrimFull(item.ref)}</span></span>`;
      for (const { key, val, heapId } of item.entries) {
        const special = this.#specialCell(key, val);
        if (special !== null) {
          html += special;
          continue;
        }
        if (heapId !== null && heapId !== undefined) {
          html += `<span class="mv-heap-cell mv-heap-cell--ref" data-ref-heap="${heapId}">
            <span class="mv-cell-key">${esc(String(key))}</span>
            <span class="mv-cell-sep">:</span>
            <span class="mv-ref-indicator">→#${heapId}</span>
          </span>`;
        } else {
          html += `<span class="mv-heap-cell">
            <span class="mv-cell-key">${esc(String(key))}</span>
            <span class="mv-cell-sep">:</span>
            <span class="mv-cell-val">${fmtPrim(val)}</span>
          </span>`;
        }
      }

      const seqLen = item.ref && vm().kind(item.ref) === 'sequence' ? vm().length(item.ref) : 0;
      const overflow = seqLen > 24
        ? `<span class="mv-heap-overflow">+${seqLen - 24}…</span>` : '';
      html += `${overflow}</div></div>`;
    }
    html += this.#corosHtml();

    this.#heapEl.innerHTML = html;
  }

  /**
   * yield で止まっているコルーチンの箱（Go の iter.Pull。ADR-010 の 2・台帳 XR-027）。見出しに関数と止まっている行、中に変数のマス
   * （止まった時の値。フレームが 2 つ以上なら、フレームの名前で囲む）。配列などの値は書き方だけにし、矢印は引かない
   */
  #corosHtml() {
    let html = '';
    for (const [id, f] of this.#coros) {
      if (this.#running.has(id)) {
        // 動いている流れ：変数はスタックの枠にあるので、箱には書かない
        html += `<div class="mv-heap-obj mv-heap-obj--coro mv-heap-obj--coro-running" data-heap-id="g${id}" data-flow="${id}">
        <div class="mv-heap-title">${esc(coroWord(f))} ${esc(this.#running.get(id))}（${esc(t('memoryview-coro-running'))}）</div>
        <div class="mv-heap-cells"><span class="mv-heap-overflow">${esc(t('memoryview-coro-on-stack'))}</span></div></div>`;
        continue;
      }
      const frames = f.callStack ?? [];
      const top = frames[frames.length - 1]?.name ?? f.name;
      const paused = pausedText(f);
      const cellsOf = (vars) => Object.entries(vars ?? {}).filter(([k]) => !BUILTIN_NAMES.has(k)).map(([k, v]) =>
        `<span class="mv-heap-cell" data-cell-key="${esc(k)}"><span class="mv-cell-key">${esc(k)}</span><span class="mv-cell-sep">:</span><span class="mv-cell-val">${isHeapVal(v) ? fmtPrimFull(v) : fmtPrim(v)}</span></span>`).join('');
      const cells = f.vars.length > 1
        ? f.vars.map((vars, i) => `<span class="mv-field-group"><span class="mv-field-group-label">${esc(frames[i]?.name ?? '')}</span>${cellsOf(vars)}</span>`).join('')
        : cellsOf(f.vars[0]);
      html += `<div class="mv-heap-obj mv-heap-obj--coro" data-heap-id="g${id}" data-flow="${id}">
        <div class="mv-heap-title">${esc(coroWord(f))} ${esc(top)}（${esc(paused)}）</div>
        <div class="mv-heap-cells">${cells || '<span class="mv-heap-overflow">—</span>'}</div></div>`;
    }
    return html;
  }

  // ── 矢印描画 ──────────────────────────────────────────────────────────────

  #clearArrows() {
    if (!this.#svgEl) return;
    for (const el of this.#svgEl.querySelectorAll('.mv-arrow, .mv-slice-band, .mv-slice-label')) el.remove();
  }

  // ── スライスの範囲の帯（Go。ADR-006） ────────────────────────────────────

  /** 帯を描く元の配列の箱：マスの入れ物（フレームの中の箱はそれ自体、ヒープの箱は .mv-heap-cells） */
  #bandBox(id) {
    const box = this.#layoutEl?.querySelector(`[data-heap-id="${id}"]`);
    if (!box) return null;
    return box.classList.contains('mv-inline-box') ? box : box.querySelector(':scope > .mv-heap-cells');
  }

  /** 帯を描く箱の下に、帯の数だけ余白を取る。マスは折り返さない（帯をマスの位置に合わせるため） */
  #reserveBandSpace() {
    const count = new Map();
    for (const b of this.#bands) if (b.cap > 0) count.set(b.id, (count.get(b.id) ?? 0) + 1);
    for (const [id, n] of count) {
      const cells = this.#bandBox(id);
      if (!cells) continue;
      cells.classList.add('mv-sliced');
      cells.style.paddingBottom = `${4 + n * BAND_H}px`;
      // 折り返した箱は、行と行のあいだにも帯の余白を取る（帯を行ごとに分けて描く）
      if (cells.classList.contains('mv-cells-rows')) cells.style.rowGap = `${4 + n * BAND_H}px`;
    }
  }

  /**
   * 元の配列の下に、変数のスライスごとの帯（offset 番から len までは実線、cap の終わりまでは点線。右に変数の名前）。
   * マスを折り返した箱は、行ごとに分けて描く。一番内側のフレームの帯は濃く、ほかのフレームの帯は薄く描く
   * （再帰の別の段の同じ名前の帯を見分ける。フレームにマウスを載せると、そのフレームの帯が濃くなる。ADR-006 の追記）
   */
  #drawBands(containerRect) {
    const row = new Map();   // 箱ごとの、何本目の帯か
    const fade = this.#bands.some(b => !b.current) && this.#bands.some(b => b.current);
    for (const b of this.#bands) {
      if (b.cap <= 0) continue;
      const cells = this.#bandBox(b.id);
      if (!cells) continue;
      const k = row.get(b.id) ?? 0;
      row.set(b.id, k + 1);
      const byKey = new Map();
      for (const c of cells.children) if (c.dataset.cellKey !== undefined && Number.isInteger(Number(c.dataset.cellKey))) byKey.set(Number(c.dataset.cellKey), c);
      if (!byKey.has(b.offset)) continue;
      const last = Math.max(...byKey.keys());
      const lenEnd = b.len > 0 ? Math.min(b.offset + b.len - 1, last) : -1;
      const capEnd = Math.min(b.offset + b.cap - 1, last);
      const box = cells.getBoundingClientRect();
      const pad = parseFloat(cells.style.paddingBottom) || 0;
      const lastBottom = box.bottom - pad;
      // 行ごとのまとまり：{ top, bottom, cells: [{ i, rect }] }
      const lines = [];
      for (let i = b.offset; i <= capEnd; i++) {
        const c = byKey.get(i);
        if (!c) continue;
        const r = c.getBoundingClientRect();
        const ln = lines[lines.length - 1];
        if (ln && Math.abs(ln.top - r.top) < 2) { ln.cells.push({ i, r }); ln.bottom = Math.max(ln.bottom, r.bottom); }
        else lines.push({ top: r.top, bottom: r.bottom, cells: [{ i, r }] });
      }
      const attrs = { 'data-slice': b.name, 'data-frame-index': b.frame };
      const cls = (c) => c + (fade && !b.current ? ' mv-slice-band--other' : '');
      let endX = 0, endY = 0;
      lines.forEach((ln, li) => {
        // 最後の行は箱の下の余白、ほかの行は行のあいだの余白に描く
        const base = li === lines.length - 1 && lines[lines.length - 1].bottom >= lastBottom - 8 ? lastBottom : ln.bottom;
        const y = base + 2 + k * BAND_H + BAND_H / 2 - containerRect.top;
        const first = ln.cells[0], lastCell = ln.cells[ln.cells.length - 1];
        const x0 = first.r.left - containerRect.left;
        const lenCells = ln.cells.filter(c => c.i <= lenEnd);
        const xl = lenCells.length ? lenCells[lenCells.length - 1].r.right - containerRect.left : x0;
        const xc = lastCell.r.right - containerRect.left;
        const seg = (x1, x2, c) => {
          if (x2 <= x1) return;
          this.#svgEl.appendChild(svgEl('line', { class: cls(c), x1, y1: y, x2, y2: y, ...attrs }));
        };
        if (li === 0) this.#svgEl.appendChild(svgEl('line', { class: cls('mv-slice-band'), x1: x0, y1: y - 3, x2: x0, y2: y + 3, ...attrs }));
        seg(x0, xl, 'mv-slice-band');
        seg(xl, xc, 'mv-slice-band mv-slice-band--cap');
        endX = xc; endY = y;
      });
      if (!lines.length) continue;
      const label = svgEl('text', { class: cls('mv-slice-label'), x: endX + 3, y: endY + 3, ...attrs });
      label.textContent = b.name;
      this.#svgEl.appendChild(label);
    }
  }

  /** フレームにマウスを載せている間、そのフレームの帯を濃くする */
  #hoverFrame(e) {
    if (!this.#svgEl) return;
    const f = e.type === 'mouseover' ? e.target.closest?.('.mv-frame')?.dataset.frameIndex : undefined;
    for (const el of this.#svgEl.querySelectorAll('.mv-slice-band, .mv-slice-label')) {
      el.classList.toggle('mv-slice-band--hover', f !== undefined && el.getAttribute('data-frame-index') === f);
    }
  }

  /**
   * 矢印の終点の要素。ヒープの箱は「#1 Object」の見出し（親のヒープボックス全体ではない）。
   * C では、フレームの中・箱の中に描いた箱、箱の中のマス、変数の名前も終点になる（ADR-056）
   */
  #arrowTarget(key) {
    const q = (sel) => this.#layoutEl.querySelector(sel);
    if (key.startsWith('cell:')) {
      const [id, k] = key.slice(5).split('|');
      const box = q(`[data-heap-id="${id}"]`);
      const cells = box?.querySelector('.mv-heap-cells') ?? box;
      return cells ? [...cells.children].find(c => c.dataset.cellKey === k) ?? box : null;
    }
    if (key.startsWith('var:')) {
      return [...this.#layoutEl.querySelectorAll('[data-var]')].find(r => r.dataset.var === key.slice(4)) ?? null;
    }
    const heapObj = cMemory() ? q(`[data-heap-id="${key}"]`) : this.#heapEl.querySelector(`[data-heap-id="${key}"]`);
    if (!heapObj) return null;
    return heapObj.querySelector(':scope > .mv-heap-title') || heapObj;
  }

  #drawArrows() {
    if (!this.#svgEl || !this.#layoutEl) return;
    this.#clearArrows();

    const containerRect = this.#layoutEl.getBoundingClientRect();
    if (!containerRect.width) return;

    // SVG サイズを layout に合わせる
    this.#svgEl.setAttribute('width',  containerRect.width);
    this.#svgEl.setAttribute('height', containerRect.height);
    this.#drawBands(containerRect);

    // スタックとヒープ両方の参照インジケーターからの矢印。
    // 同じ heapId を参照する矢印をグループ化し、終点をタイトル幅内で分散させる
    // （矢じり同士が重ならないようにするため）。
    const refEls = this.#layoutEl.querySelectorAll(cMemory() ? '[data-ref-heap], [data-ref-cell], [data-ref-var]' : '[data-ref-heap]');
    const byTarget = new Map(); // heapId（C では箱・マス・変数の印）→ refEl[]
    for (const refEl of refEls) {
      const heapId = refEl.dataset.refHeap ?? (refEl.dataset.refCell !== undefined ? `cell:${refEl.dataset.refCell}` : `var:${refEl.dataset.refVar}`);
      if (!byTarget.has(heapId)) byTarget.set(heapId, []);
      byTarget.get(heapId).push(refEl);
    }

    for (const [heapId, srcEls] of byTarget) {
      const titleEl = this.#arrowTarget(heapId);
      if (!titleEl) continue;
      const toRect  = titleEl.getBoundingClientRect();

      srcEls.forEach((refEl, i) => {
        // 始点は「→ #1」インジケーター要素そのもの（親の行・セルではない）
        const indicatorEl = refEl.querySelector('.mv-ref-indicator') || refEl;
        const from = indicatorEl.getBoundingClientRect();

        const n    = srcEls.length;
        const frac = (i + 1) / (n + 1);
        let d;

        if (heapId.startsWith('var:') || titleEl.classList.contains('mv-flow-head')) {
          // 変数を指すポインタ（C）：スタックの右の余白を回り、変数の行の右端へ横から入れる。
          // 行の上を縦に横切ると、間の変数の行やフレームの見出しと重なるため（ADR-056）
          const x1 = from.right - containerRect.left;
          const y1 = from.top + from.height / 2 - containerRect.top;
          const x2 = toRect.right - containerRect.left;
          const y2 = toRect.top + toRect.height * frac - containerRect.top;
          const lane = Math.max(x1, x2) + 14 + i * 6;
          d = `M ${x1},${y1} H ${lane - 8} C ${lane},${y1} ${lane},${y2} ${lane - 8},${y2} H ${x2}`;
        } else if (from.right + 8 < toRect.left) {
          // 始点が終点より左に離れている（STACK → HEAP）: 右へ出して、見出しの左端へ横から入れる。
          // 上下から入れると、矢印が途中のヒープ要素のマスを横切ってしまうため（ADR-053）。
          // 同じ対象に集まる矢印は、見出しの高さの中で終点を分散させる
          const x1 = from.right - containerRect.left;
          const y1 = from.top + from.height / 2 - containerRect.top;
          const x2 = toRect.left - containerRect.left;
          const y2 = toRect.top + toRect.height * frac - containerRect.top;
          // 自分の行の高さのまま右へ進み、終点の手前（STACK と HEAP のあいだ）でだけ曲げる。
          // 途中で曲げ始めると、上下にあるほかの変数の行やフレームの上を斜めに横切るため
          const bend = Math.min(40, Math.max(16, (x2 - x1) / 2));
          const xb   = x2 - bend;
          d = `M ${x1},${y1} H ${xb} C ${xb + bend * 0.6},${y1} ${x2 - bend * 0.6},${y2} ${x2},${y2}`;
        } else {
          // 上下どちらから出す/入れるかは、要素自身を跨がないよう相対位置で決める
          const fromCy = from.top + from.height / 2;
          const toCy   = toRect.top + toRect.height / 2;
          const fromIsBelow = fromCy > toCy;

          const x1 = from.left + from.width / 2 - containerRect.left;
          const y1 = (fromIsBelow ? from.top : from.bottom) - containerRect.top;

          // 終点はタイトル幅内で均等分散（同じ対象に集まる矢印の矢じり重なりを回避）
          const x2   = toRect.left + toRect.width * frac - containerRect.left;
          const y2   = (fromIsBelow ? toRect.bottom : toRect.top) - containerRect.top;

          const my = (y1 + y2) / 2;
          d = `M ${x1},${y1} C ${x1},${my} ${x2},${my} ${x2},${y2}`;
        }

        const path = svgEl('path', {
          class: 'mv-arrow',
          d,
          fill: 'none',
          'marker-end': 'url(#mv-arr)',
        });
        this.#svgEl.appendChild(path);
      });
    }
  }
}
