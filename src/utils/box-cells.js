/**
 * box-cells.js — メモリのビューの箱の特別なマスの印（言語プロファイルの valueModel.boxCells が置く。JSInterpreter の ADR-106 の決定 9）
 *
 * 何も読み込まない（言語プロファイルからも、ビューからも読み込めるように。value-model.js は lang/index.js を読み込むので、
 * 言語プロファイルがそちらから読み込むと、読み込みが輪になる）
 */

/** メモリのビューの箱（valueModel.boxCells）で、鍵だけのマスにする値の代わり */
export const NO_VALUE = Symbol('no value');

const FLOW_REFS = new WeakSet();
/**
 * メモリのビューの箱（valueModel.boxCells）で、止まっている流れの箱への矢印のマスにする値（流れの番号は TraceEvent の flows の id）
 * @param {number} id
 */
export function flowRef(id) {
  const r = Object.freeze({ flow: id });
  FLOW_REFS.add(r);
  return r;
}
/** flowRef() が作った値か */
export const isFlowRef = (v) => v !== null && typeof v === 'object' && FLOW_REFS.has(v);
