/**
 * lifetime/index.js — コールスタック時系列ビュー（フレームグラフ）
 *
 * X 軸 = humanStep インデックス
 * Y 軸 = 呼び出し深さ（depth 0 が最下段 = グローバル、上に行くほど深い）
 * 各バーに「実引数付き関数名＋その時点の変数」を init() 時に静的描画
 * 縦線 = 現在の humanStep カーソル位置
 */

import { vm, textOf, wrapItems } from '../../utils/value-model.js';
import { BaseView } from '../base-view.js';
import { esc, BUILTIN_NAMES, mergeScopesForDisplay, formatFrameLabel } from '../../utils/format.js';
import { t } from '../../i18n.js';
import { getLanguage } from '../../lang/index.js';

const SVG_NS      = 'http://www.w3.org/2000/svg';
const XHTML       = 'http://www.w3.org/1999/xhtml';
const ROW_H       = 68;
const LABEL_W     = 32;
const MIN_CHART_W = 580;
const CHAR_PX     = 5;   // approximate px per character at 11px monospace (Cascadia Code ~6px, 0.7× scale)
const BAR_PAD     = 14;  // horizontal padding inside a bar
const PAD_T       = 36;
const PAD_B       = 8;

const DEPTH_COLORS = [
  'rgba(76, 155, 232, 0.72)',
  'rgba(232, 107,  76, 0.72)',
  'rgba( 76, 200, 132, 0.72)',
  'rgba(200,  76, 232, 0.72)',
  'rgba(232, 200,  76, 0.72)',
  'rgba( 76, 232, 232, 0.72)',
];
function depthColor(d) { return DEPTH_COLORS[d % DEPTH_COLORS.length]; }

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

/** 値をプレーン文字列に変換（バー内表示用） */
function fmtPlain(v) {
  const m = vm();
  const k = m.kind(v);
  switch (k) {
    case 'none':
    case 'undefined': return m.literal(v);
    case 'native':    return '[native fn]';
    case 'function':  return '[Function]';
    case 'class':     return '[Class]';
    case 'sequence': {
      const all = m.entries(v);
      const elems = all.slice(0, 3).map(([, x]) => fmtPlain(x));
      return wrapItems(v, elems, { more: all.length > 3 ? ', …' : '' });
    }
    case 'mapping':
    case 'object': {
      const entries = m.entries(v);
      const pairs = entries.slice(0, 2).map(([key, x]) => `${key}: ${fmtPlain(x)}`);
      return wrapItems(v, pairs, { more: entries.length > 2 ? ', …' : '' });
    }
  }
  const s = k === 'string' || k === 'bool' || k === 'number' ? m.literal(v) : textOf(v);
  return s.length > 18 ? s.slice(0, 17) + '…' : s;
}

function isJSFunc(v) {
  const k = vm().kind(v);
  return k === 'native' || k === 'function' || k === 'class';
}

/**
 * トレースから深さ別の関数呼び出し区間リストを構築する。
 * 各 humanStep で callStack を参照し、同じ深さで同じ呼び出しが連続する区間を
 * ひとつのセグメントにまとめる（呼び出しはフレームの番号 callId で見分け、なければ関数の名前で見る。台帳 XR-076）。
 */
export function buildFlameSegments(trace, humanSteps) {
  if (!humanSteps.length) return { segments: [], maxDepth: 0 };

  let maxDepth = 0;
  for (const idx of humanSteps) {
    maxDepth = Math.max(maxDepth, trace[idx].callDepth);
  }

  const segments = [];
  const N = humanSteps.length;

  for (let d = 0; d <= maxDepth; d++) {
    let curName  = null;
    let curKey   = null;
    let curStart = 0;

    for (let hi = 0; hi < N; hi++) {
      const ev = trace[humanSteps[hi]];
      const name = d === 0
        ? '(global)'
        : ev.callDepth >= d
          ? (ev.callStack[d - 1]?.name || '(anonymous)')
          : null;
      const key = name === null ? null : d === 0 ? name : (ev.callStack[d - 1]?.callId ?? name);

      if (key !== curKey) {
        if (curName !== null) {
          segments.push({ depth: d, startHi: curStart, endHi: hi - 1, name: curName });
        }
        curName  = name;
        curKey   = key;
        curStart = hi;
      }
    }
    if (curName !== null) {
      segments.push({ depth: d, startHi: curStart, endHi: N - 1, name: curName });
    }
  }

  return { segments, maxDepth };
}

/**
 * 実行の流れ（ゴルーチンなど。GoVisualizer の ADR-008 の 4）があるときの区間：流れごとのレーンに分ける。
 * 行 0 はグローバル、その上に流れの順に、流れごとの深さの段（1..その流れの最大の深さ）。
 * 動いていない流れは、記録の flows の止まっている時点のコールスタックで帯を続け、inactive にする（変数は描かない）
 * @returns {{ segments: object[], rows: number, lanes: { id: number, label: string, base: number, depth: number }[] }}
 */
function buildFlowSegments(trace, humanSteps) {
  const N = humanSteps.length;
  const flowLabel = getLanguage().flowLabel ?? (f => `${f.kind} ${f.id}`);
  const info = new Map();
  for (const si of humanSteps) for (const f of trace[si].flows ?? []) if (!info.has(f.id)) info.set(f.id, f);
  const ids = [...info.keys()].sort((a, b) => a - b);
  const main = ids[0];
  /** hi の時点の流れ f のコールスタックと、動いているか */
  const stackAt = (ev, f) => {
    const running = (ev.flow ?? main) === f;
    if (running) return { stack: ev.callStack, active: true };
    const e = ev.flows?.find(x => x.id === f);
    if (!e || e.state === 'done' || !e.callStack) return { stack: [], active: false };
    return { stack: e.callStack, active: false };
  };
  const maxDepth = new Map(ids.map(id => [id, 0]));
  for (const si of humanSteps) for (const f of ids) maxDepth.set(f, Math.max(maxDepth.get(f), stackAt(trace[si], f).stack.length));
  const lanes = [];
  let base = 1;
  for (const id of ids) {
    const depth = maxDepth.get(id);
    if (!depth) continue;
    lanes.push({ id, label: flowLabel(info.get(id)), base, depth });
    base += depth;
  }
  const segments = [{ depth: 0, row: 0, startHi: 0, endHi: N - 1, name: '(global)', active: true }];
  for (const lane of lanes) {
    for (let d = 1; d <= lane.depth; d++) {
      let cur = null;
      for (let hi = 0; hi < N; hi++) {
        const ev = trace[humanSteps[hi]];
        const { stack, active } = stackAt(ev, lane.id);
        const frame = stack[d - 1];
        const key = frame ? `${frame.callId ?? frame.name}|${active}` : null;
        if (cur && cur.key !== key) { segments.push(cur.seg); cur = null; }
        if (key && !cur) cur = { key, seg: { depth: d, row: lane.base + d - 1, startHi: hi, endHi: hi, name: frame.name || '(anonymous)', active, flow: lane.id, frame } };
        if (cur) cur.seg.endHi = hi;
      }
      if (cur) segments.push(cur.seg);
    }
  }
  return { segments, rows: base, lanes };
}

/**
 * バー 1 本分の HTML コンテンツを構築する。
 * トレースイベント ev（バー末尾の humanStep）から変数スナップショットを取得し、
 * depth に対応するフレームの「実引数付き関数名＋変数一覧」を返す。
 */
function buildBarHTML(seg, ev) {
  // depth d のフレームは displayScopes[N - d]（N = ev.callDepth）
  const N = ev.callDepth;
  const displayIdx = seg.depth === 0 ? N : N - seg.depth;
  const displayScopes = mergeScopesForDisplay(ev.env, ev.callStack, ev.frameEnvs, ev.globalBlockVars);
  const scope = displayIdx >= 0 && displayIdx < displayScopes.length
    ? displayScopes[displayIdx]
    : null;

  if (!scope) {
    return `<div class="lf-bc-name">${esc(seg.name)}</div>`;
  }

  const entries = Object.entries(scope.vars)
    .filter(([k, v]) => !BUILTIN_NAMES.has(k) && !isJSFunc(v));

  let html = `<div class="lf-bc-name">${esc(scope.label)}</div>`;
  if (entries.length) {
    html += '<div class="lf-bc-vars">';
    for (const [vname, val] of entries) {
      html += `<div class="lf-bc-var">` +
        `<span class="lf-bc-vn">${esc(vname)}</span>` +
        `<span class="lf-bc-eq">=</span>` +
        `<span class="lf-bc-vv">${esc(fmtPlain(val))}</span>` +
        `</div>`;
    }
    html += '</div>';
  }
  return html;
}

export class Lifetime extends BaseView {
  #container  = null;
  #svgEl      = null;
  #cursorEl   = null;
  #humanSteps = [];
  #barEls     = [];   // { rectEl, startHi, endHi }[]
  #hiToX      = null;
  #commEls    = [];   // { el, recvHi }[]（チャネルの送信から受信への矢印。台帳 XR-027）

  // ── BaseView ──────────────────────────────────────────────────────────────

  init(container, builder) {
    this.#container  = container;
    this.#humanSteps = builder ? builder.getHumanStepList() : [];
    this.#barEls     = [];
    this.#cursorEl   = null;
    this.#hiToX      = null;

    const trace = builder ? builder.trace : [];
    // 実行の流れ（ゴルーチンなど）があれば、流れごとのレーンに分ける（行 = レーンの中の深さ。流れがなければ行 = 深さ）
    const hasFlows = this.#humanSteps.some(si => trace[si]?.flows);
    const flowSegs = hasFlows ? buildFlowSegments(trace, this.#humanSteps) : null;
    const { segments, maxDepth } = flowSegs
      ? { segments: flowSegs.segments, maxDepth: flowSegs.rows - 1 }
      : buildFlameSegments(trace, this.#humanSteps);
    const rowOf = (seg) => seg.row ?? seg.depth;
    /** 行の左の見出し（流れがあれば、レーンの最初の段に流れの名前） */
    const rowLabel = (r) => {
      const lane = flowSegs?.lanes.find(l => r >= l.base && r < l.base + l.depth);
      if (!lane) return String(r);
      return r === lane.base ? lane.label : String(r - lane.base + 1);
    };
    const LW = hasFlows ? 92 : LABEL_W;
    const N = this.#humanSteps.length;

    if (N === 0 || segments.length === 0) {
      container.innerHTML = `<div class="lf-wrap"><p class="placeholder">${t('view-no-data')}</p></div>`;
      this.#svgEl = null;
      return;
    }

    container.innerHTML = '<div class="lf-wrap"><svg class="lf-svg" xmlns="http://www.w3.org/2000/svg"></svg></div>';
    this.#svgEl = container.querySelector('.lf-svg');

    const MAX_HI = Math.max(1, N - 1);
    const rows   = maxDepth + 1;

    // Compute minimum CHART_W needed so that even the shortest bar can show its label.
    // Each segment needs: barW = (span / MAX_HI) * CHART_W >= approxLabelPx
    // => CHART_W >= approxLabelPx * MAX_HI / span
    let neededW = MIN_CHART_W;
    for (const seg of segments) {
      const span = seg.endHi - seg.startHi + 1;
      const approxChars = Math.max(seg.name.length + 6, 8); // name + "(args)\nn=v" overhead
      const approxLabelPx = approxChars * CHAR_PX + BAR_PAD;
      neededW = Math.max(neededW, Math.ceil(approxLabelPx * MAX_HI / span));
    }
    // Cap at 3× MIN_CHART_W to avoid excessive horizontal scroll
    const CHART_W = Math.min(neededW, MIN_CHART_W * 3);
    const svgW    = LW + CHART_W + 12;
    const svgH    = PAD_T + rows * ROW_H + PAD_B;

    this.#svgEl.setAttribute('width',   svgW);
    this.#svgEl.setAttribute('height',  svgH);
    this.#svgEl.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);

    const hiToX    = (hi) => LW + (hi / MAX_HI) * CHART_W;
    const depthToY = (d)  => PAD_T + (maxDepth - d) * ROW_H;   // d は行（流れがなければ深さ）
    this.#hiToX = hiToX;

    // ── X 軸 ──────────────────────────────────────────────────────────────
    const axisG = svgEl('g', { class: 'lf-axis' });
    axisG.appendChild(svgEl('line', {
      class: 'lf-axis-line',
      x1: LW, y1: PAD_T - 2,
      x2: LW + CHART_W, y2: PAD_T - 2,
    }));
    const tickCount = Math.min(10, MAX_HI);
    for (let t = 0; t <= tickCount; t++) {
      const hi = Math.round((t / tickCount) * MAX_HI);
      const x  = hiToX(hi);
      axisG.appendChild(svgEl('line', {
        class: 'lf-tick',
        x1: x, y1: PAD_T - 2, x2: x, y2: PAD_T + 4,
      }));
      const lbl = svgEl('text', {
        class: 'lf-tick-label',
        x, y: PAD_T - 6, 'text-anchor': 'middle',
      });
      lbl.textContent = hi;
      axisG.appendChild(lbl);
    }
    this.#svgEl.appendChild(axisG);

    // ── 行区切り線と深さラベル ────────────────────────────────────────────
    const rowsG = svgEl('g', { class: 'lf-rows' });
    for (let d = 0; d <= maxDepth; d++) {
      const y = depthToY(d);
      rowsG.appendChild(svgEl('line', {
        class: 'lf-row-sep',
        x1: LW, y1: y, x2: LW + CHART_W, y2: y,
      }));
      const depthLbl = svgEl('text', {
        class: 'lf-depth-label',
        x: LW - 4, y: y + ROW_H * 0.5,
        'text-anchor': 'end',
      });
      depthLbl.textContent = rowLabel(d);
      rowsG.appendChild(depthLbl);
    }
    rowsG.appendChild(svgEl('line', {
      class: 'lf-row-sep',
      x1: LW, y1: depthToY(0) + ROW_H,
      x2: LW + CHART_W, y2: depthToY(0) + ROW_H,
    }));
    this.#svgEl.appendChild(rowsG);

    // ── フレームバー（全て静的に描画） ────────────────────────────────────
    const barsG = svgEl('g', { class: 'lf-bars' });
    for (const seg of segments) {
      const x1   = hiToX(seg.startHi);
      const x2   = seg.endHi >= MAX_HI ? LW + CHART_W : hiToX(seg.endHi + 1);
      const barW = Math.max(2, x2 - x1);
      const y    = depthToY(rowOf(seg));

      // 背景矩形
      const rectEl = svgEl('rect', {
        class: seg.active === false ? 'lf-bar lf-bar--inactive' : 'lf-bar',
        x: x1, y: y + 2,
        width: barW, height: ROW_H - 4,
        rx: 3, fill: depthColor(seg.depth),
      });
      barsG.appendChild(rectEl);
      this.#barEls.push({ rectEl, startHi: seg.startHi, endHi: seg.endHi });

      // コンテンツ（foreignObject 内 HTML）
      // 変数値はバー末尾の humanStep 時点のスナップショットを使用
      const fo = document.createElementNS(SVG_NS, 'foreignObject');
      fo.setAttribute('x',      x1 + 4);
      fo.setAttribute('y',      y + 4);
      fo.setAttribute('width',  Math.max(0, barW - 8));
      fo.setAttribute('height', ROW_H - 8);

      const contentEl = document.createElementNS(XHTML, 'div');
      contentEl.className = 'lf-bc';

      const endEv = trace[this.#humanSteps[seg.endHi]];
      // 動いていない流れの帯は、関数の名前と引数だけ（その流れの変数は、動いている間だけ記録している）
      contentEl.innerHTML = seg.active === false
        ? `<div class="lf-bc-name">${esc(formatFrameLabel(seg.frame))}</div>`
        : buildBarHTML(seg, endEv);

      fo.appendChild(contentEl);
      barsG.appendChild(fo);
    }
    this.#svgEl.appendChild(barsG);

    // ── チャネルの送信から受信への矢印（流れが違うときだけ。TraceEvent の comm。GoVisualizer の ADR-008 の 4・台帳 XR-027） ──
    this.#commEls = [];
    if (flowSegs) {
      const hs = this.#humanSteps;
      /** トレースの位置 → その時点の「人」のステップの番号（それ以前で一番近いもの） */
      const hiOf = (step) => {
        let lo = 0, hi = hs.length - 1, r = 0;
        while (lo <= hi) { const m = (lo + hi) >> 1; if (hs[m] <= step) { r = m; lo = m + 1; } else hi = m - 1; }
        return r;
      };
      /** その流れの、その時点の一番内側の帯の行（なければレーンの最初の行） */
      const rowAt = (flow, h) => {
        let row = -1;
        for (const seg of segments) if (seg.flow === flow && seg.startHi <= h && h <= seg.endHi) row = Math.max(row, rowOf(seg));
        return row >= 0 ? row : flowSegs.lanes.find(l => l.id === flow)?.base ?? null;
      };
      const commsG = svgEl('g', { class: 'lf-comms' });
      for (let i = 0; i < trace.length; i++) {
        const c = trace[i].comm;
        if (!c || c.flow === trace[i].flow) continue;
        const sh = hiOf(c.step), rh = hiOf(i);
        const r1 = rowAt(c.flow, sh), r2 = rowAt(trace[i].flow, rh);
        if (r1 === null || r2 === null) continue;
        const x1 = hiToX(sh), x2 = hiToX(rh);
        const y1 = depthToY(r1) + ROW_H / 2, y2 = depthToY(r2) + ROW_H / 2;
        // 同じ時点（バッファのないチャネルの手渡し）は縦の線になるので、少し曲げて矢じりを見せる
        const bend = Math.max(12, Math.abs(x2 - x1) / 3);
        const el = svgEl('path', {
          class: 'lf-comm', d: `M ${x1},${y1} C ${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`,
          'marker-end': 'url(#lf-comm-arr)', 'data-send': c.step, 'data-recv': i,
        });
        commsG.appendChild(el);
        this.#commEls.push({ el, recvHi: rh });
      }
      if (this.#commEls.length) {
        const defs = svgEl('defs', {});
        const marker = svgEl('marker', { id: 'lf-comm-arr', markerWidth: 8, markerHeight: 8, refX: 6, refY: 3, orient: 'auto' });
        marker.appendChild(svgEl('path', { class: 'lf-comm-marker', d: 'M0,0 L0,6 L8,3 z' }));
        defs.appendChild(marker);
        this.#svgEl.append(defs, commsG);
      }
    }

    // ── カーソル線 ────────────────────────────────────────────────────────
    this.#cursorEl = svgEl('line', {
      class: 'lf-cursor',
      x1: LW, x2: LW,
      y1: PAD_T - 2, y2: depthToY(0) + ROW_H,
    });
    this.#svgEl.appendChild(this.#cursorEl);
  }

  update(state) {
    if (!this.#cursorEl) return;

    let hi = 0;
    const { cursor } = state;
    for (let i = 0; i < this.#humanSteps.length; i++) {
      if (this.#humanSteps[i] <= cursor) hi = i;
      else break;
    }

    // カーソル線を移動
    const x = this.#hiToX(hi);
    this.#cursorEl.setAttribute('x1', x);
    this.#cursorEl.setAttribute('x2', x);

    // カーソルが重なるバーをハイライト
    for (const { rectEl, startHi, endHi } of this.#barEls) {
      rectEl.classList.toggle('lf-bar--active', hi >= startHi && hi <= endHi);
    }
    // まだ受け取っていない矢印は薄く
    for (const { el, recvHi } of this.#commEls) el.classList.toggle('lf-comm--future', recvHi > hi);
  }

  reset() {}

  destroy() {
    if (this.#container) this.#container.innerHTML = '';
    this.#container  = null;
    this.#svgEl      = null;
    this.#cursorEl   = null;
    this.#humanSteps = [];
    this.#barEls     = [];
    this.#hiToX      = null;
    this.#commEls    = [];
  }
}
