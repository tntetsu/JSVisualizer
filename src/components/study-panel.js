/**
 * study-panel.js — 評価実験用 UI（Session Log 配線 + ワンクリックマーカー）
 *
 * 【実験終了後の削除手順】
 *   1. このファイルを削除
 *   2. app.js の `// STUDY:` コメントが付いた import 行を削除
 *   3. index.html の <!-- STUDY MODE --> ～ <!-- /STUDY MODE --> ブロックを削除
 *
 * session-logger.js 本体と step-controller / view-switcher の logStep / logView 呼び出しは
 * セッション非アクティブ時に no-op になるため、残置しても無害。
 */

import { sessionLogger } from '../core/session-logger.js';
import { t } from '../i18n.js';

// ── ワンクリックマーカー定義 ──────────────────────────────────────────────────

/** label は記録に残る名前（表示言語で変えない）。text はボタンの文字 */
const MARKERS = [1, 2, 3].flatMap(n => ['start', 'hint', 'done']
  .map(step => ({ label: `task${n}-${step}`, text: () => `T${n} ${t(`study-${step}`)}` })));

// ── DOM 参照 ───────────────────────────────────────────────────────────────

function $(id) { return document.getElementById(id); }

const logStatusEl   = $('log-status');
const btnLogStart   = $('btn-log-start');
const logMarkerText = $('log-marker-text');
const btnLogMarker  = $('btn-log-marker');
const btnLogJson    = $('btn-log-json');
const btnLogCsv     = $('btn-log-csv');
const markerGridEl  = $('study-marker-grid');

// ── ステータス更新 ─────────────────────────────────────────────────────────

function updateLogUI(count) {
  const active = sessionLogger.isActive;
  logStatusEl.textContent = active
    ? `● Recording (${count} entries)`
    : '● Inactive';
  logStatusEl.classList.toggle('log-status--active', active);
  btnLogStart.textContent = active ? 'New Session' : 'Start Session';
  btnLogJson.disabled = count === 0;
  btnLogCsv.disabled  = count === 0;
  markerGridEl.querySelectorAll('.study-marker-btn').forEach(btn => {
    btn.disabled = !active;
  });
}

sessionLogger.onCountChange(updateLogUI);

// ── イベント配線 ────────────────────────────────────────────────────────────

btnLogStart.addEventListener('click', () => {
  sessionLogger.startSession();
  updateLogUI(0);
});

btnLogMarker.addEventListener('click', () => {
  if (!sessionLogger.isActive) return;
  sessionLogger.logMarker(logMarkerText.value);
  logMarkerText.value = '';
});

logMarkerText.addEventListener('keydown', e => {
  if (e.key === 'Enter') btnLogMarker.click();
});

btnLogJson.addEventListener('click', () => sessionLogger.exportJSON());
btnLogCsv.addEventListener('click',  () => sessionLogger.exportCSV());

// ── ワンクリックマーカーボタン生成 ───────────────────────────────────────────

const markerBtns = MARKERS.map(({ label, text }) => {
  const btn = document.createElement('button');
  btn.className = 'log-btn study-marker-btn';
  btn.disabled  = true;
  btn.addEventListener('click', () => sessionLogger.logMarker(label));
  markerGridEl.appendChild(btn);
  return { btn, text };
});

function applyLang() {
  for (const { btn, text } of markerBtns) btn.textContent = text();
  logMarkerText.placeholder = t('study-marker-ph');
}
applyLang();
document.addEventListener('langchange', applyLang);
