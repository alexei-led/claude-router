// Consultant activity over the same period as the main Usage ledger. Avoided writes are an estimate, not billed cost.
import { consultModel, consultMoney, consultSeconds, consultTrigger, FAILURE_TEXT, SKIP_TEXT } from './consultant.mjs';
import { sentence } from './format.mjs';
import { PERIOD_PHRASE, saving } from './usage-shared.mjs';

export function consultantUsageOf(config, view, period, scope, summary) {
  if (!config.consultant && !summary) return null;
  const settings = view.consultant ?? config.consultant;
  const pair = settings?.pair;
  const model = pair?.toModel ?? settings?.model;
  const effort = pair?.effort ?? settings?.effort;
  const status = !settings?.enabled
    ? 'consultant off'
    : `consultant on · asks ${model ? consultModel(config, model) : 'the model Router would move to'}${effort ? ` · ${effort}` : ''}`;
  const skipped = Object.entries(summary?.skipped ?? {}).filter(([, n]) => Number(n) > 0);
  const skippedCount = skipped.reduce((sum, [, n]) => sum + Number(n), 0);
  const head = {
    title: 'Consultant',
    head: 'CONSULTANT',
    scope: period === 'session' ? { ...scope, terminal: 'this session' } : scope,
    status,
  };
  if (!summary?.asked && !skippedCount && !summary?.failed)
    return {
      ...head,
      empty: `No consultations ${PERIOD_PHRASE[period]}.`,
      counts: [],
      amounts: [],
      triggers: [],
      skipped: '',
      failures: '',
      note: '',
    };
  const { asked, held, switched, failed, usd, avoidedUsd, ms } = summary;
  const counts = [
    { text: `${asked} asked`, tone: 'primary' },
    { text: `${held} kept the model`, tone: held ? 'success' : 'muted' },
    { text: `${switched} switched anyway`, tone: switched ? 'warning' : 'muted' },
    { text: `${skippedCount} skipped`, tone: 'muted' },
    ...(failed ? [{ text: `${failed} failed`, tone: 'warning' }] : []),
  ];
  const net = saving(usd - avoidedUsd);
  const amounts = [
    { text: `advice ${consultMoney(usd)}`, tone: 'primary' },
    { text: `switch writes avoided ${consultMoney(avoidedUsd)} (estimate)`, tone: 'muted' },
    { text: `net ${net.text}`, tone: net.tone },
  ];
  const triggers = ['hard', 'failure'].map((key) => {
    const row = summary.byTrigger[key];
    const label = sentence(consultTrigger(key));
    const advice = row.usd > 0 ? consultMoney(row.usd) : '—';
    const avoided = row.avoidedUsd > 0 ? consultMoney(row.avoidedUsd) : '—';
    return {
      label,
      asked: String(row.asked),
      kept: String(row.held),
      switched: String(row.switched),
      advice,
      avoided,
      compact: `${label}: ${row.asked} asked · ${row.held} kept · ${row.switched} switched · advice ${advice} · avoided ${avoided}`,
    };
  });
  const skipLine = skipped.length
    ? `skipped: ${skipped.map(([reason, n]) => `${SKIP_TEXT[reason] ?? 'other'} ${n}`).join(' · ')}`
    : '';
  const causes = Object.entries(summary.failures ?? {});
  const unspecified = failed - causes.reduce((count, [, n]) => count + Number(n), 0);
  const failures = [
    ...causes.map(([reason, n]) => `${FAILURE_TEXT[reason]} ${n}`),
    ...(unspecified > 0 ? [`reason not recorded ${unspecified}`] : []),
  ];
  const note = `${asked ? `avg ${consultSeconds(ms / asked)} · ` : ''}advice is unchecked; answer quality is not measured`;
  return {
    ...head,
    empty: null,
    counts,
    amounts,
    triggers,
    skipped: skipLine,
    failures: failures.length ? `failed: ${failures.join(' · ')}` : '',
    note,
  };
}
