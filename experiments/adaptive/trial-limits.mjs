// Pure synthetic admission accounting. Times are caller-supplied absolute milliseconds.
const nonnegative = (n) => Number.isSafeInteger(n) && n >= 0;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = () => { throw new Error('Invalid or exceeded trial limit'); };

export function createTrialLimits(options) {
  if (!record(options) || !['maxRequests', 'maxClassifierCalls', 'maxInput', 'maxOutput', 'maxMicroUsd', 'deadlineMs']
    .every((key) => nonnegative(options[key])) || !record(options.models)) invalid();
  const { maxRequests, maxClassifierCalls, maxInput, maxOutput, maxMicroUsd, deadlineMs } = options;
  const prices = new Map();
  for (const [model, rate] of Object.entries(options.models)) {
    if (!model || !record(rate) || !nonnegative(rate.input) || !nonnegative(rate.output)) invalid();
    prices.set(model, { input: rate.input, output: rate.output });
  }
  let totals = { requests: 0, classifierCalls: 0, input: 0, output: 0, microUsd: 0 };
  let lastNow = null;
  return {
    admit(attempt) {
      if (!record(attempt) || !nonnegative(attempt.now) || (lastNow !== null && attempt.now < lastNow)) invalid();
      // Even a rejected attempt cannot rewind the observed clock and evade the deadline.
      lastNow = attempt.now;
      if (attempt.now > deadlineMs || !['main', 'classifier'].includes(attempt.kind) ||
          typeof attempt.model !== 'string' || !prices.has(attempt.model) ||
          !nonnegative(attempt.input) || !nonnegative(attempt.output)) invalid();
      const rate = prices.get(attempt.model);
      const inputCost = attempt.input * rate.input;
      const outputCost = attempt.output * rate.output;
      const next = {
        requests: totals.requests + 1,
        classifierCalls: totals.classifierCalls + Number(attempt.kind === 'classifier'),
        input: totals.input + attempt.input,
        output: totals.output + attempt.output,
        microUsd: totals.microUsd + inputCost + outputCost,
      };
      if (!nonnegative(inputCost) || !nonnegative(outputCost) || !Object.values(next).every(nonnegative) ||
          next.requests > maxRequests || next.classifierCalls > maxClassifierCalls || next.input > maxInput ||
          next.output > maxOutput || next.microUsd > maxMicroUsd) invalid();
      totals = next;
    },
    totals: () => ({ ...totals }),
  };
}
