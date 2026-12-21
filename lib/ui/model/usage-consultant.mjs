// Consultant activity over the same period as the main Usage ledger.
import { hasConsultActivity } from '../../display.mjs';
import { consultModel, consultMoney, consultSeconds, consultTrigger, FAILURE_TEXT, SKIP_TEXT } from './consultant.mjs';
import { plural, sentence } from './format.mjs';
import { PERIOD_PHRASE } from './usage-shared.mjs';

export function consultantUsageOf(config, view, period, scope, summary) {
  const settings = view.consultant ?? config.consultant;
  const hasRecords = hasConsultActivity(summary);
  if (!settings?.enabled && !hasRecords) return null;
  const pair = settings?.pair;
  const model = pair?.toModel ?? settings?.model;
  const effort = pair?.effort ?? settings?.effort;
  const status = !settings?.enabled
    ? 'consultant off'
    : `consultant on · asks ${model ? consultModel(config, model) : 'the model Router would move to'}${effort ? ` · ${effort}` : ''}`;
  const skipped = Object.entries(summary?.skipped ?? {}).filter(([reason, n]) => reason !== 'user' && n > 0);
  const skippedCount = skipped.reduce((sum, [, n]) => sum + Number(n), 0);
  const head = {
    title: 'Consultant (experimental)',
    head: 'CONSULTANT (experimental)',
    scope: period === 'session' ? { ...scope, terminal: 'this session' } : scope,
    status,
  };
  if (!hasRecords)
    return {
      ...head,
      empty: `No consultations ${PERIOD_PHRASE[period]}.`,
      counts: [],
      cost: '',
      triggers: [],
      showUnseen: false,
      skipped: '',
      failures: '',
      note: '',
    };
  const { asked, held, switched, failed, unseen, usd, ms } = summary;
  const stopped = summary.skipped.user ?? 0;
  const pending = Math.max(0, asked - held - switched - failed - stopped - unseen);
  const counts = [
    { text: `${asked} asked`, tone: 'primary' },
    { text: `${held} kept the model`, tone: held ? 'success' : 'muted' },
    { text: `${switched} switched after advice`, tone: switched ? 'warning' : 'muted' },
    ...(failed ? [{ text: `${failed} failed`, tone: 'warning' }] : []),
    ...(stopped ? [{ text: `${stopped} stopped by you`, tone: 'muted' }] : []),
    ...(unseen ? [{ text: `${plural(unseen, 'follow-up')} not observed`, tone: 'muted' }] : []),
    ...(pending ? [{ text: `${pending} pending`, tone: 'muted' }] : []),
    { text: `${skippedCount} skipped`, tone: 'muted' },
  ];
  const triggers = ['hard', 'failure'].map((key) => {
    const row = summary.byTrigger[key];
    const label = sentence(consultTrigger(key));
    const cost = row.usd > 0 ? consultMoney(row.usd) : '—';
    return {
      label,
      asked: String(row.asked),
      kept: String(row.held),
      switched: String(row.switched),
      unseen: String(row.unseen),
      cost,
      compact: `${label}: ${row.asked} asked · ${row.held} kept · ${row.switched} switched${row.unseen ? ` · ${row.unseen} not observed` : ''} · advice ${cost}`,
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
    cost: `advice ${consultMoney(usd)}`,
    triggers,
    showUnseen: unseen > 0,
    skipped: skipLine,
    failures: failures.length ? `failed: ${failures.join(' · ')}` : '',
    note,
  };
}
