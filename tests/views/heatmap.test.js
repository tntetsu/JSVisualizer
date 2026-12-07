/**
 * heatmap.test.js — ヒートマップの連結線でつなぐ組（crossLinePairs）
 *
 * 流れ（ジェネレーター・ゴルーチンなど）があるときは、流れごとの折れ線（GoVisualizer の ADR-008 の 4。画面の JOIN_FLOWS は false）。
 * 1 本の折れ線で区間を行き先の流れの色にする形（joinFlows）も試せる（2026-12-07、田中さんが試して、流れごとの線に戻した）
 */
import { describe, test, expect } from '@jest/globals';
import { crossLinePairs } from '../../src/views/heatmap/index.js';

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
