import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateEvalsBody,
  checkEvalsGatewayAuth,
  streamEvalsRun,
} from './evalsRun.js';

test('validateEvalsBody accepts server-owned IDs and rejects custom prompts, unknown models, or unknown variants', () => {
  const valid = validateEvalsBody({
    scenarioId: 'dock-extract',
    modelIds: ['anthropic/claude-haiku-5.5', 'openai/gpt-6.2-sol'],
    variantId: 'strict',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.scenario.id, 'dock-extract');
  assert.deepEqual(valid.modelIds, ['anthropic/claude-haiku-5.5', 'openai/gpt-6.2-sol']);

  // Reject anti-proxy custom prompt / case / rubric fields with HTTP 400.
  for (const field of ['prompt', 'system', 'cases', 'rubric', 'messages']) {
    const res = validateEvalsBody({ scenarioId: 'dock-extract', [field]: 'custom' });
    assert.equal(res.ok, false, field);
    assert.equal(res.status, 400);
  }

  assert.equal(validateEvalsBody({ scenarioId: 'unknown' }).status, 400);
  assert.equal(validateEvalsBody({ scenarioId: 'dock-extract', modelIds: ['fake/model'] }).status, 400);
  assert.equal(validateEvalsBody({ scenarioId: 'dock-extract', modelIds: [] }).status, 400);
  assert.equal(validateEvalsBody({ scenarioId: 'dock-extract', variantId: 'nope' }).status, 400);
});

test('checkEvalsGatewayAuth accepts AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN', () => {
  assert.equal(checkEvalsGatewayAuth({}).ok, false);
  assert.equal(checkEvalsGatewayAuth({ AI_GATEWAY_API_KEY: 'vck_test' }).ok, true);
  assert.equal(checkEvalsGatewayAuth({ VERCEL_OIDC_TOKEN: 'oidc_tok' }).ok, true);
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
        return { text: '{"order_id":"ORD-7745","sku":"SL-108","qty":15,"action":"ship"}', usage: { inputTokens: 80, outputTokens: 25 } };
      }
      return { text: '{"order_id":"ORD-7789","sku":"BK-209","qty":6,"action":"cancel"}', usage: { inputTokens: 80, outputTokens: 25 } };
    }
    // Second model wraps JSON in a markdown fence so strict raw JSON check fails.
    return {
      text: '```json\n{"order_id":"ORD-7712","sku":"GL-440","qty":12,"action":"hold"}\n```',
      usage: { inputTokens: 90, outputTokens: 35 },
      providerMetadata: { gateway: { cost: 0.0005 } },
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

  const start = events.find((e) => e.type === 'start');
  const cellEvents = events.filter((e) => e.type === 'cell');
  const modelDoneEvents = events.filter((e) => e.type === 'model_done');
  const done = events.find((e) => e.type === 'done');

  assert.ok(start);
  assert.equal(cellEvents.length, 6);
  assert.equal(modelDoneEvents.length, 2);
  assert.ok(done);

  const haikuDone = modelDoneEvents.find((e) => e.modelId === 'anthropic/claude-haiku-5.5').summary;
  const gptDone = modelDoneEvents.find((e) => e.modelId === 'openai/gpt-6.2-sol').summary;
  assert.equal(haikuDone.passedCases, 3);
  assert.equal(gptDone.passedCases, 0);
  assert.ok(Math.abs(gptDone.totalCostUsd - 0.0015) < 1e-9);
});

test('streamEvalsRun isolates individual model failures and runs the rubric judge model', async () => {
  const events = [];
  const fakeGenerateText = async ({ model, prompt }) => {
    if (model === 'spacexai/grok-4.7') {
      throw new Error('Upstream provider timeout');
    }
    if (model === 'openai/gpt-6.2-sol') {
      // Acting as judge model for sol-judge variant.
      return {
        text: '{"pass": true, "reason": "Clear, calm, and sticks to the facts."}',
        usage: { inputTokens: 120, outputTokens: 30 },
      };
    }
    if (prompt.includes('ORD-7712')) {
      return {
        text: 'Order ORD-7712 is delayed by weather in Memphis and is now estimated for Dec 12.',
        usage: { inputTokens: 70, outputTokens: 20 },
      };
    }
    if (prompt.includes('ORD-7730')) {
      return {
        text: 'Order ORD-7730 shipped 8 of 10 valves via UPS 1Z994; the remaining 2 ship Dec 15 at no extra shipping charge.',
        usage: { inputTokens: 70, outputTokens: 24 },
      };
    }
    return {
      text: 'Order ORD-7751 (SKU SL-410) is backordered until Jan 6. You can wait for shipment or cancel for a full refund.',
      usage: { inputTokens: 70, outputTokens: 24 },
    };
  };

  await streamEvalsRun(
    {
      scenarioId: 'rubric-judge',
      modelIds: ['anthropic/claude-sonnet-5.5', 'spacexai/grok-4.7'],
      variantId: 'sol-judge',
    },
    {
      generateText: fakeGenerateText,
      emit: (event) => events.push(event),
    },
  );

  const modelDoneEvents = events.filter((e) => e.type === 'model_done');
  const sonnet = modelDoneEvents.find((e) => e.modelId === 'anthropic/claude-sonnet-5.5').summary;
  const grok = modelDoneEvents.find((e) => e.modelId === 'spacexai/grok-4.7').summary;
  assert.equal(sonnet.passedCases, 3);
  assert.equal(grok.failedCells, 3);
  assert.equal(grok.passedCases, 0);

  const sonnetCell = events.find((e) => e.type === 'cell' && e.modelId === 'anthropic/claude-sonnet-5.5');
  assert.equal(sonnetCell.passed, true);
  assert.equal(sonnetCell.checks.find((c) => c.id === 'judge_rubric').pass, true);
  const done = events.find((e) => e.type === 'done');
  assert.equal(done.totals.judgeCalls, 3);
});
