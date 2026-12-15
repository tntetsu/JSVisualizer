/**
 * lang/javascript.js — JS の言語プロファイル（JSVisualizer の既定）
 *
 * エンジンは JSInterpreter の作業ブランチ feature/js-lezer の新しいエンジン（src/engine/。`npm run build:interp` がまとめる。
 * JSInterpreter の Phase 5・ADR-106）。値はホストの JS の値そのもので、値の見分けはエンジンの describeValue・flowOf だけを通す
 * （エンジンの中に手を入れない。利用者のコード（ゲッターなど）を動かさない）。
 * エラーは、日本語は初学者向けの説明（messageJa）、英語は本物の Node と同じ文面。
 */
import { javascript } from '@codemirror/lang-javascript';
import { JSDebugger as EngineDebugger, ExecutionError, describeValue, flowOf } from '../../web/interpreter.bundle.js';
import { localizeErrorMessage } from '../utils/error-message.js';
import { NO_VALUE, flowRef } from '../utils/box-cells.js';
import { t } from '../i18n.js';
import { SAMPLES, SAMPLE_GROUPS } from './javascript-samples.js';

/** describeValue の type → ビューの種類（ValueModel.kind） */
const KIND = {
  tdz: 'tdz', undefined: 'undefined', null: 'none', boolean: 'bool', number: 'number', bigint: 'number', string: 'string',
  symbol: 'other', class: 'class', generator: 'other', accessor: 'other', date: 'other', regexp: 'other', error: 'other',
  array: 'sequence', set: 'sequence', map: 'mapping', promise: 'object', object: 'object',
};

/** Map の鍵の書き方（スカラーは書き方そのもの、ほかは短い見出し） */
function keyText(k) {
  const m = javascriptValueModel;
  const kind = m.kind(k);
  if (kind === 'object' || kind === 'sequence' || kind === 'mapping') return `${m.shortLabel(k)}{…}`;
  if (kind === 'function' || kind === 'class' || kind === 'native') return `ƒ ${describeValue(k).name || '(anonymous)'}`;
  return kind === 'other' ? m.otherText(k) : m.literal(k);
}

/** インスタンスのクラスの名前（ふつうのオブジェクト・null プロトタイプは null） */
const instanceName = (d) => (d.className && d.className !== 'Object' ? d.className : null);

/**
 * JS の値の見せ方（ビューは utils/value-model.js の vm() 経由で使う）。
 * 今の JS 版（master）から見た違いは、JSInterpreter の違いの一覧（docs/differences.md）に D-番号で載せる（Phase 5 の B）
 * @type {import('./index.js').ValueModel}
 */
const javascriptValueModel = {
  kind(v) {
    // 宣言前の let・const（TDZ）は、今の JS 版・utils/format.js の isTDZ と同じく説明で見分ける（バンドルの作り方に依らない）
    if (typeof v === 'symbol' && v.description === 'TDZ') return 'tdz';
    const d = describeValue(v);
    if (d.type === 'function') return d.user ? 'function' : 'native';
    return KIND[d.type] ?? 'other';
  },
  numberValue(v) {
    return Number(v);
  },
  literal(v) {
    if (v === undefined) return 'undefined';
    if (v === null) return 'null';
    if (typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'bigint') return `${v}n`;
    return String(v);
  },
  entries(v) {
    const d = describeValue(v);
    switch (d.type) {
      case 'array':   return Array.from({ length: v.length }, (_, i) => [i, v[i]]);
      case 'set':     return d.values.map((x, i) => [i, x]);
      case 'map':     return d.entries.map(([k, x]) => [keyText(k), x]);
      case 'promise': return d.state === 'pending' ? [] : [[`<${d.state}>`, d.value]];
      default:        return Object.entries(v);
    }
  },
  length(v) {
    const d = describeValue(v);
    switch (d.type) {
      case 'array':   return v.length;
      case 'set':     return d.values.length;
      case 'map':     return d.entries.length;
      case 'promise': return d.state === 'pending' ? 0 : 1;
      default:        return Object.keys(v).length;
    }
  },
  label(v) {
    const d = describeValue(v);
    switch (d.type) {
      case 'array':   return `Array[${v.length}]`;
      case 'set':     return `${d.className ?? 'Set'}[${d.values.length}]`;
      case 'map':     return `${d.className ?? 'Map'}[${d.entries.length}]`;
      case 'promise': return 'Promise';
      default:        return instanceName(d) ?? 'Object';
    }
  },
  shortLabel(v) {
    const d = describeValue(v);
    switch (d.type) {
      case 'array':   return 'Array';
      case 'set':     return d.className ?? 'Set';
      case 'map':     return d.className ?? 'Map';
      case 'promise': return 'Promise';
      default:        return instanceName(d) ?? 'Obj';
    }
  },
  brackets(v) {
    const d = describeValue(v);
    switch (d.type) {
      case 'array':   return ['[', ']'];
      case 'set':     return [`${d.className ?? 'Set'}(${d.values.length}) {`, '}'];
      case 'map':     return [`${d.className ?? 'Map'}(${d.entries.length}) {`, '}'];
      case 'promise': return ['Promise {', '}'];
      default: {
        const name = instanceName(d);
        return name ? [`${name} {`, '}'] : ['{', '}'];   // 本物の console.log と同じく P { x: 1 }
      }
    }
  },
  /** 決まっていない Promise は中身の代わりに <pending>（本物の console.log と同じ） */
  emptyText(v) {
    const d = describeValue(v);
    return d.type === 'promise' && d.state === 'pending' ? 'Promise { <pending> }' : null;
  },
  /** 種類が other の値の書き方（本物の console.log に合わせる。utils/value-model.js の textOf） */
  otherText(v) {
    const d = describeValue(v);
    switch (d.type) {
      case 'generator': return d.async ? 'Object [AsyncGenerator] {}' : 'Object [Generator] {}';
      case 'accessor':  return d.get && d.set ? '[Getter/Setter]' : d.get ? '[Getter]' : '[Setter]';
      case 'date':      return Number.isNaN(d.time) ? 'Invalid Date' : new Date(d.time).toISOString();
      case 'regexp':    return d.text;
      case 'error':     return d.message ? `${d.className ?? 'Error'}: ${d.message}` : d.className ?? 'Error';
      default:          return String(v);
    }
  },
  /**
   * メモリのビューの箱のマス：Promise は本物の console.log に合わせて、決まっていなければ鍵だけの <pending>、決まっていれば <fulfilled>・<rejected> と値。
   * async 関数が返した決まっていない Promise には、それを決める流れ（止まっている async 関数の箱）への矢印のマス（JSInterpreter の ADR-106 の決定 9）
   */
  boxCells(v) {
    const d = describeValue(v);
    if (d.type !== 'promise') return null;
    if (d.state !== 'pending') return [[`<${d.state}>`, d.value]];
    return d.flow === null ? [['<pending>', NO_VALUE]] : [['<pending>', NO_VALUE], [t('memoryview-settled-by'), flowRef(d.flow)]];
  },
  /** ジェネレーター・async ジェネレーターの実行の流れの番号（メモリのビューの止まっている流れの箱。JSInterpreter の ADR-104・106） */
  flowOf: (v) => flowOf(v),
};

/** 画面に出したエラーの文面 → 英語（本物の Node と同じ文面）。英語表示のときに localizeError が引く */
const ENGLISH = new Map();

/** エラーの文面を、今の JS 版と同じ「[Runtime] 行:桁: 説明」の形にし、英語を覚えておく */
function relabel(e) {
  const isSyntax = e?.name === 'SyntaxError' || e?.name === 'UnsupportedError';
  if (!isSyntax && !(e instanceof ExecutionError)) return e;
  const loc = e.loc ?? null;
  const prefix = loc ? `[${isSyntax ? 'Parser' : 'Runtime'}] ${loc.line}:${loc.column}: ` : '';
  let ja;
  let en;
  if (isSyntax) {
    ja = e.message;
    en = e.name === 'SyntaxError' ? `SyntaxError: ${e.messageEn}` : e.messageEn;
  } else {
    const c = e.cause;
    ja = e.messageJa ?? e.message;
    if (c?.messageEn) en = c.messageEn;                                   // まだ扱わない構文・組み込み（eval など）
    else if (!(c instanceof Error)) en = `Uncaught ${e.message}`;          // Error でない値を投げた（throw 5）
    else if (!/^\[MaxSteps\]/.test(c.message)) en = `${c.name}: ${c.message}`;   // 本物と同じ文面
    else en = localizeErrorMessage(e.message, 'en');                       // 共通コアの上限の文面は、今の JS 版と同じ英訳
  }
  e.message = prefix + ja;
  ENGLISH.set(e.message, prefix + en);
  return e;
}

/** 新しいエンジンの JSDebugger。エラーの文面を画面の形にする（ほかは同じ） */
class JSDebugger extends EngineDebugger {
  constructor(source, options = {}) {
    try {
      super(source, options);
    } catch (e) {
      throw relabel(e);
    }
  }
}

/** エラーの表示欄の文字列を表示言語に合わせる（日本語はそのまま、英語は本物の Node と同じ文面） */
function localizeJsError(message, lang) {
  if (lang !== 'en') return message;
  return ENGLISH.get(message) ?? localizeErrorMessage(message, lang);
}

/** @type {import('./index.js').LanguageProfile} */
export const javascriptProfile = {
  id: 'javascript',
  name: 'JavaScript',
  Debugger: JSDebugger,
  ExecutionError,
  // 入力欄を出し、実行時に { stdin } を渡す（Node の標準入力。JSInterpreter の ADR-107 の B7・台帳 XR-050）
  supportsInput: true,
  inputText: {
    ja: { label: '入力（readline や fs.readFileSync で読みます）', placeholder: '例：\n3\n10 20 30' },
    en: { label: 'Input (read with readline or fs.readFileSync)', placeholder: 'e.g.\n3\n10 20 30' },
  },
  localizeError: localizeJsError,
  editorExtension: () => javascript(),
  samples: SAMPLES,
  sampleGroups: SAMPLE_GROUPS,
  defaultSample: 'fibonacci',
  // TraceBuilder.buildHumanIndices（Exec Trace などの行）で、enter / exit で行を作るノード型
  traceRowTypes: {
    enter: ['ExpressionStatement', 'IfStatement', 'ForOfStatement', 'ForInStatement', 'BreakStatement', 'ContinueStatement'],
    exit:  ['VariableDeclaration', 'AssignmentExpression', 'UpdateExpression', 'ReturnStatement', 'ThrowStatement', 'CallExpression'],
  },
  // 実行の流れ（main・ジェネレーター・async 関数）の見出しは、エンジンが付けた名前（gen: count(3)・async: load()）
  flowLabel: (f) => f.name || `${f.kind} ${f.id}`,
  // ジェネレーターは途中まで使って捨てるのがふつうなので、「リーク」と書かない（Python と同じ。台帳 XR-031）。
  // 止まっている流れの箱の言葉は、流れの種類ごと（JSInterpreter の ADR-106）
  generatorFlows: {
    word: { ja: 'ジェネレーター', en: 'generator' },
    words: { async: { ja: 'async 関数', en: 'async function' }, 'async-generator': { ja: 'async ジェネレーター', en: 'async generator' } },
    leak: false,
  },
  // 終わったときに await で待ったままの流れは「待ったまま終わった」（本物の Node は何も言わずに終わる）。yield で止まったままのジェネレーターは印なし
  // （JSInterpreter の ADR-106 の決定 12。田中さんの決定）
  flowEnd: (f) => (f.state === 'waiting' ? 'waiting' : null),
  valueModel: javascriptValueModel,
  syntaxTokens: [
    { cls: 'tok-comment', re: /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g },
    { cls: 'tok-string',  re: /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)/g },
    { cls: 'tok-number',  re: /\b(\d+(?:\.\d+)?)\b/g },
    { cls: 'tok-keyword', re: /\b(function|return|if|else|while|for|let|const|var|new|class|extends|import|export|break|continue|null|undefined|true|false|this|of|in|typeof|instanceof|throw|try|catch|finally|async|await|yield)\b/g },
  ],
};
