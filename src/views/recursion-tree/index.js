/**
 * recursion-tree/index.js — 再帰呼び出しツリー（SVG）
 *
 * buildRecursionTree() が返すノード配列を SVG ツリーとして描画する。
 *
 * ノードの色:
 *   rt-node--future  … まだ呼ばれていない（グレー）
 *   rt-node--active  … 現在実行中（青）
 *   rt-node--done    … 戻り値が確定済み（緑）
 */

import { vm, textOf, truncLiteral, wrapItems } from '../../utils/value-model.js';
import { BaseView } from '../base-view.js';
import { t }        from '../../i18n.js';
import { walkPre, walkPost } from '../../core/tree-walk.js';

const SVG_NS  = 'http://www.w3.org/2000/svg';
const NODE_W  = 160;   // 引数表示のため幅を拡大
const NODE_H  = 80;    // 3行 + 余白
const COL_GAP = 20;
const ROW_GAP = 52;
const PAD_X   = 24;
const PAD_Y   = 24;

// ── ヘルパー ──────────────────────────────────────────────────────────────

/** SVG 要素を生成 */
function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

/** 引数値を読みやすい文字列にフォーマット（配列要素を展開） */
function fmtArg(v, maxLen = 18) {
  const m = vm();
  switch (m.kind(v)) {
    case 'undefined':
    case 'none':
    case 'bool':
    case 'number':   return m.literal(v);
    case 'string':   return truncLiteral(m.literal(v), maxLen);
    case 'sequence': {
      const all = m.entries(v);
      const elems = all.slice(0, 4).map(([, e]) => fmtArg(e, 6));
      return wrapItems(v, elems, { more: all.length > 4 ? ', …' : '' });
    }
    case 'mapping':
    case 'object':
    case 'function':
    case 'class': {
      const [open, close] = m.brackets(v);
      const entries = m.entries(v);
      return entries.length === 0 ? wrapItems(v, []) : `${open}${entries[0][0]}:…${close}`;
    }
  }
  return textOf(v).slice(0, maxLen);
}

/** 引数リストを NODE_W に収まるよう2行に分割して返す（['行1', '行2'] or ['行1']） */
function fmtArgsLines(args) {
  if (!args || args.length === 0) return ['()'];
  const inner = args.map(a => fmtArg(a)).join(', ');
  const full  = `(${inner})`;
  if (full.length <= 20) return [full];
  // 長い場合: args を2行に分割
  const half  = Math.ceil(args.length / 2);
  const line1 = `(${args.slice(0, half).map(a => fmtArg(a)).join(', ')}`;
  const line2 = ` ${args.slice(half).map(a => fmtArg(a)).join(', ')})`;
  return [line1, line2];
}

function fmtRet(val) {
  if (val === undefined) return '';
  return `→ ${fmtArg(val)}`;
}

// 深い再帰（3,000 段など）でも JS のスタックを使わないように、ツリーは明示的なスタックでたどる（core/tree-walk.js。台帳 XR-021）

/** サブツリー幅（px）を帰りがけ順でまとめて求める（id → 幅） */
function subtreeWidths(root) {
  const sw = new Map();
  walkPost([root], node => {
    if (node.children.length === 0) { sw.set(node.id, NODE_W); return; }
    const childrenW = node.children.reduce((s, c) => s + sw.get(c.id), 0);
    sw.set(node.id, childrenW + (node.children.length - 1) * COL_GAP);
  });
  return sw;
}

/** サブツリー幅（px） */
function calcSubtreeWidth(node) {
  return subtreeWidths(node).get(node.id);
}

/**
 * ノード中心座標を計算して positions Map に格納する（行きがけ順）
 * @param {Object} root
 * @param {Map}    positions  id → {cx, cy}
 * @param {number} depth      ツリー深さ
 * @param {number} left       このサブツリーの左端 px
 */
function assignPositions(root, positions, depth, left) {
  const sw = subtreeWidths(root);
  const stack = [{ node: root, depth, left }];
  while (stack.length) {
    const { node, depth: d, left: l } = stack.pop();
    const w  = sw.get(node.id);
    const cx = l + w / 2;
    const cy = PAD_Y + d * (NODE_H + ROW_GAP) + NODE_H / 2;
    positions.set(node.id, { cx, cy });

    let childLeft = l;
    const kids = [];
    for (const child of node.children) {
      kids.push({ node: child, depth: d + 1, left: childLeft });
      childLeft += sw.get(child.id) + COL_GAP;
    }
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
}

/** ツリーの最大深さ */
function getMaxDepth(roots) {
  let d = 0;
  walkPre(roots, (node, depth) => { if (depth > d) d = depth; });
  return d;
}

/** カーソル位置に基づくノード状態クラス */
function nodeStateClass(node, cursor) {
  if (node.callStepIdx > cursor)   return 'rt-node--future';
  if (node.returnStepIdx === null || node.returnStepIdx > cursor) return 'rt-node--active';
  return 'rt-node--done';
}

// ── ビュークラス ──────────────────────────────────────────────────────────

export class RecursionTree extends BaseView {
  static hasContent(builder) {
    return builder ? builder.buildRecursionTree().length > 0 : false;
  }

  /** @type {HTMLElement|null} */
  #container = null;

  /** @type {SVGSVGElement|null} */
  #svgEl = null;

  /** @type {Object[]} ルートノード配列 */
  #roots = [];

  /** @type {Map<number, {cx:number, cy:number}>} id → 中心座標 */
  #positions = new Map();

  /**
   * @type {Map<number, {g: SVGGElement, retT: SVGTextElement, stateT: SVGTextElement}>}
   * id → SVG 要素参照
   */
  #nodeEls = new Map();

  /** @type {Map<number, Object>} id → ノードオブジェクト */
  #nodeById = new Map();

  // ── BaseView ──────────────────────────────────────────────────────────────

  init(container, builder) {
    this.#container = container;
    this.#roots     = builder ? builder.buildRecursionTree() : [];
    this.#positions.clear();
    this.#nodeEls.clear();
    this.#nodeById.clear();

    if (this.#roots.length === 0) {
      container.innerHTML = `<div class="rt-wrap"><p class="placeholder">${t('recursiontree-empty')}</p></div>`;
      this.#svgEl = null;
      return;
    }

    container.innerHTML = `<div class="rt-wrap"><svg class="rt-svg" role="img" aria-label="${t('recursiontree-aria')}" xmlns="http://www.w3.org/2000/svg"></svg></div>`;
    this.#svgEl = container.querySelector('.rt-svg');

    // 全ノードを id → object に登録
    this.#walkNodes(this.#roots, node => this.#nodeById.set(node.id, node));

    // 座標計算
    let left = PAD_X;
    for (const root of this.#roots) {
      const w = calcSubtreeWidth(root);
      assignPositions(root, this.#positions, 0, left);
      left += w + COL_GAP;
    }

    // SVG サイズ
    const totalW = left - COL_GAP + PAD_X;
    const depth  = getMaxDepth(this.#roots);
    const totalH = PAD_Y + (depth + 1) * (NODE_H + ROW_GAP) - ROW_GAP + PAD_Y;

    this.#svgEl.setAttribute('width',   totalW);
    this.#svgEl.setAttribute('height',  totalH);
    this.#svgEl.setAttribute('viewBox', `0 0 ${totalW} ${totalH}`);

    // エッジを先に描画（ノードの背後に来るよう）
    const edgesG = svgEl('g', { class: 'rt-edges' });
    const nodesG = svgEl('g', { class: 'rt-nodes' });
    this.#svgEl.append(edgesG, nodesG);

    this.#walkNodes(this.#roots, node => {
      const { cx, cy } = this.#positions.get(node.id);

      // 子へのエッジ
      for (const child of node.children) {
        const { cx: cx2, cy: cy2 } = this.#positions.get(child.id);
        edgesG.appendChild(svgEl('line', {
          // go f()・ジェネレーターを作った呼び出しからの枝は点線（GoVisualizer の ADR-008 の 4）
          class: child.spawned ? 'rt-edge rt-edge--spawn' : 'rt-edge',
          x1: cx,  y1: cy + NODE_H / 2,
          x2: cx2, y2: cy2 - NODE_H / 2,
        }));
      }

      // ノード <g>
      const g = svgEl('g', {
        class:     'rt-node',
        transform: `translate(${cx - NODE_W / 2},${cy - NODE_H / 2})`,
      });

      const rect = svgEl('rect', {
        class: 'rt-rect',
        width: NODE_W, height: NODE_H, rx: 6,
      });

      // 関数名（行1）
      const nameT = svgEl('text', {
        class: 'rt-name', x: NODE_W / 2, y: 18, 'text-anchor': 'middle',
      });
      nameT.textContent = node.funcName;

      // 引数（行2, 長ければ行3も使用）
      const argsLines = fmtArgsLines(node.args);
      const argsT = svgEl('text', {
        class: 'rt-args', x: NODE_W / 2, y: 35, 'text-anchor': 'middle',
      });
      argsT.textContent = argsLines[0];

      let argsT2 = null;
      if (argsLines.length > 1) {
        argsT2 = svgEl('text', {
          class: 'rt-args', x: NODE_W / 2, y: 50, 'text-anchor': 'middle',
        });
        argsT2.textContent = argsLines[1];
      }

      // 戻り値（行3 or 行4）
      const retY = argsLines.length > 1 ? 65 : 52;
      const retT = svgEl('text', {
        class: 'rt-retval', x: NODE_W / 2, y: retY, 'text-anchor': 'middle',
      });
      retT.textContent = '';

      // 状態インジケーター（右上角）
      const stateT = svgEl('text', {
        class: 'rt-state-icon', x: NODE_W - 6, y: 14, 'text-anchor': 'end',
      });
      stateT.textContent = '…';

      // コスト（左下角、サブツリーサイズ）
      const costT = svgEl('text', {
        class: 'rt-cost', x: 6, y: NODE_H - 6, 'text-anchor': 'start',
      });
      costT.textContent = node.cost !== undefined ? `cost:${node.cost}` : '';

      const children = [rect, nameT, argsT];
      if (argsT2) children.push(argsT2);
      children.push(retT, stateT, costT);
      g.append(...children);
      nodesG.appendChild(g);
      this.#nodeEls.set(node.id, { g, retT, stateT });
    });
  }

  update(state) {
    if (!this.#svgEl) return;

    const { cursor } = state;

    for (const [id, { g, retT, stateT }] of this.#nodeEls) {
      const node   = this.#nodeById.get(id);
      const stCls  = nodeStateClass(node, cursor);
      g.className.baseVal = `rt-node ${stCls}`;

      // 状態テキスト（色覚多様性対応: 形・記号でも状態を表現）
      if (stateT) {
        stateT.textContent = stCls === 'rt-node--future' ? '…'
                           : stCls === 'rt-node--active' ? '▶'
                           : '✓';
      }

      if (node.returnStepIdx !== null && node.returnStepIdx <= cursor) {
        retT.textContent = fmtRet(node.returnVal);
      } else {
        retT.textContent = '';
      }
    }
  }

  reset() {
    // ViewSwitcher が onReady で destroy → remount するため軽量処理のみ
  }

  destroy() {
    if (this.#container) this.#container.innerHTML = '';
    this.#container = null;
    this.#svgEl     = null;
    this.#roots     = [];
    this.#positions.clear();
    this.#nodeEls.clear();
    this.#nodeById.clear();
  }

  // ── 内部ヘルパー ──────────────────────────────────────────────────────────

  /** ツリーを DFS で走査してコールバックを呼ぶ */
  #walkNodes(roots, fn) {
    walkPre(roots, node => fn(node));
  }
}
