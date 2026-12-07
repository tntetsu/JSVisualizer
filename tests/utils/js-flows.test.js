/**
 * js-flows.test.js — JS の流れと Promise の見せ方（JSInterpreter の Phase 5 の 5-3・ADR-106 の決定 9〜12。田中さんの決定）
 *
 * - Promise の箱は本物の console.log 風：決まっていなければ鍵だけの <pending>、決まっていれば <fulfilled>・<rejected> と値
 * - async 関数が返した決まっていない Promise の箱には、それを決める流れ（止まっている async 関数の箱）への矢印のマス
 * - 止まっている流れの箱の言葉は流れの種類ごと（ジェネレーター・async 関数・async ジェネレーター）
 * - 終わったときに await で待ったままの流れは「待ったまま終わった」（リークと書かない）
 */
import { describe, test, expect } from '@jest/globals';
import { JSDebugger } from '../../web/interpreter.bundle.js';   // 画面と同じエンジン（npm run build:interp）
import { javascriptProfile } from '../../src/lang/javascript.js';
import { NO_VALUE, isFlowRef } from '../../src/utils/box-cells.js';
import { buildHeap } from '../../src/views/memory-view/index.js';

const SRC = `function* count(n) {
  for (let i = 1; i <= n; i++) yield i;
}
async function load(x) {
  const v = await Promise.resolve(x * 2);
  return v + 1;
}
const g = count(3);
g.next();
const pr = load(5);
const plain = Promise.resolve(7);
const never = new Promise(() => {});
async function stuck() { await never; }
const sp = stuck();
console.log('sync end');
`;
const trace = new JSDebugger(SRC).trace;
const vmodel = javascriptProfile.valueModel;
/** 15 行目（console.log）に入った所：load・stuck は await で待っている */
const mid = trace.find(e => e.phase === 'enter' && e.loc?.line === 15 && e.callDepth === 0);
const last = trace.at(-1);
const vars = (ev) => ev.env.at(-1);
const flowNamed = (ev, name) => ev.flows.find(f => f.name === name);

describe('Promise の箱のマス（boxCells）', () => {
  test('async 関数が返した決まっていない Promise：<pending>（鍵だけ）と、決める流れへの矢印', () => {
    const cells = vmodel.boxCells(vars(mid).pr);
    expect(cells).toHaveLength(2);
    expect(cells[0]).toEqual(['<pending>', NO_VALUE]);
    expect(isFlowRef(cells[1][1])).toBe(true);
    expect(cells[1][1].flow).toBe(flowNamed(mid, 'async: load(5)').id);
  });

  test('ほかの決まっていない Promise は <pending> だけ。決まった Promise は <fulfilled> と値', () => {
    expect(vmodel.boxCells(vars(mid).never)).toEqual([['<pending>', NO_VALUE]]);
    expect(vmodel.boxCells(vars(mid).plain)).toEqual([['<fulfilled>', 7]]);
    expect(vmodel.boxCells(vars(last).pr)).toEqual([['<fulfilled>', 11]]);
  });

  test('Promise でない値は null（entries のまま）', () => {
    expect(vmodel.boxCells(vars(mid).g)).toBeNull();
    expect(vmodel.boxCells([1, 2])).toBeNull();
  });

  test('ヒープを組むとき、鍵だけのマス・流れへの矢印のマスは箱を作らない', () => {
    const { heap, refMap } = buildHeap([{ pr: vars(mid).pr }]);
    expect(heap).toHaveLength(1);
    const box = heap[refMap.get(vars(mid).pr)];
    expect(box.entries.map(e => [e.key, e.heapId])).toEqual([['<pending>', null], [expect.any(String), null]]);
  });
});

describe('流れの見せ方', () => {
  test('止まっている流れの箱の言葉は、流れの種類ごと', () => {
    const { word, words } = javascriptProfile.generatorFlows;
    expect(word.ja).toBe('ジェネレーター');
    expect(words.async.ja).toBe('async 関数');
    expect(words['async-generator'].ja).toBe('async ジェネレーター');
    expect(flowNamed(mid, 'async: load(5)')).toMatchObject({ kind: 'async', state: 'waiting', wait: 'await' });
  });

  test('終わったときに await で待ったままの流れは「待ったまま終わった」、yield で止まったジェネレーターは印なし', () => {
    expect(last.nodeType).toBe('Program');   // 最後のイベントは、ジョブの後の Program の exit（JSInterpreter の ADR-106 の決定 10）
    expect(javascriptProfile.flowEnd(flowNamed(last, 'async: stuck()'))).toBe('waiting');
    expect(javascriptProfile.flowEnd(flowNamed(last, 'gen: count(3)'))).toBeNull();
    expect(flowNamed(last, 'async: load(5)').state).toBe('done');
  });
});
