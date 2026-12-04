/**
 * tree-walk.js — 呼び出しツリーを、JS のスタックを使わずにたどる（台帳 XR-021・XR-030。JSInterpreter の ADR-019）
 *
 * 呼び出しツリーの深さは、評価する言語の再帰の深さと同じ（3,000 段など）。再帰する関数でたどると JS のスタックを使い切るので
 * （ブラウザによってはもっと浅く）、明示的なスタック（配列）でたどる。たどる順は、再帰で書いたときと同じ
 * （子は children の並びの順）。ノードは { children: Node[] } を持つ物。
 */

/**
 * 行きがけ順（親を見てから子）。fn(node, depth, parent)
 * @param {object[]} roots
 * @param {(node: object, depth: number, parent: object|null) => void} fn
 */
export function walkPre(roots, fn) {
  const stack = [];
  for (let i = roots.length - 1; i >= 0; i--) stack.push({ node: roots[i], depth: 0, parent: null });
  while (stack.length) {
    const { node, depth, parent } = stack.pop();
    fn(node, depth, parent);
    const ch = node.children;
    for (let i = ch.length - 1; i >= 0; i--) stack.push({ node: ch[i], depth: depth + 1, parent: node });
  }
}

/**
 * 帰りがけ順（子をすべて見てから親）。fn(node)
 * @param {object[]} roots
 * @param {(node: object) => void} fn
 */
export function walkPost(roots, fn) {
  const stack = [];
  for (let i = roots.length - 1; i >= 0; i--) stack.push({ node: roots[i], open: false });
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.open) { stack.pop(); fn(top.node); continue; }
    top.open = true;
    const ch = top.node.children;
    for (let i = ch.length - 1; i >= 0; i--) stack.push({ node: ch[i], open: false });
  }
}
