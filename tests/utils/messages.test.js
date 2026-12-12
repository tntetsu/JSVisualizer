/**
 * messages.test.js — 言語プロファイルの messages（i18n の文面の差し替え。setLanguage が setMessages に渡す）のユニットテスト
 *
 * Java（JavaVisualizer の ADR-023 ★6）・Rust（RsVisualizer の写しの P9-006）が、Go の言葉（ゴルーチン・go 文）で
 * 書いた文面を自分の言葉に差し替える。messages を持たない言語（JS・Python・Go）の文面は変わらない。
 */

import { t, getLang } from '../../src/i18n.js';
import { setLanguage } from '../../src/lang/index.js';
import { javascriptProfile } from '../../src/lang/javascript.js';

afterEach(() => setLanguage(javascriptProfile));

describe('言語プロファイルの messages', () => {
  test('messages を持たないプロファイルでは、元の文面のまま', () => {
    const before = t('race-var');
    setLanguage({ ...javascriptProfile });
    expect(t('race-var')).toBe(before);
    expect(t('race-var')).toMatch(/goroutine|ゴルーチン/);
  });

  test('今の表示言語の差し替えがあればそれを返し、なければ元の文面', () => {
    const lang = getLang();
    const original = t('flow-follow-title');
    setLanguage({ ...javascriptProfile, messages: { [lang]: { 'race-var': 'X' } } });
    expect(t('race-var')).toBe('X');
    expect(t('flow-follow-title')).toBe(original);
  });

  test('ほかの表示言語の差し替えは使わない', () => {
    const lang = getLang(), other = lang === 'ja' ? 'en' : 'ja';
    const original = t('race-var');
    setLanguage({ ...javascriptProfile, messages: { [other]: { 'race-var': 'X' } } });
    expect(t('race-var')).toBe(original);
  });

  test('messages のないプロファイルに戻すと、差し替えは消える', () => {
    setLanguage({ ...javascriptProfile, messages: { ja: { 'race-var': 'X' }, en: { 'race-var': 'X' } } });
    setLanguage(javascriptProfile);
    expect(t('race-var')).not.toBe('X');
  });
});
