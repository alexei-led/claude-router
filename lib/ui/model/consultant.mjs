// The same consultation and unchecked advice, as Now and the turn's route line name them.
import { modelName, usd } from '../../display.mjs';
import { clockText } from './format.mjs';

export const consultTrigger = (trigger) => (trigger === 'failure' ? 'repeated failure' : 'hard prompt');
export const consultModel = (config, model) => modelName(config.models[model]?.id ?? model);
export const consultSeconds = (ms) => `${Math.max(0, Math.round(ms / 1000))} s`;
export const consultMoney = (amount) => `≈${usd(amount)}`;
export const CONSULT_MARK = '◆';

export const SKIP_TEXT = {
  cheaper: 'switch cheaper than advice',
  frequent: 'advice costs over a switch or reached the limit',
  budget: 'not enough budget for advice',
  user: 'skipped by you',
  unavailable: 'consultant unavailable',
};
export const FAILURE_TEXT = {
  timeout: 'consultant timed out',
  error: 'consultant could not answer',
  empty: 'consultant returned no advice',
  stopped: 'consultation stopped while waiting',
  unattached: 'advice did not reach the prompt',
};

/** @returns {{ model: string, details: string, result: string, avoided: string | null, tone: import('../tokens.mjs').Tone }} */
export function consultationOf(config, row) {
  const [kind, reason] = row.outcome.split(':');
  const model = consultModel(config, row.model);
  const price = Number.isFinite(row.usd) && (kind === 'advice' || row.usd > 0) ? consultMoney(row.usd) : null;
  const duration = Number.isFinite(row.ms) && (row.ms > 0 || kind === 'advice') ? consultSeconds(row.ms) : null;
  const details = [row.trigger ? consultTrigger(row.trigger) : null, row.effort, duration, price]
    .filter(Boolean)
    .join(' · ');
  const held = kind === 'advice' && row.followup === 'held';
  const switched = kind === 'advice' && row.followup === 'switched';
  const unseen = kind === 'advice' && row.followup === 'unseen';
  const result =
    kind === 'skipped'
      ? (SKIP_TEXT[reason] ?? 'consultation skipped')
      : kind === 'failed'
        ? (FAILURE_TEXT[reason] ?? 'consultant failed')
        : switched
          ? 'switched after advice'
          : held
            ? 'kept the model'
            : unseen
              ? 'follow-up not observed'
              : 'advice received';
  return {
    model,
    details,
    result,
    avoided: held && row.avoidedUsd > 0 ? `switch ${consultMoney(row.avoidedUsd)} avoided` : null,
    tone: held ? 'success' : switched || kind === 'failed' ? 'warning' : kind === 'skipped' ? 'muted' : 'accent',
  };
}

/**
 * @typedef {{ key: string, label: string, onPress: () => void }} AdviceButton
 * @typedef {{ title: string, meta: string, markdown: string, lines: string[], close: AdviceButton }} AdvicePanel
 */

/** @returns {AdviceButton | null} */
export function adviceButtonOf(id, advice, open, toggle) {
  if (!id || typeof advice?.text !== 'string' || !advice.text.trim() || typeof toggle !== 'function') return null;
  return { key: `consultant-advice:${id}`, label: open ? 'Close' : 'Advice', onPress: toggle };
}

// Only the inline marks common in advice. A code span is taken as text before considering its markup.
const CODE_SPAN = /(?<!\\)(`+)(?!`)(.*?)\1(?!`)/g;
const INLINE_ADVICE = /(?<!\\)(`+)(?!`)(.*?)\1(?!`)|(?<![\w\\])(\*{1,3}|_{1,3})(\S(?:.*?\S)?)\3(?![\w*_])/g;

function plainAdvice(markdown) {
  let fence = '';
  const lines = [];
  for (const line of markdown.split('\n')) {
    const [, marker = '', tail = ''] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (fence) {
      if (marker.startsWith(fence) && !tail.trim()) fence = '';
      else lines.push(line);
    } else if (marker) fence = marker;
    else if (/^(?: {4}|\t)/.test(line)) lines.push(line);
    else {
      const text = line.replace(/^ {0,3}#{1,6}(?:[ \t]+(.*?)(?:[ \t]+#+[ \t]*)?|$)[ \t]*$/, '$1');
      lines.push(
        text.replace(INLINE_ADVICE, (_match, ticks, code, _emphasis, prose) =>
          ticks ? code : prose.replace(CODE_SPAN, '$2'),
        ),
      );
    }
  }
  return lines;
}

/** @returns {AdvicePanel | null} */
export function advicePanelOf(config, advice, close) {
  if (close?.label !== 'Close') return null;
  // Only tabs and line breaks are allowed through for either renderer.
  const markdown = [...advice.text]
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return char === '\n' || char === '\t' || (code >= 32 && (code < 127 || code > 159));
    })
    .join('');
  return {
    title: 'ADVICE',
    meta: [consultModel(config, advice.model), Number.isFinite(advice.at) ? clockText(advice.at) : null, 'unchecked']
      .filter(Boolean)
      .join(' · '),
    markdown,
    lines: plainAdvice(markdown),
    close,
  };
}
