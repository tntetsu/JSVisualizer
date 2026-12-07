/**
 * samples.test.js — 組み込みサンプルコードの実行確認
 *
 * 全サンプルが JSDebugger でエラーなしに実行できること、
 * および trace が 1 ステップ以上存在することを確認する。
 */

import { JSDebugger } from '../../web/interpreter.bundle.js';   // 画面と同じエンジン（npm run build:interp。JSInterpreter の feature/js-lezer）
import { SAMPLES }    from '../../src/components/code-editor.js';

describe('サンプルコードの実行テスト', () => {
  for (const [key, { label, code }] of Object.entries(SAMPLES)) {
    test(`${label} (${key}) — エラーなし・trace ≥ 1`, () => {
      let dbg;
      expect(() => {
        dbg = new JSDebugger(code, { maxSteps: 200_000 });
      }).not.toThrow();

      expect(dbg.trace.length).toBeGreaterThan(0);
    });
  }
});
