/**
 * call-tree.test.js — 呼び出しツリーの引数・戻り値の書き方（fmtArg）
 *
 * JS の関数・クラスはホストの関数で、中身の欄を持たない（JSInterpreter の ADR-106）。
 * 中身の欄のない関数・クラスは、ほかのビューと同じく名前で書く（{} と書かない。JSInterpreter の ADR-106 の決定 13）
 */
import { describe, test, expect } from '@jest/globals';
import { JSDebugger } from '../../web/interpreter.bundle.js';   // 画面と同じエンジン（npm run build:interp）
import { fmtArg } from '../../src/views/call-tree/index.js';

const SRC = `function makeCounter() {
  return function inc() { return 1; };
}
class Dog {}
const c = makeCounter();
const D = Dog;
const anon = [() => 1][0];
`;
const vars = new JSDebugger(SRC).trace.at(-1).env.at(-1);

describe('呼び出しツリーの値の書き方', () => {
  test('関数は ƒ と名前、クラスは class と名前', () => {
    expect(fmtArg(vars.c)).toBe('ƒ inc');
    expect(fmtArg(vars.D)).toBe('class Dog');
    expect(fmtArg(vars.anon)).toBe('ƒ (anonymous)');
  });

  test('長い名前は、決まった長さで切って … を付ける', () => {
    const { f } = new JSDebugger('const f = function aVeryLongFunctionName() {};').trace.at(-1).env.at(-1);
    expect(fmtArg(f)).toBe('ƒ aVeryLongFuncti…');
    expect(fmtArg(f).length).toBe(18);
  });

  test('中身のあるオブジェクト・配列は、これまでどおり', () => {
    const { o, a } = new JSDebugger('const o = { name: 1 }; const a = [1, 2];').trace.at(-1).env.at(-1);
    expect(fmtArg(o)).toBe('{name:…}');
    expect(fmtArg(a)).toBe('[1, 2]');
  });
});
