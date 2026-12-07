/**
 * heatmap.test.js — ヒートマップの連結線でつなぐ組（crossLinePairs）
 *
 * 流れ（ジェネレーター・ゴルーチンなど）があるときは、流れごとの折れ線（GoVisualizer の ADR-008 の 4。画面の JOIN_FLOWS は false）。
 * 1 本の折れ線で区間を行き先の流れの色にする形（joinFlows）も試せる（2026-12-07、田中さんが試して、流れごとの線に戻した）
 */
import { describe, test, expect } from '@jest/globals';
import { crossLinePairs, heatmapModel } from '../../src/views/heatmap/index.js';
import { JSDebugger } from '../../web/interpreter.bundle.js';   // 画面と同じエンジン（npm run build:interp）
import { TraceBuilder } from '../../src/core/trace-builder.js';
import { SAMPLES } from '../../src/lang/javascript-samples.js';

// hi:        0  1  2  3  4  5
const LINES = [1, 2, 0, 5, 5, 3];   // hi 2 は行の実行でない。hi 3→4 は同じ行
const FLOWS = [0, 0, 0, 1, 1, 0];   // hi 3・4 はジェネレーターの流れ 1

describe('ヒートマップの連結線', () => {
  test('流れがなければ、行が変わる続く実行を 1 本の折れ線でつなぐ（流れの色を持たない）', () => {
    expect(crossLinePairs(LINES, null, true)).toEqual([[0, 1], [1, 3], [4, 5]]);
  });

  test('流れがあれば、流れをまたいで 1 本の折れ線にし、区間は行き先の流れの色', () => {
    expect(crossLinePairs(LINES, FLOWS, true)).toEqual([[0, 1, 0], [1, 3, 1], [4, 5, 0]]);
  });

  test('流れの印のない実行（null）は流れ 0 として扱う', () => {
    expect(crossLinePairs([1, 2], [null, undefined], true)).toEqual([[0, 1, 0]]);
  });

  test('joinFlows でなければ、同じ流れの中だけをつなぐ（流れごとの折れ線）', () => {
    expect(crossLinePairs(LINES, FLOWS, false)).toEqual([[0, 1, 0], [1, 5, 0]]);
  });
});

describe('ヒートマップの回数とドット（heatmapModel）', () => {
  // async / await のサンプル（JS の組み込みサンプル asyncAwait）
  const code = SAMPLES.asyncAwait.code;
  const dbg = new JSDebugger(code, { maxSteps: 200_000 });
  const hs = new TraceBuilder(dbg.trace, code, null).getHumanStepList();
  const m = heatmapModel(dbg.trace, hs);
  const ev = (hi) => dbg.trace[hs[hi]];

  test('回数は行の実行の回数のまま（2 行目は 3 つの関数の本体で 3 回、6 行目は 1 回、13 行目は 2 回）', () => {
    expect(m.countTimeline.get(2).length).toBe(3);
    expect(m.countTimeline.get(6).length).toBe(1);
    expect(m.countTimeline.get(13).length).toBe(2);
  });

  test('6 行目の文は、始まり・wait から戻った所・await の後の 3 つのドットを持ち、点線で結ぶ', () => {
    const dots = m.dotTimeline.get(6);
    expect(dots.length).toBe(3);
    expect(ev(dots[2]).nodeType).toBe('VariableDeclaration');   // await の後に data に入る所
    expect(m.resumePairs).toEqual(expect.arrayContaining([[dots[0], dots[1]], [dots[1], dots[2]]]));
  });

  test('今の時刻に光るドットは、時間とともに左から右へだけ進む', () => {
    let last = -1;
    for (let hi = 0; hi < hs.length; hi++) {
      const d = m.dotOf[hi];
      if (d < 0) continue;
      expect(d).toBeGreaterThanOrEqual(last);
      expect(d).toBeLessThanOrEqual(hi);
      last = d;
    }
  });

  test('呼び出しのない文は、これまでどおりドット 1 つ・点線なし', () => {
    const one = 'let a = 1;\nlet b = a + 1;';
    const d = new JSDebugger(one);
    const h = new TraceBuilder(d.trace, one, null).getHumanStepList();
    const mm = heatmapModel(d.trace, h);
    expect(mm.dotTimeline.get(1).length).toBe(1);
    expect(mm.dotTimeline.get(2).length).toBe(1);
    expect(mm.resumePairs).toEqual([]);
  });
});
