/**
 * memory-flows.test.js — メモリのビューの、動いているジェネレーター・async 関数の流れ（runningFlows）
 *
 * ジェネレーター・async 関数（generatorFlows を持つ言語。JS・Python）は、動いている間も HEAP に箱を置き、
 * スタックのその流れの一番下の枠から矢印を引く（変数は、動く間はスタックの枠に、止まる間は箱に移る。2026-12-07、田中さんの決定）
 */
import { describe, test, expect } from '@jest/globals';
import { JSDebugger } from '../../web/interpreter.bundle.js';   // 画面と同じエンジン（npm run build:interp）
import { SAMPLES } from '../../src/lang/javascript-samples.js';
import { runningFlows } from '../../src/views/memory-view/index.js';

const at = (key, pred) => new JSDebugger(SAMPLES[key].code, { maxSteps: 200_000 }).trace.find(pred);

describe('動いている流れと、その一番下の枠', () => {
  test('async 関数が動いている間は、その流れと load の枠（0 番）', () => {
    const e = at('asyncAwait', ev => ev.flow === 2 && ev.callStack.length === 3);   // load > wait > (anonymous)
    expect([...runningFlows(e.flows, e.flow, e.callStack)]).toEqual([[2, 0]]);
  });

  test('await で待っている間は、動いている流れはない（箱は止まっている流れとして描く）', () => {
    const e = at('asyncAwait', ev => ev.flow === 1 && ev.flows?.find(f => f.id === 2)?.state === 'waiting');
    expect(runningFlows(e.flows, e.flow, e.callStack).size).toBe(0);
  });

  test('main だけの流れは含めない', () => {
    const flows = [{ id: 1, kind: 'main' }];
    expect(runningFlows(flows, 1, [{ name: 'f' }]).size).toBe(0);
  });

  test('next() でつながった流れは、base の枠から（つながった先もたどる）', () => {
    const flows = [{ id: 1, kind: 'main' }, { id: 2, kind: 'generator', joinedTo: 1, base: 1 }, { id: 3, kind: 'generator', joinedTo: 2, base: 2 }];
    const cs = [{ name: 'f' }, { name: 'outer' }, { name: 'inner' }];
    expect([...runningFlows(flows, 3, cs)]).toEqual([[3, 2], [2, 1]]);
  });
});
