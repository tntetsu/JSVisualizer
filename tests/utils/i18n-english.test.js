/**
 * i18n-english.test.js — 英語の表示に日本語が混ざらないこと（台帳 XR-067）
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { t, getLang, setLang } from '../../src/i18n.js';

const SRC = new URL('../../src/', import.meta.url).pathname;
const JAPANESE = /[ぁ-んァ-ヶ一-龠]/;

describe('英語の表示', () => {
  const saved = { document: global.document, lang: getLang() };
  beforeAll(() => { global.document = { dispatchEvent() {} }; });
  afterAll(() => { setLang(saved.lang); global.document = saved.document; });

  test('ヒートマップの回数・列の見出し・実験のボタンの文面は、表示言語で変わる', () => {
    const keys = ['heatmap-count', 'linetrace-col-drag', 'study-start', 'study-hint', 'study-done', 'study-marker-ph'];
    setLang('ja');
    expect(t('heatmap-count')).toBe('{count}回 / {total}回');
    for (const k of keys) expect(t(k)).toMatch(JAPANESE);
    setLang('en');
    expect(t('heatmap-count')).toBe('{count} / {total}');
    for (const k of keys) { expect(t(k)).not.toMatch(JAPANESE); expect(t(k)).not.toBe(k); }
  });

  test('ビューと部品のソースに、i18n.js を通さない日本語の文字列がない', () => {
    // animated-trace はどこからも読み込まれていない。getLang() で出し分ける行は除く
    const files = ['views', 'components'].flatMap(d => readdirSync(join(SRC, d), { recursive: true })
      .filter(f => f.endsWith('.js') && !f.startsWith('animated-trace')).map(f => join(d, f)));
    expect(files.length).toBeGreaterThan(15);
    const found = files.flatMap(f => readFileSync(join(SRC, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, ' ')).split('\n')
      .map((line, i) => [`${f}:${i + 1}`, line.replace(/(^|\s)\/\/.*$/, '')])
      .filter(([, line]) => JAPANESE.test(line) && !line.includes('getLang()')).map(([at, line]) => `${at} ${line.trim()}`));
    expect(found).toEqual([]);
  });
});
