/**
 * heatmap/index.js — 実行頻度ヒートマップ
 *
 * ソースコードを行単位で表示し、各行の背景色を現在の実行回数に応じて変化させる。
 * 右端に時系列ドット（humanStep ごとの実行タイミングを点で表示）を配置する。
 * - 実行済みドット: アクセントカラー（hm-dot--past）
 * - 現在位置ドット: ハイライト（hm-dot--current）
 * - 未実行ドット: 薄いグレー（デフォルト）
 * 実行回数は「現在の回数 / 総回数」形式で表示し、ステップごとに更新する。
 *
 * 連結線: 異なる行に遷移する連続 humanStep のドット間を縦線で接続する。
 * dotA の右端 → dotB の左端 を .hm-lines 上の オーバーレイ SVG に描画する。
 * 幅が変わる（ウインドウ・ペインの大きさ・タブの表示）と、ドットの位置が変わるので描き直す（ResizeObserver）。
 *
 * 回数とドット（2026-12-07、田中さんの決定）：
 * - 回数は「行の実行」の回数（buildLineExecOwners。同じ文の実行に属する humanStep は 1 回）
 * - ドットは、文の実行が、ほかの行の実行（呼び出しの中・await で待つ間）で途切れた後に戻ってきたら、その時刻にも置く
 *   （buildExecRows の行の区切り。実行トレースのビューと同じ）。横軸は時間なので、今の位置のドットはいつも左から右へ進む
 * - 同じ文の実行のドットどうし（始まりと、戻ってきた所）は点線で結ぶ
 *
 * 実行の流れ（ジェネレーター・ゴルーチンなど）があるとき：
 * - 線は流れごとの折れ線（同じ流れの中の続く実行どうしをつなぐ）。色は流れの色（JOIN_FLOWS で 1 本の折れ線にもできる）
 * - 線と点は、実行した所を濃く、まだ実行していない所を薄くする（今の位置まで）
 */

import { BaseView } from '../base-view.js';
import { t }        from '../../i18n.js';
import { esc }      from '../../utils/format.js';
import { buildExecRows, buildLineExecOwners } from '../../utils/line-exec.js';

/** ドット最大表示数（表示幅超過時は先頭を切り捨て） */
const DOT_MAX = 200;

/**
 * 流れがあるとき、線を 1 本の折れ線にするか（true）、流れごとの折れ線にするか（false。GoVisualizer の ADR-008 の 4 の元の形）。
 * 1 本にして区間ごとに流れの色を付ける形を試したが、流れごとの線に戻した（2026-12-07、田中さんの試しと決定）
 */
const JOIN_FLOWS = false;

/** この実行回数以上の行を「異常」として赤表示する */
const ANOMALY_THRESHOLD = 1_000;

/**
 * 連結線でつなぐ組 [hiA, hiB, flow?] を作る（行が変わる、続く 2 つの行の実行）。
 * 流れがなければ（flowOf が null）、すべての実行を 1 本の折れ線にする。流れがあり joinFlows なら、1 本の折れ線で、区間の flow は行き先の流れ。
 * joinFlows でなければ、同じ流れの中の続く実行どうしだけをつなぐ（流れごとの折れ線。GoVisualizer の ADR-008 の 4）
 * @param {number[]} timeline  hi → 行番号（行の実行として数えない hi は 0）
 * @param {(number|null|undefined)[]|null} flowOf  hi → 実行の流れ
 * @param {boolean} joinFlows
 */
export function crossLinePairs(timeline, flowOf, joinFlows) {
  const execs = [];
  for (let t = 0; t < timeline.length; t++) if (timeline[t] > 0) execs.push(t);
  const pairs = [];
  if (flowOf && !joinFlows) {
    const last = new Map();
    for (const b of execs) {
      const f = flowOf[b] ?? 0;
      const a = last.get(f);
      if (a !== undefined && timeline[a] !== timeline[b]) pairs.push([a, b, f]);
      last.set(f, b);
    }
    return pairs;
  }
  for (let k = 0; k + 1 < execs.length; k++) {
    const [a, b] = [execs[k], execs[k + 1]];
    if (timeline[a] !== timeline[b]) pairs.push(flowOf ? [a, b, flowOf[b] ?? 0] : [a, b]);
  }
  return pairs;
}

/**
 * ヒートマップの回数とドットの元（DOM に依らない）。
 * @param {Object[]} trace
 * @param {number[]} humanSteps  ソート済み humanStep の trace インデックス
 * @returns {{
 *   owners: number[],                 hi → 行の実行の代表 hi（buildLineExecOwners）
 *   countTimeline: Map<number, number[]>,  行 → 行の実行の代表 hi（回数）
 *   dotTimeline: Map<number, number[]>,    行 → ドットの hi（行の実行の始まりと、途切れた後に戻ってきた所）
 *   dotLine: number[],                hi → ドットの行（ドットでない hi は 0）
 *   dotOf: number[],                  hi → その時刻に光るドットの hi（どのドットにも属さない hi は -1）
 *   resumePairs: [number, number][],  同じ文の実行の、続くドットの組（点線で結ぶ）
 * }}
 */
export function heatmapModel(trace, humanSteps) {
  const owners = buildLineExecOwners(trace, humanSteps);
  const { rows, hiToRow } = buildExecRows(trace, humanSteps);
  const lineOf = (hi) => trace[humanSteps[hi]]?.loc?.line ?? 0;
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };

  const countTimeline = new Map();
  for (let t = 0; t < owners.length; t++) if (owners[t] === t && lineOf(t) > 0) push(countTimeline, lineOf(t), t);

  const dotTimeline = new Map();
  const dotLine = new Array(humanSteps.length).fill(0);
  const resumePairs = [];
  const lastDotOf = new Map();   // 行の実行の代表 hi → その実行の最後のドット
  for (const row of rows) {
    const d = row[0], line = lineOf(d);
    if (line <= 0) continue;
    dotLine[d] = line;
    push(dotTimeline, line, d);
    const o = owners[d];
    if (lastDotOf.has(o)) resumePairs.push([lastDotOf.get(o), d]);
    lastDotOf.set(o, d);
  }
  const dotOf = hiToRow.map(r => (r >= 0 && dotLine[rows[r][0]] > 0 ? rows[r][0] : -1));
  return { owners, countTimeline, dotTimeline, dotLine, dotOf, resumePairs };
}

export class Heatmap extends BaseView {
  #container      = null;
  #builder        = null;
  #lineEls        = null;
  #dotEls         = null;
  #lineTimeline   = null;  // Map<lineNo, number[]>
  #owners         = null;  // number[] — hi → 行の実行としての代表 hi（buildLineExecOwners）
  #dotOf          = null;  // number[] — hi → その時刻に光るドットの hi（heatmapModel）
  #resumePairs    = null;  // [hiA, hiB][] — 同じ文の実行の、続くドットの組（点線）
  #maxTotal       = 1;
  #crossLinePairs = null;  // [hiA, hiB, flow?][] — 異なる行に遷移する連続 humanStep ペア（流れがあれば同じ流れの中だけ）
  #flowOf         = null;  // (number|undefined)[] — hi → 実行の流れ（ゴルーチン。GoVisualizer の ADR-008）。流れがなければ null
  #currentHi      = -1;    // 今の時刻に光るドットの hi。線と点の濃さの境目
  #resizeObs      = null;  // 幅が変わったら線を描き直す
  #dotMap         = null;  // Map<hi, HTMLElement>
  #overlaySvg     = null;
  #linesEl        = null;

  // ── BaseView ──────────────────────────────────────────────────────────────

  init(container, builder) {
    this.#container = container;
    this.#builder   = builder;

    const source     = builder.source;
    const humanSteps = builder.getHumanStepList();
    const trace      = builder.trace;

    if (!source) {
      container.innerHTML = '<div class="hm-wrap"><p class="hm-empty">Source code unavailable</p></div>';
      return;
    }

    const lines      = source.split('\n');
    const totalSteps = humanSteps.length;
    const model      = heatmapModel(trace, humanSteps);
    this.#owners      = model.owners;
    this.#dotOf       = model.dotOf;
    this.#resumePairs = model.resumePairs;

    // lineNo → 行の実行の代表 hi の配列（回数）
    const lineTimeline = model.countTimeline;
    this.#lineTimeline = lineTimeline;
    const counts       = [...lineTimeline.values()].map(a => a.length);
    this.#maxTotal     = counts.length > 0 ? Math.max(...counts) : 1;

    // 異なる行に遷移する、続くドットの組を事前計算
    const flowOf = humanSteps.map(si => trace[si]?.flow);
    this.#flowOf = flowOf.some(f => f !== undefined) ? flowOf : null;
    this.#crossLinePairs = crossLinePairs(model.dotLine, this.#flowOf, JOIN_FLOWS);

    // ── HTML 構築 ─────────────────────────────────────────────────────────
    let html = '<div class="hm-wrap">';
    html += '<div class="hm-lines">';

    for (let i = 0; i < lines.length; i++) {
      const lineNo     = i + 1;
      const dotIndices = model.dotTimeline.get(lineNo) ?? [];
      const dotsHtml   = this.#buildDots(dotIndices, totalSteps);
      const total      = lineTimeline.get(lineNo)?.length ?? 0;

      html += `<div class="hm-line" data-line="${lineNo}" style="">
        <span class="hm-lineno">${lineNo}</span>
        <span class="hm-src">${esc(lines[i] || '')}</span>
        <span class="hm-meta">
          <span class="hm-count" data-total="${total}"></span>
          <span class="hm-dots">${dotsHtml}</span>
        </span>
      </div>`;
    }

    html += '</div></div>';
    container.innerHTML = html;
    this.#lineEls = container.querySelectorAll('.hm-line');
    this.#dotEls  = [...container.querySelectorAll('.hm-dot')];

    // hi → dotElement マップ（連結線描画用）
    this.#dotMap = new Map();
    for (const el of this.#dotEls) {
      this.#dotMap.set(Number(el.dataset.hi), el);
    }

    // オーバーレイ SVG を .hm-lines 内に追加
    const linesEl = container.querySelector('.hm-lines');
    this.#linesEl = linesEl;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.classList.add('hm-overlay-svg');
    linesEl.appendChild(svg);
    this.#overlaySvg = svg;

    // 連結線を常時表示。幅が変わったら描き直す（ドットの位置は幅の割合なので、幅とともに動く）
    requestAnimationFrame(() => this.#drawConnectLines());
    if (typeof ResizeObserver !== 'undefined') {
      let pending = false;
      this.#resizeObs = new ResizeObserver(() => {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => { pending = false; this.#drawConnectLines(); });
      });
      this.#resizeObs.observe(linesEl);
    }
  }

  update(state) {
    if (!this.#lineEls || !this.#container) return;

    const humanSteps = this.#builder?.getHumanStepList() ?? [];
    const cursor     = state.cursor;

    // cursor に対応する humanStep インデックス（hi）を求める
    let hi = 0;
    for (let i = 0; i < humanSteps.length; i++) {
      if (humanSteps[i] <= cursor) hi = i;
      else break;
    }
    // 今の時刻に光るドット（文の実行が途切れて戻ってきた後なら、戻ってきた所のドット）
    const dot = this.#dotOf?.[hi] ?? -1;
    // 回数は、文の途中の humanStep をその文の実行（代表 hi）として数える
    const owner = this.#owners?.[hi];
    if (owner != null && owner >= 0) hi = owner;

    // ドットのクラスを更新（past / current / future）。線も実行した区間（行き先が今の位置まで）を濃くする
    this.#currentHi = dot;
    for (const el of this.#dotEls) {
      const dotHi = Number(el.dataset.hi);
      el.classList.remove('hm-dot--past', 'hm-dot--current');
      if (dotHi < dot)        el.classList.add('hm-dot--past');
      else if (dotHi === dot) el.classList.add('hm-dot--current');
    }
    for (const ln of this.#overlaySvg?.querySelectorAll('line[data-hi]') ?? []) {
      ln.classList.toggle('hm-vline--past', Number(ln.dataset.hi) <= dot);
    }

    // 各行の背景色とカウントテキストを更新
    const maxTotal = this.#maxTotal;
    for (const el of this.#lineEls) {
      const lineNo     = Number(el.dataset.line);
      const lineHis    = this.#lineTimeline?.get(lineNo) ?? [];
      const totalCount = Number(el.querySelector('.hm-count')?.dataset.total ?? 0);

      // バイナリサーチ: lineHis 内で値 ≤ hi の個数
      let lo = 0, hi2 = lineHis.length;
      while (lo < hi2) {
        const mid = (lo + hi2) >> 1;
        if (lineHis[mid] <= hi) lo = mid + 1;
        else hi2 = mid;
      }
      const currentCount = lo;

      el.classList.remove('hm-line--anomaly');
      if (currentCount === 0) {
        el.style.background = '';
      } else if (currentCount >= ANOMALY_THRESHOLD) {
        el.style.background = 'rgba(200,0,0,0.80)';
        el.classList.add('hm-line--anomaly');
      } else {
        // オレンジグラデーション: 999回をスケール上限として正規化
        const normalMax = Math.max(Math.min(maxTotal, ANOMALY_THRESHOLD - 1), 1);
        const alpha = 0.08 + (currentCount / normalMax) * 0.47;
        el.style.background = `rgba(255,140,0,${alpha.toFixed(3)})`;
      }

      const countEl = el.querySelector('.hm-count');
      if (countEl) {
        countEl.textContent = currentCount > 0 ? t('heatmap-count').replace('{count}', currentCount).replace('{total}', totalCount) : '';
      }
    }

    // アクティブ行をハイライト
    this.#lineEls.forEach(el => el.classList.remove('hm-line--active'));
    const lineNo = state.event?.loc?.line;
    if (lineNo) {
      const lineEl = this.#container.querySelector(`.hm-line[data-line="${lineNo}"]`);
      if (lineEl) {
        lineEl.classList.add('hm-line--active');
        lineEl.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  reset() {
    if (this.#lineEls) {
      this.#lineEls.forEach(el => {
        el.classList.remove('hm-line--active', 'hm-line--anomaly');
        el.style.background = '';
        const countEl = el.querySelector('.hm-count');
        if (countEl) countEl.textContent = '';
      });
    }
    if (this.#dotEls) {
      for (const el of this.#dotEls) {
        el.classList.remove('hm-dot--past', 'hm-dot--current');
      }
    }
  }

  destroy() {
    this.#resizeObs?.disconnect();
    this.#resizeObs      = null;
    this.#currentHi      = -1;
    if (this.#container) this.#container.innerHTML = '';
    this.#container      = null;
    this.#builder        = null;
    this.#lineEls        = null;
    this.#dotEls         = null;
    this.#lineTimeline   = null;
    this.#owners         = null;
    this.#dotOf          = null;
    this.#resumePairs    = null;
    this.#crossLinePairs = null;
    this.#dotMap         = null;
    this.#overlaySvg     = null;
    this.#linesEl        = null;
  }

  // ── 内部ヘルパー ──────────────────────────────────────────────────────────

  /**
   * humanStep インデックスの配列からドットスパンの HTML を生成する。
   * @param {number[]} indices  この行が実行された humanStep インデックスの配列
   * @param {number}   total    総 humanStep 数
   * @returns {string}
   */
  #buildDots(indices, total) {
    if (indices.length === 0) return '';
    const visible = indices.length > DOT_MAX ? indices.slice(-DOT_MAX) : indices;
    const denom   = Math.max(total - 1, 1);
    return visible.map(hi =>
      `<span class="hm-dot${this.#flowOf ? ` hm-dot--flow${(this.#flowOf[hi] ?? 0) % 6}` : ''}"${this.#flowOf ? ` data-flow="${this.#flowOf[hi] ?? 0}"` : ''} data-hi="${hi}" style="left:${(hi / denom) * 100}%"></span>`
    ).join('');
  }

  /**
   * 異なる行に遷移する連続 humanStep ペアをオーバーレイ SVG に縦線として描画する。
   * dotA の右端 (x1, y1) → dotB の左端 (x2, y2) を .hm-lines のコンテンツ座標で表す。
   */
  #drawConnectLines() {
    const svg     = this.#overlaySvg;
    const linesEl = this.#linesEl;
    if (!svg || !linesEl || !this.#crossLinePairs) return;

    this.#clearConnectLines();

    const linesRect = linesEl.getBoundingClientRect();
    const scrollTop = linesEl.scrollTop;
    const totalH    = linesEl.scrollHeight;
    const totalW    = linesRect.width;

    svg.setAttribute('width',   totalW.toFixed(0));
    svg.setAttribute('height',  totalH);
    svg.setAttribute('viewBox', `0 0 ${totalW.toFixed(0)} ${totalH}`);
    svg.style.display = 'block';

    const draw = (hiA, hiB, flow, resume) => {
      const dotA = this.#dotMap.get(hiA);
      const dotB = this.#dotMap.get(hiB);
      if (!dotA || !dotB) return;

      const rA = dotA.getBoundingClientRect();
      const rB = dotB.getBoundingClientRect();

      // コンテンツ座標 = ビューポート座標 - linesRect.top + scrollTop
      const x1 = rA.right  - linesRect.left;
      const y1 = rA.top + rA.height / 2 - linesRect.top + scrollTop;
      const x2 = rB.left   - linesRect.left;
      const y2 = rB.top + rB.height / 2 - linesRect.top + scrollTop;

      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', x1.toFixed(1));
      line.setAttribute('y1', y1.toFixed(1));
      line.setAttribute('x2', x2.toFixed(1));
      line.setAttribute('y2', y2.toFixed(1));
      line.setAttribute('class', resume ? 'hm-vline hm-vline--resume' : 'hm-vline');
      // 実行した区間（行き先が今の位置まで）は濃く、まだの区間は薄く（update() も付け直す）
      line.dataset.hi = String(hiB);
      if (hiB <= this.#currentHi) line.classList.add('hm-vline--past');
      if (flow !== undefined) {
        // 流れごとの色（6 色を順に使う）
        line.dataset.flow = String(flow);
        line.classList.add(`hm-vline--flow${flow % 6}`);
      }
      svg.appendChild(line);
    };
    for (const [hiA, hiB, flow] of this.#crossLinePairs) draw(hiA, hiB, flow, false);
    // 同じ文の実行の、始まりと戻ってきた所のドットを点線で結ぶ
    for (const [hiA, hiB] of this.#resumePairs ?? []) draw(hiA, hiB, this.#flowOf ? (this.#flowOf[hiB] ?? 0) : undefined, true);
  }

  #clearConnectLines() {
    const svg = this.#overlaySvg;
    if (!svg) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    svg.style.display = 'none';
  }
}
