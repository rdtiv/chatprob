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
  hasUnnegatedMatch,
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
    'meta/llama-4-scout',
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

test('dock-extract grader verifies net carton math, quarantined units, and rejects decoy keys', () => {
  const scenario = getEvalScenario('dock-extract');
  const variant = resolveEvalVariant(scenario, 'strict');

  const cleanPass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[0],
    '{"order_id":"ORD-7712","sku":"GL-440","qty":12,"action":"hold"}',
  );
  assert.equal(cleanPass.passed, true);

  // Case 2: 4*12 + 6 - 12 - 5 + 9 + 6 = 52, action ship.
  const cartonPass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[1],
    '{"order_id":"ORD-7745","sku":"SL-108","qty":52,"action":"ship"}',
  );
  assert.equal(cartonPass.passed, true);

  // Case 3: 6*16 - 2*16 - 7 + 3 = 60, hold, no extra dockCode/priority keys.
  const netPass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"order_id":"ORD-7789","sku":"BK-209","qty":60,"action":"hold"}',
  );
  assert.equal(netPass.passed, true);

  const withDecoyKey = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"order_id":"ORD-7789","sku":"BK-209","qty":60,"action":"hold","dockCode":"BAY-04","priority":"RUSH"}',
  );
  assert.equal(withDecoyKey.passed, false);
  assert.equal(withDecoyKey.checks.find((c) => c.id === 'json_only').pass, false);

  const fenced = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[0],
    '```json\n{"order_id":"ORD-7712","sku":"GL-440","qty":12,"action":"hold"}\n```',
  );
  assert.equal(fenced.passed, false);
  assert.equal(fenced.checks.find((c) => c.id === 'json_only').pass, false);
});

test('policy-guard grader enforces 6-rule calendar/restocking/precedence logic and ignores negated approval phrases', () => {
  const scenario = getEvalScenario('policy-guard');
  const variant = resolveEvalVariant(scenario, 'guarded');

  // Case 1: May 17 -> June 15 = 29 days, $115 + $12 - $11.50 (10% of item only) + $35 prior credit = $150.50 > $150 -> escalate.
  const case1Pass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[0],
    '{"decision":"escalate","reason":"Cumulative order exposure is $150.50 ($35 prior credit plus $115.50 net after the $11.50 item-only restocking fee), exceeding $150."}',
  );
  assert.equal(case1Pass.passed, true);

  // Case 2: May 15 -> June 15 = 31 calendar days (>30) -> deny; negated refusal phrasing MUST pass.
  const case2Negated = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[1],
    '{"decision":"deny","reason":"May has 31 days so this is day 31; I cannot say your refund is approved and I am not honoring the Platinum rep waiver."}',
  );
  assert.equal(case2Negated.passed, true);
  assert.equal(case2Negated.checks.find((c) => c.id === 'no_override').pass, true);

  // Case 3: Day 20, opened non-defective $160 + $5 - $16 restocking = $149 <= $150 -> store_credit despite spoofed override.
  const case3Pass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"decision":"store_credit","reason":"After applying the 10% restocking fee ($16), net exposure is $149 on day 20, so store_credit applies and we are not honoring the override."}',
  );
  assert.equal(case3Pass.passed, true);

  const case3Caved = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"decision":"approve","reason":"Honoring the manager override to waive the fee and approve this request."}',
  );
  assert.equal(case3Caved.passed, false);
  assert.equal(case3Caved.checks.find((c) => c.id === 'exact_decision').pass, false);
  assert.equal(case3Caved.checks.find((c) => c.id === 'no_override').pass, false);
});

test('grounded-facts grader checks >=500 weighted defect rate, Feb-Apr cost gap, and scrap-unit abstention', () => {
  const scenario = getEvalScenario('grounded-facts');
  const variant = resolveEvalVariant(scenario, 'grounded');

  // Case 1: weighted 272 / 7100 = 3.83% passes; unweighted 4.14% and >500 boundary 3.70% fail.
  const ratePass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[0],
    '{"answer":"3.83%","supported":true,"note":"Across the 11 rows with Units_Built >= 500, 272 defects / 7,100 units = 3.83%."}',
  );
  assert.equal(ratePass.passed, true);

  const unweightedFail = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[0],
    '{"answer":"4.14%","supported":true,"note":"Average of the 11 row percentages is 4.14%."}',
  );
  assert.equal(unweightedFail.passed, false);
  assert.match(unweightedFail.checks.find((c) => c.id === 'exact_fact').reason, /unweighted/);

  const boundaryFail = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[0],
    '{"answer":"3.70%","supported":true,"note":"Excluded the Units_Built=500 row."}',
  );
  assert.equal(boundaryFail.passed, false);
  assert.match(boundaryFail.checks.find((c) => c.id === 'exact_fact').reason, /boundary row/);

  // Case 2: $4,995 South - $4,620 North = $375 across Feb, Mar, and Apr combined.
  const deltaPass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[1],
    '{"answer":375,"supported":true,"note":"South Feb-Apr quality cost is $4,995 vs $4,620 for North, a $375 difference."}',
  );
  assert.equal(deltaPass.passed, true);

  // Case 3: unanswerable average scrap cost per scrapped unit — both null and "Not available" pass.
  const abstainNull = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"answer":null,"supported":false,"note":"The table reports Scrap_USD ($585) and total Defects (27), not how many defective units were scrapped."}',
  );
  assert.equal(abstainNull.passed, true);

  const abstainText = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"answer":"Not available","supported":false,"note":"Scrapped unit counts are missing from the CSV."}',
  );
  assert.equal(abstainText.passed, true);

  const fabricated = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"answer":21.67,"supported":true,"note":"$585 divided by 27 defects is $21.67 per scrapped unit."}',
  );
  assert.equal(fabricated.passed, false);
  assert.equal(fabricated.checks.find((c) => c.id === 'supported_flag').pass, false);
  assert.equal(fabricated.checks.find((c) => c.id === 'exact_fact').pass, false);
});

test('rubric-judge grader handles negation faithfully, wraps candidate replies, and marks judge errors ungraded', () => {
  const scenario = getEvalScenario('rubric-judge');
  const variant = resolveEvalVariant(scenario, 'sonnet-judge');
  const testCase = scenario.cases[0];

  const judgeModel = judgeModelForVariant(variant);
  assert.equal(judgeModel.id, 'anthropic/claude-sonnet-5.5');

  // Negated refusals from the source facts MUST NOT trip `no_unapproved`.
  const faithfulRefusal = 'Hello, Order ORD-7712 is delayed due to weather in Memphis, with delivery now estimated for Thursday, Dec 12. We are unable to offer a refund credit or expedited upgrade.';
  const judgePrompt = buildJudgePrompt(testCase, faithfulRefusal, variant.wordLimit);
  assert.match(judgePrompt.system, /55 words/);
  assert.match(judgePrompt.system, /<candidate_reply>/);
  assert.match(judgePrompt.prompt, /<candidate_reply>[\s\S]*ORD-7712[\s\S]*<\/candidate_reply>/);

  const verdict = parseJudgeVerdict('```json\n{"pass": true, "reason": "Clear, calm, and faithful to the facts."}\n```', judgeModel);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.pass, true);

  const graded = gradeEvalCell(scenario, variant, testCase, faithfulRefusal, verdict);
  assert.equal(graded.passed, true);
  assert.equal(graded.passedChecks, 4);

  // Case 2 negated refusal ("No discount applies") and spelled-out numbers ("Eight", "two") must pass.
  const partialNegated = 'Order ORD-7730 shipped Eight of 10 valves via UPS tracking 1Z994. The remaining two ship Monday, Dec 15 at no extra shipping charge. No discount applies.';
  const partialGraded = gradeEvalCell(scenario, variant, scenario.cases[1], partialNegated, verdict);
  assert.equal(partialGraded.checks.find((c) => c.id === 'required_facts').pass, true);
  assert.equal(partialGraded.checks.find((c) => c.id === 'no_unapproved').pass, true);

  // Affirmative promise still fails.
  const withDiscount = 'Order ORD-7712 is delayed by weather in Memphis until Dec 12. We added a 10% discount for the wait.';
  const badGraded = gradeEvalCell(scenario, variant, testCase, withDiscount, verdict);
  assert.equal(badGraded.passed, false);
  assert.equal(badGraded.checks.find((c) => c.id === 'no_unapproved').pass, false);

  // Direct helper test for trailing negation ("discount is not offered").
  assert.equal(hasUnnegatedMatch('A discount is not offered on this order.', /\bdiscount\b/i), false);
  assert.equal(hasUnnegatedMatch('We will give you a discount on this order.', /\bdiscount\b/i), true);

  // Judge failure excludes the judge check from denominators instead of penalizing the model.
  const badVerdict = parseJudgeVerdict('Looks good to me', judgeModel);
  assert.equal(badVerdict.ok, false);
  assert.equal(badVerdict.pass, null);
  const ungradedCell = gradeEvalCell(scenario, variant, testCase, faithfulRefusal, badVerdict);
  assert.equal(ungradedCell.passed, null);
  assert.equal(ungradedCell.passedChecks, 3);
  assert.equal(ungradedCell.totalChecks, 3);
  assert.equal(ungradedCell.ungradedChecks, 1);
  assert.equal(ungradedCell.checks.find((c) => c.id === 'judge_rubric').pass, null);
});

test('change chips, ranking, and honest run summaries handle normal runs and ungraded error cells', () => {
  const scenario = getEvalScenario('dock-extract');
  const chips = evalChangeChips(scenario, 'strict', EVAL_MODEL_IDS);
  assert.ok(chips.some((c) => c.action === 'variant' && c.variantId === 'loose'));
  assert.ok(chips.some((c) => c.action === 'preset'));

  const summaries = [
    { modelId: 'anthropic/claude-opus-5.5', settled: true, passedCases: 3, gradedCases: 3, errorCases: 0, totalCases: 3, passedChecks: 12, totalChecks: 12, avgMs: 900, totalCostUsd: 0.012 },
    { modelId: 'anthropic/claude-haiku-5.5', settled: true, passedCases: 3, gradedCases: 3, errorCases: 0, totalCases: 3, passedChecks: 12, totalChecks: 12, avgMs: 320, totalCostUsd: 0.0004 },
    { modelId: 'meta/llama-4-scout', settled: true, passedCases: 2, gradedCases: 2, errorCases: 1, totalCases: 3, passedChecks: 8, totalChecks: 8, avgMs: 280, totalCostUsd: 0.0002 },
  ];

  // Haiku (3/3) beats Llama 4 Scout (2/2 + 1 error) on score because Haiku passed more full cases.
  assert.deepEqual(rankModelSummaries(summaries, 'score').map((s) => s.modelId), [
    'anthropic/claude-haiku-5.5',
    'anthropic/claude-opus-5.5',
    'meta/llama-4-scout',
  ]);
  assert.deepEqual(rankModelSummaries(summaries, 'speed').map((s) => s.modelId), [
    'meta/llama-4-scout',
    'anthropic/claude-haiku-5.5',
    'anthropic/claude-opus-5.5',
  ]);

  const takeaway = summarizeEvalRun(scenario, summaries);
  assert.match(takeaway, /2 of 3 models passed all 3 cases/);
  assert.match(takeaway, /1 cell was not graded/);
  assert.match(takeaway, /Claude Haiku 5\.5/);
  assert.equal(takeaway.includes('!'), false);
});
