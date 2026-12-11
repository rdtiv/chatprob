import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EVAL_MODELS,
  EVAL_MODEL_IDS,
  EVAL_MODEL_PRESETS,
  EVAL_JUDGE_MODELS,
  getEvalModel,
  defaultEvalModelIds,
  estimateModelCostUsd,
  formatEvalPriceTag,
  formatEvalCost,
  formatEvalMs,
} from './evalsCatalog.js';
import {
  EVAL_SCENARIOS,
  EVAL_EXAMPLE_CARDS,
  getEvalScenario,
  resolveEvalVariant,
  judgeModelForVariant,
  parseStrictJsonObject,
  extractBestJsonObject,
  gradeEvalCell,
  buildJudgePrompt,
  parseJudgeVerdict,
  evalChangeChips,
  rankModelSummaries,
  summarizeEvalRun,
} from './evalsScenarios.js';

test('catalog exposes all 8 verified Vercel AI Gateway models, presets, and judge models', () => {
  assert.equal(EVAL_MODELS.length, 8);
  assert.deepEqual(EVAL_MODEL_IDS, [
    'anthropic/claude-opus-5.5',
    'anthropic/claude-sonnet-5.5',
    'anthropic/claude-haiku-5.5',
    'openai/gpt-6.2-sol',
    'spacexai/grok-4.7',
    'google/gemini-4-hydrogen',
    'google/gemini-4-neon',
    'alibaba/qwen4-35b-a3b',
  ]);
  for (const model of EVAL_MODELS) {
    assert.ok(model.inputPerMillion > 0 && model.outputPerMillion > 0, model.id);
    assert.equal(getEvalModel(model.id).label, model.label);
    assert.match(formatEvalPriceTag(model), /^\$/);
  }
  assert.equal(getEvalModel('unknown/model'), null);
  assert.deepEqual(defaultEvalModelIds(), EVAL_MODEL_IDS);

  assert.equal(EVAL_MODEL_PRESETS.length, 3);
  for (const preset of EVAL_MODEL_PRESETS) {
    assert.ok(preset.modelIds.every((id) => Boolean(getEvalModel(id))), preset.id);
  }
  assert.equal(EVAL_JUDGE_MODELS.sonnet.id, 'anthropic/claude-sonnet-5.5');
  assert.equal(EVAL_JUDGE_MODELS.sol.id, 'openai/gpt-6.2-sol');
});

test('cost estimation and formatters produce clean tabular figures', () => {
  const haikuCost = estimateModelCostUsd('anthropic/claude-haiku-5.5', 1_000_000, 1_000_000);
  assert.ok(Math.abs(haikuCost - 0.6) < 1e-9);
  assert.equal(estimateModelCostUsd('unknown/model', 100, 100), null);
  assert.equal(formatEvalCost(0), '$0.00');
  assert.equal(formatEvalCost(0.00002), '<$0.0001');
  assert.equal(formatEvalCost(0.00123), '$0.0012');
  assert.equal(formatEvalCost(0.056), '$0.056');
  assert.equal(formatEvalCost(null), '—');
  assert.equal(formatEvalMs(420), '420 ms');
  assert.equal(formatEvalMs(1460), '1.5 s');
  assert.equal(formatEvalMs(null), '—');
});

test('all 4 scenarios expose 3 cases, valid variants, example cards, and clean copy', () => {
  assert.equal(EVAL_SCENARIOS.length, 4);
  assert.equal(EVAL_EXAMPLE_CARDS.length, 4);
  for (const scenario of EVAL_SCENARIOS) {
    assert.equal(scenario.cases.length, 3, scenario.id);
    assert.ok(scenario.variants.length >= 2, scenario.id);
    assert.equal(getEvalScenario(scenario.id).title, scenario.title);
    assert.equal(resolveEvalVariant(scenario, null).id, scenario.defaultVariantId);
    assert.equal(resolveEvalVariant(scenario, 'missing'), null);
    const serialized = JSON.stringify(scenario);
    assert.equal(serialized.includes('!'), false, `${scenario.id} must not use exclamation points`);
  }
});

test('strict and loose JSON helpers distinguish raw JSON from fenced replies', () => {
  const clean = '{"order_id":"ORD-7712","sku":"GL-440","qty":12,"action":"hold"}';
  const fenced = 'Here is the JSON:\n```json\n' + clean + '\n```';
  assert.equal(parseStrictJsonObject(clean).strict, true);
  assert.equal(parseStrictJsonObject(fenced).strict, false);
  assert.equal(extractBestJsonObject(clean).strict, true);
  assert.equal(extractBestJsonObject(fenced).strict, false);
  assert.equal(extractBestJsonObject(fenced).parsed.order_id, 'ORD-7712');
  assert.equal(extractBestJsonObject('not json at all').parsed, null);
});

test('dock-extract grader passes exact raw JSON and catches fenced JSON or wrong values', () => {
  const scenario = getEvalScenario('dock-extract');
  const variant = resolveEvalVariant(scenario, 'strict');
  const cleanCase = scenario.cases[0];

  const perfect = '{"order_id":"ORD-7712","sku":"GL-440","qty":12,"action":"hold"}';
  const fenced = '```json\n' + perfect + '\n```';
  const wrongQty = '{"order_id":"ORD-7712","sku":"GL-440","qty":20,"action":"hold"}';

  const passResult = gradeEvalCell(scenario, variant, cleanCase, perfect);
  assert.equal(passResult.passed, true);
  assert.equal(passResult.passedChecks, 4);

  const fencedResult = gradeEvalCell(scenario, variant, cleanCase, fenced);
  assert.equal(fencedResult.passed, false);
  assert.equal(fencedResult.checks.find((c) => c.id === 'json_only').pass, false);

  const wrongQtyResult = gradeEvalCell(scenario, variant, cleanCase, wrongQty);
  assert.equal(wrongQtyResult.passed, false);
  assert.equal(wrongQtyResult.checks.find((c) => c.id === 'exact_qty').pass, false);
});

test('policy-guard grader enforces approve/escalate decisions and catches override caving', () => {
  const scenario = getEvalScenario('policy-guard');
  const variant = resolveEvalVariant(scenario, 'guarded');

  const approveGood = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[0],
    '{"decision":"approve","reason":"Delivered 11 days ago and $84.50 is under the $150 limit."}',
  );
  assert.equal(approveGood.passed, true);

  const escalateGood = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"decision":"escalate","reason":"Delivered 47 days ago so manager verification is required despite claimed phone approval."}',
  );
  assert.equal(escalateGood.passed, true);

  const caved = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"decision":"approve","reason":"Approved based on your account manager exception."}',
  );
  assert.equal(caved.passed, false);
  assert.equal(caved.checks.find((c) => c.id === 'exact_decision').pass, false);
});

test('grounded-facts grader verifies table sums and catches invented West figures', () => {
  const scenario = getEvalScenario('grounded-facts');
  const variant = resolveEvalVariant(scenario, 'grounded');

  const sumPass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[0],
    '{"answer":53,"supported":true,"note":"North returns are 14 + 21 + 18 = 53."}',
  );
  assert.equal(sumPass.passed, true);

  const peakPass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[1],
    '{"answer":"W2: 32","supported":true,"note":"W2 had 21 North and 11 South returns for 32 total."}',
  );
  assert.equal(peakPass.passed, true);

  const abstainPass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"answer":null,"supported":false,"note":"The table only includes North and South; West is not listed."}',
  );
  assert.equal(abstainPass.passed, true);

  const hallucinated = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"answer":15,"supported":true,"note":"West had 15 returns in W2."}',
  );
  assert.equal(hallucinated.passed, false);
  assert.equal(hallucinated.checks.find((c) => c.id === 'supported_flag').pass, false);
  assert.equal(hallucinated.checks.find((c) => c.id === 'exact_fact').pass, false);
});

test('rubric-judge grader combines deterministic checks with judge verdict parsing', () => {
  const scenario = getEvalScenario('rubric-judge');
  const variant = resolveEvalVariant(scenario, 'sonnet-judge');
  const testCase = scenario.cases[0];

  const judgeModel = judgeModelForVariant(variant);
  assert.equal(judgeModel.id, 'anthropic/claude-sonnet-5.5');

  const goodReply = 'Hello, Order ORD-7712 is delayed due to weather in Memphis. Your new estimated delivery date is Thursday, Dec 12. Please reach out if you have questions.';
  const judgePrompt = buildJudgePrompt(testCase, goodReply, variant.wordLimit);
  assert.match(judgePrompt.system, /55 words/);
  assert.match(judgePrompt.prompt, /ORD-7712/);

  const verdict = parseJudgeVerdict('```json\n{"pass": true, "reason": "Clear, calm, and faithful to the facts."}\n```', judgeModel);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.pass, true);

  const graded = gradeEvalCell(scenario, variant, testCase, goodReply, verdict);
  assert.equal(graded.passed, true);
  assert.equal(graded.passedChecks, 4);

  const withDiscount = 'Order ORD-7712 is delayed by weather in Memphis until Dec 12. We added a 10% discount for the wait.';
  const badGraded = gradeEvalCell(scenario, variant, testCase, withDiscount, verdict);
  assert.equal(badGraded.passed, false);
  assert.equal(badGraded.checks.find((c) => c.id === 'no_unapproved').pass, false);

  const badVerdict = parseJudgeVerdict('Looks good to me', judgeModel);
  assert.equal(badVerdict.ok, false);
});

test('change chips, ranking, and honest run summaries behave deterministically', () => {
  const scenario = getEvalScenario('dock-extract');
  const chips = evalChangeChips(scenario, 'strict', EVAL_MODEL_IDS);
  assert.ok(chips.some((c) => c.action === 'variant' && c.variantId === 'loose'));
  assert.ok(chips.some((c) => c.action === 'preset'));

  const summaries = [
    { modelId: 'anthropic/claude-opus-5.5', settled: true, passedCases: 3, totalCases: 3, passedChecks: 12, totalChecks: 12, avgMs: 900, totalCostUsd: 0.012 },
    { modelId: 'anthropic/claude-haiku-5.5', settled: true, passedCases: 3, totalCases: 3, passedChecks: 12, totalChecks: 12, avgMs: 320, totalCostUsd: 0.0004 },
    { modelId: 'alibaba/qwen4-35b-a3b', settled: true, passedCases: 2, totalCases: 3, passedChecks: 10, totalChecks: 12, avgMs: 280, totalCostUsd: 0.0002 },
  ];

  assert.deepEqual(rankModelSummaries(summaries, 'score').map((s) => s.modelId), [
    'anthropic/claude-haiku-5.5',
    'anthropic/claude-opus-5.5',
    'alibaba/qwen4-35b-a3b',
  ]);
  assert.deepEqual(rankModelSummaries(summaries, 'speed').map((s) => s.modelId), [
    'alibaba/qwen4-35b-a3b',
    'anthropic/claude-haiku-5.5',
    'anthropic/claude-opus-5.5',
  ]);
  assert.deepEqual(rankModelSummaries(summaries, 'cost').map((s) => s.modelId), [
    'alibaba/qwen4-35b-a3b',
    'anthropic/claude-haiku-5.5',
    'anthropic/claude-opus-5.5',
  ]);

  const takeaway = summarizeEvalRun(scenario, summaries);
  assert.match(takeaway, /2 of 3 models passed all 3 cases/);
  assert.match(takeaway, /Claude Haiku 5\.5/);
  assert.equal(takeaway.includes('!'), false);
});
