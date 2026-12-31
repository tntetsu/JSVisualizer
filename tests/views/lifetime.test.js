/**
 * lifetime.test.js — ライフタイムのビューの帯（buildFlameSegments）
 */
import { buildFlameSegments } from '../../src/views/lifetime/index.js';

describe('buildFlameSegments()', () => {
  const e = (...frames) => ({ callDepth: frames.length, callStack: frames });
  const bars = (trace, depth) => buildFlameSegments(trace, trace.map((_, i) => i)).segments
    .filter(s => s.depth === depth).map(s => [s.name, s.startHi, s.endHi]);

  test('同じ関数が続けて呼ばれても、呼び出しごとの帯にする（sorted の key・map。台帳 XR-076）', () => {
    const f = (callId) => ({ name: 'f', callId });
    const trace = [e(), e(f(1)), e(f(1)), e(f(2)), e()];
    expect(bars(trace, 1)).toEqual([['f', 1, 2], ['f', 3, 3]]);
    expect(bars(trace, 0)).toEqual([['(global)', 0, 4]]);
  });

  test('フレームに番号がなければ、名前で見る（今までどおり）', () => {
    const f = { name: 'f' };
    expect(bars([e(), e(f), e(f), e()], 1)).toEqual([['f', 1, 2]]);
  });
});
