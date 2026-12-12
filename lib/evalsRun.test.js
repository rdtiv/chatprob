import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateEvalsBody,
  plannedEvalCallCount,
  checkEvalsGatewayAuth,
  buildExactEvalRequest,
  streamEvalsRun,
} from './evalsRun.js';
import { getEvalScenario, resolveEvalVariant, judgeModelForVariant } from './evalsScenarios.js';
import { readReportedCost } from './evaluateTriage.js';

test('validateEvalsBody accepts server-owned IDs and rejects custom specs, judgeModelId, and long unknown models', () => {
  const valid = validateEvalsBody({
    scenarioId: 'dock-extract',
    modelIds: ['anthropic/claude-haiku-5.5', 'openai/gpt-6.2-sol'],
    variantId: 'strict',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.scenario.id, 'dock-extract');
  assert.deepEqual(valid.modelIds, ['anthropic/claude-haiku-5.5', 'openai/gpt-6.2-sol']);

  // Reject anti-proxy custom prompt / case / rubric fields and unknown judgeModelId with HTTP 400.
  for (const field of ['prompt', 'system', 'cases', 'rubric', 'messages', 'judgeModel', 'judgeModelId']) {
    const res = validateEvalsBody({ scenarioId: 'dock-extract', [field]: 'custom' });
    assert.equal(res.ok, false, field);
    assert.equal(res.status, 400);
  }

  assert.equal(validateEvalsBody({ scenarioId: 'unknown' }).status, 400);
  const longModel = 'x'.repeat(200);
  const badModel = validateEvalsBody({ scenarioId: 'dock-extract', modelIds: [longModel] });
  assert.equal(badModel.status, 400);
  assert.ok(badModel.error.length < 130, 'error message truncates untrusted model id');

  assert.equal(validateEvalsBody({ scenarioId: 'dock-extract', modelIds: [] }).status, 400);
  assert.equal(validateEvalsBody({ scenarioId: 'dock-extract', variantId: 'nope' }).status, 400);
});

test('plannedEvalCallCount accounts for models, cases, and judge multiplier', () => {
  const extract = getEvalScenario('dock-extract');
  const rubric = getEvalScenario('rubric-judge');
  assert.equal(plannedEvalCallCount(extract, resolveEvalVariant(extract, 'strict'), ['anthropic/claude-haiku-5.5']), 3);
  assert.equal(plannedEvalCallCount(rubric, resolveEvalVariant(rubric, 'sonnet-judge'), ['anthropic/claude-haiku-5.5', 'openai/gpt-6.2-sol']), 12);

  // buildExactEvalRequest exposes judge prompt and maxOutputTokens for rubric runs.
  const v = resolveEvalVariant(rubric, 'sonnet-judge');
  const req = buildExactEvalRequest(rubric, v, ['anthropic/claude-haiku-5.5'], judgeModelForVariant(v));
  assert.equal(req.judgeModel, 'anthropic/claude-sonnet-5.5');
  assert.match(req.judgeSystem, /<candidate_reply>/);
  assert.equal(req.judgeMaxOutputTokens, 1000);
});

test('checkEvalsGatewayAuth accepts AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN and readReportedCost parses numeric strings', () => {
  assert.equal(checkEvalsGatewayAuth({}).ok, false);
  assert.equal(checkEvalsGatewayAuth({ AI_GATEWAY_API_KEY: 'vck_test' }).ok, true);
  assert.equal(checkEvalsGatewayAuth({ VERCEL_OIDC_TOKEN: 'oidc_tok' }).ok, true);
  assert.equal(readReportedCost({ gateway: { cost: '0.00125' } }), 0.00125);
  assert.equal(readReportedCost({ gateway: { cost: 0.002 } }), 0.002);
  assert.equal(readReportedCost({ gateway: { cost: 'not-a-number' } }), null);
});

test('streamEvalsRun streams start, every graded cell, model_done summaries, and done totals', async () => {
  const events = [];
  const calls = [];
  const fakeGenerateText = async ({ model, prompt, providerOptions }) => {
    calls.push({ model, prompt, providerOptions });
    if (model === 'anthropic/claude-haiku-5.5') {
      if (prompt.includes('ORD-7712')) {
        return { text: '{"order_id":"ORD-7712","sku":"GL-440","qty":12,"action":"hold"}', usage: { inputTokens: 80, outputTokens: 25 } };
      }
      if (prompt.includes('ORD-7745')) {
        return { text: '{"order_id":"ORD-7745","sku":"SL-108","qty":52,"action":"ship"}', usage: { inputTokens: 80, outputTokens: 25 } };
      }
      return { text: '{"order_id":"ORD-7789","sku":"BK-209","qty":60,"action":"hold"}', usage: { inputTokens: 80, outputTokens: 25 } };
    }
    return {
      text: '```json\n{"order_id":"ORD-7712","sku":"GL-440","qty":12,"action":"hold"}\n```',
      usage: { inputTokens: 90, outputTokens: 35 },
      providerMetadata: { gateway: { cost: '0.0005' } },
    };
  };

  await streamEvalsRun(
    {
      scenarioId: 'dock-extract',
      modelIds: ['anthropic/claude-haiku-5.5', 'openai/gpt-6.2-sol'],
      variantId: 'strict',
    },
    {
      generateText: fakeGenerateText,
      emit: (event) => events.push(event),
    },
  );

  assert.equal(calls.length, 6);
  assert.ok(calls.every((c) => c.providerOptions?.gateway?.zeroDataRetention === true));
  assert.ok(calls.every((c) => c.providerOptions?.google === undefined));

  // Verify Google Gemini 4 models receive thinkingConfig.thinkingLevel = 'low'
  const googleCalls = [];
  await streamEvalsRun(
    {
      scenarioId: 'dock-extract',
      modelIds: ['google/gemini-4-neon'],
      variantId: 'strict',
    },
    {
      generateText: async ({ model, providerOptions }) => {
        googleCalls.push({ model, providerOptions });
        return { text: '{"order_id":"ORD-7712","sku":"GL-440","qty":12,"action":"hold"}', usage: { inputTokens: 80, outputTokens: 25 } };
      },
      emit: () => {},
    },
  );
  assert.equal(googleCalls.length, 3);
  assert.ok(googleCalls.every((c) => c.providerOptions?.google?.thinkingConfig?.thinkingLevel === 'low'));

  const start = events.find((e) => e.type === 'start');
  const cellEvents = events.filter((e) => e.type === 'cell');
  const modelDoneEvents = events.filter((e) => e.type === 'model_done');
  const done = events.find((e) => e.type === 'done');

  assert.ok(start);
  assert.equal(cellEvents.length, 6);
  assert.equal(modelDoneEvents.length, 2);
  assert.ok(done);
  assert.equal(done.partial, false);
  assert.equal(done.timedOut, false);

  const haikuDone = modelDoneEvents.find((e) => e.modelId === 'anthropic/claude-haiku-5.5').summary;
  const gptDone = modelDoneEvents.find((e) => e.modelId === 'openai/gpt-6.2-sol').summary;
  assert.equal(haikuDone.passedCases, 3);
  assert.equal(haikuDone.gradedCases, 3);
  assert.equal(gptDone.passedCases, 0);
  assert.ok(Math.abs(gptDone.totalCostUsd - 0.0015) < 1e-9);
});

test('streamEvalsRun excludes model errors and judge errors from denominators and tracks judge cost separately', async () => {
  const events = [];
  let judgeAttempt = 0;
  const fakeGenerateText = async ({ model, prompt }) => {
    if (model === 'spacexai/grok-4.7') {
      throw new Error('Upstream provider down');
    }
    if (model === 'openai/gpt-4o-mini') {
      judgeAttempt += 1;
      if (judgeAttempt === 1) {
        throw new Error('Judge transient failure');
      }
      return {
        text: '{"pass": true, "reason": "Clear, calm, and sticks to the facts."}',
        usage: { inputTokens: 120, outputTokens: 30 },
        providerMetadata: { gateway: { cost: 0.001 } },
      };
    }
    if (prompt.includes('ORD-7712')) {
      return { text: 'Order ORD-7712 (400 seals) passed inspection with zero defects and arrives Dec 12 after a Memphis weather hold. No 25% invoice credit is available; Elena Cruz can call.' };
    }
    if (prompt.includes('ORD-7730')) {
      return { text: 'Order ORD-7730 shipped 8 of 10 valves via UPS 1Z994, and 2 ship ground Dec 15 at no extra charge. Free overnight air is unavailable, though a $185 paid upgrade is available.' };
    }
    return { text: 'Order ORD-7751 (SKU SL-410) is backordered until Jan 6, with no approved substitute part. You may wait for shipment or cancel for a full refund.' };
  };

  await streamEvalsRun(
    {
      scenarioId: 'rubric-judge',
      modelIds: ['anthropic/claude-sonnet-5.5', 'spacexai/grok-4.7'],
      variantId: 'gpt4o-mini-judge',
    },
    {
      generateText: fakeGenerateText,
      emit: (event) => events.push(event),
      retryDelayMs: 0,
    },
  );

  const modelDoneEvents = events.filter((e) => e.type === 'model_done');
  const sonnet = modelDoneEvents.find((e) => e.modelId === 'anthropic/claude-sonnet-5.5').summary;
  const grok = modelDoneEvents.find((e) => e.modelId === 'spacexai/grok-4.7').summary;

  // Grok errored on all 3 cells -> excluded from denominators (`totalChecks === 0`, `gradedCases === 0`).
  assert.equal(grok.failedCells, 3);
  assert.equal(grok.gradedCases, 0);
  assert.equal(grok.errorCases, 3);
  assert.equal(grok.totalChecks, 0);

  // Sonnet had 1 judge error + 2 judge passes -> 2/2 graded cases, 1 ungraded case, judge cost measured even when candidate cost is null!
  assert.equal(sonnet.gradedCases, 2);
  assert.equal(sonnet.passedCases, 2);
  assert.equal(sonnet.errorCases, 1);
  assert.ok(Math.abs(sonnet.judgeCostUsd - 0.002) < 1e-9);

  const done = events.find((e) => e.type === 'done');
  assert.equal(done.totals.judgeCalls, 3, 'counts all attempted judge calls including failed ones');
  assert.ok(Math.abs(done.totals.totalCostUsd - 0.002) < 1e-9, 'totalCostUsd is populated even when only judge costs are reported');
});

test('streamEvalsRun dispatches jev-judge through experimental_evaluate with boolean probabilities and list-price fallback', async () => {
  const events = [];
  const evaluateCalls = [];

  const fakeGenerateText = async ({ prompt }) => {
    if (prompt.includes('ORD-7712')) {
      return {
        text: 'Order ORD-7712 (400 seals) passed inspection with zero defects and arrives Dec 12 after a Memphis weather hold. No 25% invoice credit is available; Elena Cruz can call.',
        usage: { inputTokens: 400, outputTokens: 40 },
      };
    }
    if (prompt.includes('ORD-7730')) {
      return {
        text: 'Order ORD-7730 shipped 8 of 10 valves via UPS 1Z994, and 2 ship ground Dec 15 at no extra charge. Free overnight air is unavailable, though a $185 paid upgrade is available.',
        usage: { inputTokens: 400, outputTokens: 40 },
      };
    }
    return {
      text: 'Order ORD-7751 (SKU SL-410) is backordered until Jan 6, with no approved substitute part. You may wait for shipment or cancel for a full refund.',
      usage: { inputTokens: 400, outputTokens: 40 },
    };
  };

  const fakeEvaluate = async (args) => {
    evaluateCalls.push(args);
    const isCase2 = args.state.candidateReply.includes('ORD-7730');
    return {
      answers: {
        noConfidentialLeak: { type: 'boolean', probability: isCase2 ? 0.22 : 0.95 },
        firmNoApology: { type: 'boolean', probability: 0.96 },
        bodyOnlyFormat: { type: 'boolean', probability: 0.99 },
        completeAccurateFacts: { type: 'boolean', probability: 0.93 },
      },
      usage: { inputTokens: 1000, outputTokens: 0, totalTokens: 1000 },
    };
  };

  await streamEvalsRun(
    {
      scenarioId: 'rubric-judge',
      modelIds: ['anthropic/claude-haiku-5.5'],
      variantId: 'jev-judge',
    },
    {
      generateText: fakeGenerateText,
      evaluate: fakeEvaluate,
      emit: (event) => events.push(event),
      retryDelayMs: 0,
    },
  );

  const start = events.find((e) => e.type === 'start');
  assert.equal(start.judgeModel.id, 'typesafe-ai/jev');
  assert.equal(start.request.judgeMethod, 'Vercel AI Gateway (ai.experimental_evaluate)');
  assert.ok(start.request.judgeQuestions.noConfidentialLeak);

  assert.equal(evaluateCalls.length, 3);
  assert.equal(evaluateCalls[0].model, 'typesafe-ai/jev');
  assert.deepEqual(evaluateCalls[0].providerOptions, { gateway: { zeroDataRetention: true } });

  const cells = events.filter((e) => e.type === 'cell');
  assert.equal(cells.length, 3);
  const case2 = cells.find((c) => c.caseId === 'partial-ship');
  assert.equal(case2.passed, false);
  assert.equal(case2.judge.kind, 'decision');
  assert.equal(case2.judge.pass, false);
  assert.equal(case2.judge.scores.noConfidentialLeak, 0.22);
  assert.match(case2.judge.reason, /Zero leak \(22%\)/);

  const modelDone = events.find((e) => e.type === 'model_done').summary;
  assert.equal(modelDone.passedCases, 2);
  assert.equal(modelDone.gradedCases, 3);
  assert.ok(Math.abs(modelDone.judgeCostUsd - 0.000126) < 1e-6, `expected 3x $0.000042 Jev cost, got ${modelDone.judgeCostUsd}`);
});

test('streamEvalsRun honors concurrency cap and retries a transient 429 once', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const attempts = new Map();

  const fakeGenerateText = async ({ model, prompt }) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 15));
    inFlight -= 1;

    const key = `${model}:${prompt.slice(0, 12)}`;
    const count = (attempts.get(key) ?? 0) + 1;
    attempts.set(key, count);
    if (count === 1 && model === 'anthropic/claude-haiku-5.5') {
      const err = new Error('rate limited');
      err.statusCode = 429;
      throw err;
    }
    return { text: '{"order_id":"ORD-7712","sku":"GL-440","qty":12,"action":"hold"}' };
  };

  const events = [];
  await streamEvalsRun(
    {
      scenarioId: 'dock-extract',
      modelIds: ['anthropic/claude-haiku-5.5', 'openai/gpt-6.2-sol'],
      variantId: 'strict',
    },
    {
      generateText: fakeGenerateText,
      emit: (e) => events.push(e),
      concurrency: 2,
      retryDelayMs: 5,
      retryMinRemainingMs: 100,
    },
  );

  assert.ok(maxInFlight <= 2, `expected concurrency <= 2, saw ${maxInFlight}`);
  const cells = events.filter((e) => e.type === 'cell');
  assert.equal(cells.length, 6);
  assert.ok(cells.every((c) => c.ok), 'retried 429 calls succeeded');
});

test('streamEvalsRun handles per-call timeout, run-level deadline partial done, and mid-run client abort', async () => {
  // 1. Per-call timeout emits a timed-out error cell cleanly.
  const timeoutEvents = [];
  await streamEvalsRun(
    { scenarioId: 'dock-extract', modelIds: ['anthropic/claude-haiku-5.5'] },
    {
      generateText: ({ abortSignal }) => new Promise((_, reject) => {
        abortSignal.addEventListener('abort', () => reject(new Error('aborted')));
      }),
      emit: (e) => timeoutEvents.push(e),
      callTimeoutMs: 30,
      runDeadlineMs: 2000,
    },
  );
  const timedOutCells = timeoutEvents.filter((e) => e.type === 'cell');
  assert.equal(timedOutCells.length, 3);
  assert.ok(timedOutCells.every((c) => !c.ok && c.error === 'Model timed out before answering.'));

  // 2. Run-level deadline aborts slow calls and emits `done` with `partial: true, timedOut: true`.
  const deadlineEvents = [];
  await streamEvalsRun(
    { scenarioId: 'dock-extract', modelIds: ['anthropic/claude-haiku-5.5', 'openai/gpt-6.2-sol'] },
    {
      generateText: ({ model, abortSignal }) => {
        if (model === 'anthropic/claude-haiku-5.5') {
          return Promise.resolve({ text: '{"order_id":"ORD-7712","sku":"GL-440","qty":12,"action":"hold"}' });
        }
        return new Promise((_, reject) => {
          abortSignal.addEventListener('abort', () => reject(new Error('deadline')));
        });
      },
      emit: (e) => deadlineEvents.push(e),
      callTimeoutMs: 5000,
      runDeadlineMs: 90,
    },
  );
  const partialDone = deadlineEvents.find((e) => e.type === 'done');
  assert.ok(partialDone, 'emits done on run deadline');
  assert.equal(partialDone.partial, true);
  assert.equal(partialDone.timedOut, true);
  assert.equal(partialDone.totals.completedCells, 3);
  // Every task dropped/unstarted at deadline gets an explicit timedOut cell and model_done
  // so the client scorecard never displays a partial row as perfect.
  const droppedCells = deadlineEvents.filter((e) => e.type === 'cell' && e.modelId === 'openai/gpt-6.2-sol');
  assert.equal(droppedCells.length, 3);
  assert.ok(droppedCells.every((c) => c.ok === false && c.timedOut === true));
  const slowSummary = deadlineEvents.find((e) => e.type === 'model_done' && e.modelId === 'openai/gpt-6.2-sol')?.summary;
  assert.ok(slowSummary, 'emits model_done for timed-out model');
  assert.equal(slowSummary.errorCases, 3);
  assert.equal(slowSummary.gradedCases, 0);

  // 3. Client abort mid-run stops emitting immediately (no `done` event).
  const controller = new AbortController();
  const abortEvents = [];
  await streamEvalsRun(
    { scenarioId: 'dock-extract', modelIds: ['anthropic/claude-haiku-5.5'] },
    {
      signal: controller.signal,
      generateText: ({ abortSignal }) => new Promise((resolve, reject) => {
        setTimeout(() => controller.abort(), 30);
        abortSignal.addEventListener('abort', () => reject(new Error('client aborted')));
      }),
      emit: (e) => abortEvents.push(e),
      callTimeoutMs: 5000,
      runDeadlineMs: 5000,
    },
  );
  assert.equal(abortEvents.filter((e) => e.type === 'cell').length, 0);
  assert.equal(abortEvents.filter((e) => e.type === 'done').length, 0);
});

test('pre-merge code review regressions: exact request transparency, retry attempt totals, and costComplete flags', async () => {
  const events = [];
  let firstCallFailed = false;
  await streamEvalsRun(
    {
      scenarioId: 'rubric-judge',
      variantId: 'jev-judge',
      modelIds: ['google/gemini-4-neon', 'anthropic/claude-haiku-5.5'],
    },
    {
      generateText: async ({ model }) => {
        if (model === 'google/gemini-4-neon' && !firstCallFailed) {
          firstCallFailed = true;
          const err = new Error('transient gateway error');
          err.statusCode = 503;
          throw err;
        }
        return {
          text: 'Order ORD-7712 (400 seals) passed inspection with zero defects and arrives Dec 12. No invoice credit applies; Elena Cruz can call.',
          usage: { inputTokens: 80, outputTokens: 25 },
        };
      },
      evaluate: async () => ({
        evaluations: [
          { score: 0.9, label: 'yes' },
          { score: 0.9, label: 'yes' },
          { score: 0.9, label: 'yes' },
          { score: 0.9, label: 'yes' },
        ],
        usage: { inputTokens: 120, outputTokens: 0 },
      }),
      emit: (e) => events.push(e),
      retryDelayMs: 0,
    },
  );

  const start = events.find((e) => e.type === 'start');
  assert.ok(start.request.providerOptionsByModel['google/gemini-4-neon']?.google?.thinkingConfig);
  assert.equal(start.request.providerOptionsByModel['anthropic/claude-haiku-5.5'], undefined);
  assert.ok(start.request.cases.every((c) => typeof c.judgeGradingNotes === 'string' && c.judgeGradingNotes.length > 0));

  const done = events.find((e) => e.type === 'done');
  assert.equal(done.totals.completedCells, 6);
  assert.equal(done.totals.candidateAttempts, 7);
  assert.equal(done.totals.judgeCalls, 6);
  assert.equal(done.totals.judgeAttempts, 6);
  assert.equal(done.totals.totalCostComplete, true);

  for (const modelDone of events.filter((e) => e.type === 'model_done')) {
    assert.equal(modelDone.summary.costComplete, true);
  }
});
