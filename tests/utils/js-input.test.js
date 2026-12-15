/**
 * js-input.test.js — JS の入力欄（標準入力。ADR-055 の 2026-12-15 の追記・JSInterpreter の ADR-107 の B7）
 *
 * - JS のプロファイルは入力欄を出し、文言は日英ともある
 * - プロファイルの Debugger は、渡した stdin をプログラムに読ませる（app.js が adapter.load(source, { stdin }) で渡す形）
 * - まとめたエンジンの関数の名前が、まとめる前と同じ（build:interp の --keep-names）
 */
import { describe, test, expect } from '@jest/globals';
import { javascriptProfile } from '../../src/lang/javascript.js';
import { DebuggerAdapter } from '../../src/core/debugger-adapter.js';

const { Debugger, samples } = javascriptProfile;
const output = (src, options) => new Debugger(src, options).consoleLogs.map(l => l.text);

describe('JS の入力欄', () => {
  test('入力欄を出し、文言は日英ともある', () => {
    expect(javascriptProfile.supportsInput).toBe(true);
    for (const lang of ['ja', 'en']) {
      expect(javascriptProfile.inputText[lang].label).toMatch(/readline/);
      expect(javascriptProfile.inputText[lang].placeholder).toMatch(/\n/);
    }
  });

  test('サンプルは、入力欄の行を読む（最後の改行はあってもなくても同じ。空でも動く）', () => {
    const { code } = samples.readlineInput;
    expect(output(code, { stdin: '3\n8\n5' })).toEqual(['count 3', 'sum 16']);
    expect(output(code, { stdin: '3\n8\n5\n' })).toEqual(['count 3', 'sum 16']);
    expect(output(code, { stdin: '' })).toEqual(['count 0', 'sum 0']);
  });

  test('readFileSync で全部を読む。画面のアダプターからも渡る', () => {
    const src = "const s = require('fs').readFileSync('/dev/stdin', 'utf8');\nconsole.log(s.split('\\n').length);";
    expect(output(src, { stdin: 'a\nb' })).toEqual(['2']);
    const adapter = new DebuggerAdapter();
    adapter.load(src, { stdin: 'a\nb\nc' });
    adapter.moveTo(adapter.getTrace().length - 1);
    expect(adapter.getState().consoleOutput.map(l => l.text)).toEqual(['3']);
  });

  test('まとめても関数の名前が変わらない', () => {
    expect(output('console.log(require.name);')).toEqual(['require']);
  });
});
