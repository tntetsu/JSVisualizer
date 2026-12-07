/**
 * state-view/index.js — コールスタックビュー
 *
 * Call Stack カード1枚をスクロール可能な縦並びで表示する。
 * 先頭に常時「Global」疑似フレームを表示し、コールスタックの深さに関わらず
 * グローバルスコープの変数を可視化する（callStack が空でも変数が見えるように）。
 * Console は常時表示パネル（app-main 外の #console-panel）に移動済み。
 */

import { varTypeHtml, globalScopeOptions } from '../../utils/value-model.js';
import { BaseView }                                            from '../base-view.js';
import { esc, formatValue, BUILTIN_NAMES, mergeScopesForDisplay, formatFrameLabel } from '../../utils/format.js';
import { getLanguage }                                         from '../../lang/index.js';
import { t }                                                   from '../../i18n.js';

export class CallStackView extends BaseView {
  /** @type {HTMLElement|null} */
  #container       = null;
  #callstackEl     = null;
  /** @type {import('../../core/debugger-adapter.js').AppState|null} */
  #lastState       = null;
  /** 「この流れだけ進む」で選んだ流れの番号（null は選んでいない） */
  #followId        = null;

  // ── BaseView ──────────────────────────────────────────────────────────────

  /**
   * @param {HTMLElement} container
   * @param {*}           _builder  不使用（BaseView インターフェース準拠）
   */
  init(container, _builder) {
    this.#container = container;
    container.innerHTML = `
      <div class="sv-scroll">
        <div class="debug-card">
          <div class="card-header">Call Stack</div>
          <div class="sv-callstack callstack">
            <p class="placeholder">—</p>
          </div>
        </div>

      </div>`;

    this.#callstackEl = container.querySelector('.sv-callstack');
    // 「この流れだけ進む」：選んだら StepController に知らせる（app.js が受ける）
    this.#callstackEl.addEventListener('change', (e) => {
      if (!e.target.classList?.contains('scv-follow-input')) return;
      this.#followId = e.target.checked ? Number(e.target.dataset.flow) : null;
      document.dispatchEvent(new CustomEvent('flow-follow', { detail: this.#followId }));
    });
    document.addEventListener('flow-follow-reset', () => { this.#followId = null; });
  }

  /** @param {import('../../core/debugger-adapter.js').AppState} state */
  update(state) {
    this.#lastState = state;
    this.#renderCallStack(state);
  }

  reset() {
    this.#lastState = null;
    if (!this.#container) return;
    this.#callstackEl.innerHTML = '<p class="placeholder">—</p>';
  }

  destroy() {
    if (this.#container) this.#container.innerHTML = '';
    this.#container       = null;
    this.#callstackEl     = null;
    this.#lastState       = null;
  }

  // ── 内部レンダリング ──────────────────────────────────────────────────────

  #renderFrame(label, vars, changed, { active = false, frame = null, callStack = [], raceVars = new Set() } = {}) {
    const entries = Object.entries(vars).filter(([k]) => !BUILTIN_NAMES.has(k));
    let html = `<div class="scv-frame${active ? ' scv-frame--active' : ''}">
      <div class="scv-frame-header">
        <span class="scv-frame-name">${esc(label)}</span>
      </div>
      <div class="scv-vars">`;
    if (!entries.length) {
      html += '<span class="scv-empty">(no variables)</span>';
    } else {
      for (const [name, val] of entries) {
        const flash = changed.has(name) ? ' var-row--changed' : '';
        const race = raceVars.has(name);
        html += `<div class="var-row${flash}${race ? ' var-row--race' : ''}"${race ? ` title="${esc(t('race-var'))}"` : ''}>
          <span class="var-name">${race ? '<span class="race-mark">⚠</span>' : ''}${varTypeHtml(name, frame, callStack)}${esc(name)}</span>
          <span class="var-eq">=</span>
          ${formatValue(val)}
        </div>`;
      }
    }
    html += '</div></div>';
    return html;
  }

  #renderCallStack(state) {
    const { scopes, callStack, changedVars } = state;
    if (!scopes || scopes.length === 0) {
      this.#callstackEl.innerHTML = '<p class="placeholder">—</p>';
      return;
    }
    const changed = new Set(changedVars);
    const displayScopes = mergeScopesForDisplay(scopes, callStack, state.frameEnvs, state.globalBlockVars);

    // Global フレームは mergeScopesForDisplay() が返す順序（関数呼び出し中は末尾）に
    // 関わらず、このビューでは常に先頭に表示する（callStack が空でも変数を可視化するため）
    const globalIdx = displayScopes.findIndex(s => s.label === 'global');
    if (globalIdx > 0) {
      const [g] = displayScopes.splice(globalIdx, 1);
      displayScopes.unshift(g);
    }

    let html = '';
    const g = globalScopeOptions();
    // next() でつながっているジェネレーター（GoVisualizer の ADR-010 の 2）：callStack の base から上がジェネレーターのフレーム。
    // 呼んだ側の一番上のフレームの前に、つなぎ目の線を引く
    const running = state.flows?.find(f => f.id === state.flow);
    const joinAt = running?.joinedTo && running.base > 0 ? callStack?.[running.base - 1] : null;
    for (const { label, vars, isInnermost, frame, callStack: cs } of displayScopes) {
      if (label === 'global' && g.hideEmpty && Object.keys(vars).filter(k => !BUILTIN_NAMES.has(k)).length === 0) continue;
      if (joinAt && frame === joinAt) html += this.#renderJoin(state, running);
      const displayLabel = label === 'global' ? (g.label ?? 'Global') : label;
      html += this.#renderFrame(displayLabel, vars, changed, { active: isInnermost, frame, callStack: cs, raceVars: new Set(state.raceVars ?? []) });
    }
    const flows = this.#renderFlows(state);
    this.#callstackEl.innerHTML = this.#renderRaces(state) + flows.running + (html || '<p class="placeholder">—</p>') + flows.others;
  }

  /** ジェネレーターと、next() を呼んだ流れのつなぎ目 */
  #renderJoin(state, running) {
    const label = getLanguage().flowLabel ?? (f => `${f.kind} ${f.id}`);
    const caller = state.flows.find(f => f.id === running.joinedTo);
    const who = caller ? (label(caller) === caller.name ? caller.name : `${label(caller)} · ${caller.name}`) : '';
    return `<div class="scv-flow-join" title="${esc(t('flow-join-title'))}">▲ next() — ${esc(t('flow-join'))}${who ? ` · ${esc(who)}` : ''}</div>`;
  }

  /** このイベントで見つかったデータ競合の候補（GoVisualizer の ADR-009 の 3）：どの行とどの行がぶつかったか */
  #renderRaces(state) {
    if (!state.races?.length) return '';
    const label = getLanguage().flowLabel ?? (f => `${f.kind} ${f.id}`);
    const who = (id) => esc(label(state.flows?.find(f => f.id === id) ?? { kind: 'flow', id }));
    const kind = (w) => esc(t(w ? 'race-write' : 'race-read'));
    return state.races.map(r => `<div class="scv-race">⚠ ${esc(t('race-found'))}: <b>${esc(r.name)}</b> — `
      + `${kind(r.write)} line ${r.line} (${who(r.flow)}) ↔ ${esc(t('race-prev'))}${kind(r.prev.write)} line ${r.prev.line} (${who(r.prev.flow)})</div>`).join('');
  }

  /**
   * 実行の流れ（ゴルーチンなど）が 2 つ以上あるとき（GoVisualizer の ADR-008）：フレームは動いている流れのもので、その上に
   * 動いている流れの見出し。ほかの流れは、状態・止まっている行・コールスタック（関数の名前）を畳んだカードで下に並べる。
   * 流れがなければ何も足さない
   */
  #renderFlows(state) {
    const { flows, flow } = state;
    if (!flows || flows.length < 2) return { running: '', others: '' };
    const label = getLanguage().flowLabel ?? (f => `${f.kind} ${f.id}`);
    const running = flows.find(f => f.id === flow);
    const checked = this.#followId === running.id ? ' checked' : '';
    const following = this.#followId !== null && this.#followId !== running.id
      ? ` <span class="scv-frame-badge">${esc(t('flow-follow'))}: ${esc(label(flows.find(f => f.id === this.#followId) ?? { kind: '', id: this.#followId }))}</span>` : '';
    // 見出しと名前が同じ（JS の流れの見出しは名前そのもの）なら、名前を重ねない
    const title = (f) => (label(f) === f.name ? esc(f.name) : `${esc(label(f))} · ${esc(f.name)}`);
    const runningHtml = `<div class="scv-flow-running">${title(running)} · running
      <label class="scv-follow" title="${esc(t('flow-follow-title'))}"><input type="checkbox" class="scv-follow-input" data-flow="${running.id}"${checked}> ${esc(t('flow-follow'))}</label>${following}</div>`;
    let html = '<div class="scv-flows">';
    for (const f of flows) {
      // 動いている流れと、それが next() でつながっている呼んだ側の流れ（フレームはつなげて上に描いた）
      if (f.id === flow || f.id === running.joinedTo) continue;
      const st = f.state === 'waiting' && f.wait ? `waiting: ${f.wait}` : f.state;
      // 終わった時点で止まったままの流れ（リーク）。途中まで使って捨てるのがふつうの言語のジェネレーターは除く
      // （言語プロファイルの generatorFlows.leak が false。Python。台帳 XR-031）。言語プロファイルの flowEnd があれば、それが決める
      // （'waiting' は「待ったまま終わった」。JS の await で決まらなかった async 関数。JSInterpreter の ADR-106 の決定 12）
      const end = !state.done || f.state === 'done' ? null
        : getLanguage().flowEnd ? getLanguage().flowEnd(f)
        : (f.kind === 'generator' && getLanguage().generatorFlows?.leak === false ? null : 'leak');
      const leaked = end === 'leak';
      const endedWaiting = end === 'waiting';
      const badge = leaked ? `${t('flow-leak')} · ${st}` : endedWaiting ? `${t('flow-ended-waiting')} · ${st}` : st;
      const where = f.loc && f.state !== 'done' ? ` · line ${f.loc.line}` : '';
      const frames = (f.callStack ?? []).slice().reverse().map(fr => `<div class="scv-flow-frame">${esc(formatFrameLabel(fr))}</div>`).join('');
      html += `<div class="scv-frame scv-flow scv-flow--${esc(f.state)}${leaked ? ' scv-flow--leak' : ''}${endedWaiting ? ' scv-flow--ended-waiting' : ''}">
        <div class="scv-frame-header">
          <span class="scv-frame-name">${title(f)}</span>
          <span class="scv-frame-badge">${esc(badge)}${esc(where)}</span>
        </div>
        ${frames ? `<div class="scv-vars">${frames}</div>` : ''}
      </div>`;
    }
    return { running: runningHtml, others: html + '</div>' };
  }

}
