/**
 * language-hooks.test.js — 言語プロファイルの省略できる項目 varType・globalScope（ADR-055 追記：Java）
 *
 * JS のプロファイルは持たないので、ビューの HTML は変わらない（空文字列・既定の見出し）。
 */
import { describe, test, expect, afterEach } from '@jest/globals';
import { setLanguage, getLanguage } from '../../src/lang/index.js';
import { varTypeHtml, globalScopeOptions } from '../../src/utils/value-model.js';
import { mergeScopesForDisplay } from '../../src/utils/format.js';

const JS = getLanguage();
afterEach(() => setLanguage(JS));

describe('varTypeHtml', () => {
  const frame = { name: 'main', varTypes: { x: 'int' } };

  test('JS（varType なし）は空文字列', () => {
    expect(varTypeHtml('x', frame)).toBe('');
  });

  test('varType が型を返すと、変数名の前に置く要素を作る（HTML はエスケープ）', () => {
    setLanguage({ ...JS, varType: (name, f) => f?.varTypes?.[name] ?? null });
    expect(varTypeHtml('x', frame)).toBe('<span class="var-type">int</span> ');
    expect(varTypeHtml('y', frame)).toBe('');
    setLanguage({ ...JS, varType: () => 'List<int>' });
    expect(varTypeHtml('x', frame, [], 'mv-var-type')).toBe('<span class="mv-var-type">List&lt;int&gt;</span> ');
  });
});

describe('globalScopeOptions', () => {
  test('JS は空（見出しは従来どおり、空でも出す）', () => {
    expect(globalScopeOptions()).toEqual({});
  });
  test('プロファイルの globalScope を返す', () => {
    setLanguage({ ...JS, globalScope: { label: 'static', hideEmpty: true } });
    expect(globalScopeOptions()).toEqual({ label: 'static', hideEmpty: true });
  });
});

describe('mergeScopesForDisplay が各スコープのフレームを持つ', () => {
  test('最も内側・外側のフレームと、グローバル（frame は null）', () => {
    const cs = [{ name: 'main' }, { name: 'f' }];
    const d = mergeScopesForDisplay([{ k: 1 }, { g: 0 }], cs, [{ a: 1 }], {});
    expect(d.map(s => [s.label, s.frame?.name ?? null])).toEqual([['f()', 'f'], ['main()', 'main'], ['global', null]]);
    expect(d.every(s => s.callStack === cs)).toBe(true);
  });
});

// ── C のメモリの見せ方（valueModel の省略できる pointer・inFrame・embedded・stale。ADR-056） ──
import { buildHeap } from '../../src/views/memory-view/index.js';
import { buildGraph } from '../../src/views/object-graph/index.js';

/** C のような値の見せ方：{ ptr: 箱, key } をポインタ（1 つの値）、{ box: [...] } を箱とする */
function cLikeProfile() {
  const isBox = (v) => v?.box !== undefined;
  const isPtr = (v) => v?.ptr !== undefined;
  return {
    ...JS,
    valueModel: {
      ...JS.valueModel,
      kind: (v) => (isBox(v) ? 'sequence' : isPtr(v) ? 'string' : JS.valueModel.kind(v)),
      literal: (v) => (isPtr(v) ? `&a[${v.key}]` : JS.valueModel.literal(v)),
      entries: (v) => (isBox(v) ? v.box.map((x, i) => [i, x]) : JS.valueModel.entries(v)),
      length: (v) => (isBox(v) ? v.box.length : JS.valueModel.length(v)),
      label: (v) => (isBox(v) ? `int [${v.box.length}]` : JS.valueModel.label(v)),
      pointer: (v) => (isPtr(v) ? { target: v.ptr, key: v.key } : null),
      inFrame: (v) => isBox(v) && !!v.stack,
      embedded: (v) => isBox(v),
      stale: (v) => !!v?.freed,
    },
  };
}

describe('C のメモリの見せ方（pointer・inFrame・embedded・stale）', () => {
  test('JS のプロファイルは持たない（ビューは従来どおり）', () => {
    expect(JS.valueModel.pointer).toBeUndefined();
    expect(JS.valueModel.inFrame).toBeUndefined();
  });

  test('メモリのビュー：ポインタが指す箱もヒープに載せる（ポインタ自身は箱にしない）', () => {
    setLanguage(cLikeProfile());
    const heapBox = { box: [1, 2] };
    const { heap, refMap } = buildHeap([{ p: { ptr: heapBox, key: 1 }, n: 3 }]);
    expect(heap.map(h => h.label)).toEqual(['int [2]']);
    expect(refMap.get(heapBox)).toBe(0);
  });

  test('メモリのビュー：箱の中のポインタが指す箱も載せる（連結リスト）', () => {
    setLanguage(cLikeProfile());
    const b = { box: [9] };
    const a = { box: [{ ptr: b, key: 0 }] };
    const { heap } = buildHeap([{ p: { ptr: a, key: 0 } }]);
    expect(heap).toHaveLength(2);
    expect(heap[0].entries[0].heapId).toBeNull();   // ポインタはマスの値（箱の子ではない）
  });

  test('メモリのビュー：heapOrder を持つ言語は、箱を鍵の順に並べて番号を振り直す（C：確保した順。ADR-056 の追記）', () => {
    // 連結リスト：変数 cur が最後のノードを指していて、見つけた順は c → a → b になる
    const c = { box: [3], serial: 30 };
    const b = { box: [2, { ptr: c, key: 0 }], serial: 20 };
    const a = { box: [1, { ptr: b, key: 0 }], serial: 10 };
    const scopes = [{ cur: { ptr: c, key: 0 } }, { head: { ptr: a, key: 0 } }];
    setLanguage(cLikeProfile());
    expect(buildHeap(scopes).heap.map(h => h.ref)).toEqual([c, a, b]);   // 持たなければ、見つけた順のまま
    const p = cLikeProfile();
    setLanguage({ ...p, valueModel: { ...p.valueModel, heapOrder: (v) => v.serial ?? null } });
    const { heap, refMap } = buildHeap(scopes);
    expect(heap.map(h => h.ref)).toEqual([a, b, c]);
    expect(heap.map(h => h.id)).toEqual([0, 1, 2]);
    expect([a, b, c].map(x => refMap.get(x))).toEqual([0, 1, 2]);
  });

  test('メモリのビュー：heapOrder の鍵のない箱は、鍵のある箱のあとに見つけた順で置き、中の箱の番号も振り直す', () => {
    const inner = { box: [7] };
    const outer = { box: [inner], serial: 5 };
    const loose = { box: [8] };
    const p = cLikeProfile();
    setLanguage({ ...p, valueModel: { ...p.valueModel, heapOrder: (v) => v.serial ?? null, embedded: () => false } });
    const { heap, refMap } = buildHeap([{ x: { ptr: loose, key: 0 } }, { y: { ptr: outer, key: 0 } }]);
    expect(heap.map(h => h.ref)).toEqual([outer, loose, inner]);
    expect(heap[0].entries[0].heapId).toBe(refMap.get(inner));
    expect(refMap.get(inner)).toBe(2);
  });

  test('オブジェクトのビュー：ポインタを、指す箱への辺にする', () => {
    setLanguage(cLikeProfile());
    const b = { box: [9] };
    const a = { box: [{ ptr: b, key: 0 }] };
    const g = buildGraph({ p: { ptr: a, key: 0 } }, [{ p: { ptr: a, key: 0 } }]);
    expect(g.rootVars).toEqual([expect.objectContaining({ name: 'p', type: 'ref', nodeId: '0' })]);
    expect(g.edges.map(e => [e.from, e.to, e.label])).toEqual([['0', '1', '0']]);
    expect(g.nodes[0].rows[0].displayVal).toBe('&a[0]');
  });
});

// ── 配列のビューの C の見せ方（valueModel の省略できる arrayView・sameArray。ADR-057） ──
import { arrayVarNamesIn, detectPointerVars, resolveArray, renderArrayGrid } from '../../src/utils/array-grid.js';

/**
 * C のような値の見せ方：{ at: [箱, 番号] } をポインタとし、箱（配列）は id で同じかを比べる
 * （C はトレースの時点ごとに値を複製するので、同じ箱が別の JS の配列になる）
 */
function cArrayProfile() {
  return {
    ...JS,
    valueModel: {
      ...JS.valueModel,
      kind: (v) => (v?.at || v?.ch ? 'string' : JS.valueModel.kind(v)),
      literal: (v) => (v?.at ? `&a[${v.at[1]}]` : v?.ch ? `'${v.ch}'` : JS.valueModel.literal(v)),
      arrayView: (v) => (v?.at ? { array: v.at[0], index: v.at[1] } : null),
      sameArray: (a, b) => a?.id !== undefined && a.id === b?.id,
    },
  };
}
const box = (id, ...xs) => Object.assign([...xs], { id });

describe('配列のビュー：配列の中を指すポインタ（arrayView・sameArray。ADR-057）', () => {
  test('JS のプロファイルは持たない（値が配列の変数だけ。従来どおり）', () => {
    const arr = [3, 1];
    const envs = [new Map([['arr', arr], ['p', { at: [arr, 0] }], ['i', 0]])];
    expect([...arrayVarNamesIn(envs)]).toEqual(['arr']);
    expect(resolveArray({ at: [arr, 0] })).toBeUndefined();
    expect([...detectPointerVars(envs[0], arr, new Set(['i']), new Set(['arr']))]).toEqual([['i', 0]]);
  });

  test('いつも先頭を指す変数は配列として描く。途中を指したことのある変数は印にする', () => {
    setLanguage(cArrayProfile());
    const a1 = box(7, 10, 20, 30), a2 = box(7, 10, 20, 99);   // 同じ箱（id 7）の 2 つの時点の複製
    const envs = [
      new Map([['a', { at: [a1, 0] }], ['p', { at: [a1, 0] }]]),
      new Map([['a', { at: [a2, 0] }], ['p', { at: [a2, 2] }]]),
    ];
    const names = arrayVarNamesIn(envs);
    expect([...names]).toEqual(['a']);
    expect(resolveArray(envs[1].get('a'))).toBe(a2);
    // p は、別の時点の複製の箱でも、同じ箱（id）なら印になる。添字に使われていなくてもよい
    expect([...detectPointerVars(envs[1], a1, new Set(), names)]).toEqual([['p', 2]]);
    // 別の箱を指すポインタは印にしない
    expect(detectPointerVars(new Map([['q', { at: [box(8, 1, 2, 3), 1] }]]), a1, new Set(), names).size).toBe(0);
  });

  test('マス目：文字列でない 1 つの値（C の char）は言語の書き方で書く', () => {
    setLanguage(cArrayProfile());
    const html = renderArrayGrid({ arrName: 's', arr: [{ ch: 'c' }, 'x'], cellPx: 40 });
    expect(html).toMatch(/>('|&#39;)c('|&#39;)</);
    expect(html).toContain('>x<');
  });
});
