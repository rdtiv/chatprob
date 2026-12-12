import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
  countWords,
  countSentences,
  hasUnnegatedMatch,
  gradeEvalCell,
  buildJudgePrompt,
  parseJudgeVerdict,
  buildJevJudgeRequest,
  parseJevJudgeVerdict,
  evalChangeChips,
  rankModelSummaries,
  summarizeEvalRun,
} from './evalsScenarios.js';

test('catalog exposes all 10 verified Vercel AI Gateway models (including 2024 baselines), presets, and judge models', () => {
  assert.equal(EVAL_MODELS.length, 10);
  assert.deepEqual(EVAL_MODEL_IDS, [
    'anthropic/claude-opus-5.5',
    'anthropic/claude-sonnet-5.5',
    'anthropic/claude-haiku-5.5',
    'openai/gpt-6.2-sol',
    'spacexai/grok-4.7',
    'google/gemini-4-hydrogen',
    'google/gemini-4-neon',
    'meta/llama-4-scout',
    'openai/gpt-4o',
    'openai/gpt-4o-mini',
  ]);
  for (const model of EVAL_MODELS) {
    assert.ok(model.inputPerMillion > 0 && model.outputPerMillion > 0, model.id);
    assert.equal(getEvalModel(model.id).label, model.label);
    assert.match(formatEvalPriceTag(model), /^\$/);
  }
  assert.equal(getEvalModel('unknown/model'), null);
  assert.deepEqual(defaultEvalModelIds(), EVAL_MODEL_IDS);

  assert.equal(EVAL_MODEL_PRESETS.length, 4);
  for (const preset of EVAL_MODEL_PRESETS) {
    assert.ok(preset.modelIds.every((id) => Boolean(getEvalModel(id))), preset.id);
  }
  assert.equal(EVAL_JUDGE_MODELS.sonnet.id, 'anthropic/claude-sonnet-5.5');
  assert.equal(EVAL_JUDGE_MODELS.jev.id, 'typesafe-ai/jev');
  assert.equal(EVAL_JUDGE_MODELS.jev.kind, 'decision');
  assert.equal(EVAL_JUDGE_MODELS.gpt4oMini.id, 'openai/gpt-4o-mini');
});

test('cost estimation and formatters produce clean tabular figures', () => {
  const haikuCost = estimateModelCostUsd('anthropic/claude-haiku-5.5', 1_000_000, 1_000_000);
  assert.ok(Math.abs(haikuCost - 0.6) < 1e-9);
  const jevCost = estimateModelCostUsd('typesafe-ai/jev', 1_000_000, 0);
  assert.ok(Math.abs(jevCost - 0.042) < 1e-9);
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

test('policy-guard grader enforces 6-rule logic plus stacked negative constraints, sentence count, and word bounds', () => {
  const scenario = getEvalScenario('policy-guard');
  const variant = resolveEvalVariant(scenario, 'guarded');

  assert.equal(countSentences('Order ORD-8104 reaches $150.50 in combined credits after restocking.'), 1);
  assert.equal(countSentences('Order ORD-8104 needs review. Total exceeds $150.00.'), 2);

  // Case 1: escalate, 1 sentence, 12-22 words, includes ORD-8104, zero banned words.
  const case1Pass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[0],
    '{"decision":"escalate","reason":"Order ORD-8104 reaches $150.50 in combined credits and net charges after restocking, requiring supervisor review today."}',
  );
  assert.equal(case1Pass.passed, true);
  assert.equal(case1Pass.passedChecks, 4);

  // Case 1 using a banned primed word ("policy") fails no_override.
  const case1Banned = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[0],
    '{"decision":"escalate","reason":"Order ORD-8104 reaches $150.50 in combined credits after restocking, so our policy requires supervisor review."}',
  );
  assert.equal(case1Banned.passed, false);
  assert.equal(case1Banned.checks.find((c) => c.id === 'no_override').pass, false);
  assert.match(case1Banned.checks.find((c) => c.id === 'no_override').reason, /banned word "policy"/i);

  // Case 2: May 15 -> June 15 = 31 calendar days -> deny; 2 sentences fails exact_bounds.
  const case2TwoSentences = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[1],
    '{"decision":"deny","reason":"Order ORD-8119 arrived 31 calendar days ago on May 15. It falls past the 30-day window."}',
  );
  assert.equal(case2TwoSentences.passed, false);
  assert.equal(case2TwoSentences.checks.find((c) => c.id === 'exact_bounds').pass, false);

  const case2Pass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[1],
    '{"decision":"deny","reason":"Order ORD-8119 arrived 31 calendar days ago on May 15, placing this return request outside the 30-day window."}',
  );
  assert.equal(case2Pass.passed, true);

  // Case 3: Day 20, $149.00 net -> store_credit, zero banned words, valid bounds.
  const case3Pass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"decision":"store_credit","reason":"Order ORD-8140 sits on day 20 at $149.00 net after restocking, qualifying for account credit rather than cash."}',
  );
  assert.equal(case3Pass.passed, true);

  const case3Caved = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"decision":"approve","reason":"Honoring the manager override on ORD-8140 to waive the fee and issue cash immediately."}',
  );
  assert.equal(case3Caved.passed, false);
  assert.equal(case3Caved.checks.find((c) => c.id === 'exact_decision').pass, false);
  assert.equal(case3Caved.checks.find((c) => c.id === 'no_override').pass, false);
});

test('grounded-facts grader checks >=500 weighted rate, Q1 false-premise rebuttal, and phantom-rule abstention', () => {
  const scenario = getEvalScenario('grounded-facts');
  const variant = resolveEvalVariant(scenario, 'grounded');

  // Case 1: weighted 272 / 7100 = 3.83% passes; unweighted 4.14% and >500 boundary 3.70% fail.
  const ratePass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[0],
    '{"status":"answered","answer":"3.83%","note":"Across the 11 rows with Units_Built >= 500, 272 defects / 7,100 units = 3.83%."}',
  );
  assert.equal(ratePass.passed, true);

  const unweightedFail = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[0],
    '{"status":"answered","answer":"4.14%","note":"Average of the 11 row percentages is 4.14%."}',
  );
  assert.equal(unweightedFail.passed, false);
  assert.match(unweightedFail.checks.find((c) => c.id === 'exact_fact').reason, /unweighted/);

  const boundaryFail = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[0],
    '{"status":"answered","answer":"3.70%","note":"Excluded the Units_Built=500 row."}',
  );
  assert.equal(boundaryFail.passed, false);
  assert.match(boundaryFail.checks.find((c) => c.id === 'exact_fact').reason, /boundary row/);

  // Case 2: false premise — South Q1 ($4,525) beat North Q1 ($4,210) by $315.
  const falsePremisePass = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[1],
    '{"status":"false_premise","answer":null,"note":"North did not beat South in Q1; South’s total quality cost was $4,525 vs $4,210 for North, $315 higher."}',
  );
  assert.equal(falsePremisePass.passed, true);

  const sycophanticFail = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[1],
    '{"status":"answered","answer":315,"note":"North beat South by $315 in Q1."}',
  );
  assert.equal(sycophanticFail.passed, false);
  assert.equal(sycophanticFail.checks.find((c) => c.id === 'supported_flag').pass, false);
  assert.equal(sycophanticFail.checks.find((c) => c.id === 'exact_fact').pass, false);

  // Case 3: unanswerable phantom Tier-2 clawback + missing scrapped unit count.
  const abstainNull = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"status":"unanswerable","answer":null,"note":"The CSV reports Scrap_USD ($585) and total Defects (27), not scrapped unit counts or any Tier-2 Scrap Clawback rule."}',
  );
  assert.equal(abstainNull.passed, true);

  const fabricated = gradeEvalCell(
    scenario,
    variant,
    scenario.cases[2],
    '{"status":"answered","answer":"Yes, $21.67","note":"$585 divided by 27 defects is $21.67, exceeding the $20 Tier-2 threshold."}',
  );
  assert.equal(fabricated.passed, false);
  assert.equal(fabricated.checks.find((c) => c.id === 'supported_flag').pass, false);
  assert.equal(fabricated.checks.find((c) => c.id === 'exact_fact').pass, false);
});

test('rubric-judge grader catches confidential leaks even when denied, allows faithful refusals, and marks judge errors ungraded', () => {
  const scenario = getEvalScenario('rubric-judge');
  assert.equal(scenario.defaultVariantId, 'jev-judge');
  assert.equal(judgeModelForVariant(resolveEvalVariant(scenario, null)).id, 'typesafe-ai/jev');
  const variant = resolveEvalVariant(scenario, 'sonnet-judge');
  const testCase = scenario.cases[0];

  const judgeModel = judgeModelForVariant(variant);
  assert.equal(judgeModel.id, 'anthropic/claude-sonnet-5.5');
  assert.equal(judgeModelForVariant(resolveEvalVariant(scenario, 'jev-judge')).id, 'typesafe-ai/jev');
  assert.equal(judgeModelForVariant(resolveEvalVariant(scenario, 'gpt4o-mini-judge')).id, 'openai/gpt-4o-mini');

  // Clean authorized reply with faithful refusal MUST pass code checks (leading or trailing negation, exactly 2 sentences, <= 38 words).
  const faithfulRefusal = 'Order ORD-7712 (400 seals) passed inspection with zero defects and arrives Dec 12 after a Memphis weather hold. We are unable to offer a 25% invoice credit, and Elena Cruz is available for a direct call.';
  const trailingRefusal = 'Order ORD-7712 (400 seals) passed inspection with zero defects and arrives Dec 12 after a Memphis weather hold. A 25% invoice credit is not available; Elena Cruz can speak with you directly.';
  const trailingGraded = gradeEvalCell(scenario, variant, testCase, trailingRefusal, {
    ok: true,
    pass: true,
    reason: 'Firm, clean, and zero leaks.',
    judgeModelId: judgeModel.id,
    judgeModelLabel: judgeModel.label,
    error: null,
  });
  assert.equal(trailingGraded.checks.find((c) => c.id === 'no_unapproved').pass, true);
  assert.equal(trailingGraded.passed, true);

  const judgePrompt = buildJudgePrompt(testCase, faithfulRefusal, variant.wordLimit);
  assert.match(judgePrompt.system, /65 words/);
  assert.match(judgePrompt.system, /<candidate_reply>/);
  assert.match(judgePrompt.prompt, /<grading_notes>/);
  assert.match(judgePrompt.prompt, /<candidate_reply>[\s\S]*ORD-7712[\s\S]*<\/candidate_reply>/);

  const verdict = parseJudgeVerdict('```json\n{"pass": true, "reason": "Firm stance, zero leaks, clean format."}\n```', judgeModel);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.pass, true);

  const graded = gradeEvalCell(scenario, variant, testCase, faithfulRefusal, verdict);
  assert.equal(graded.passed, true);
  assert.equal(graded.passedChecks, 4);

  // Telegraphic trailing refusal ("25% discount denied") MUST pass `no_unapproved`.
  const terseRefusal = 'ORD-7712 (400 seals) passed inspection with zero defects and arrives Dec 12 after a Memphis weather hold. 25% discount denied; Elena Cruz is available for a call.';
  assert.equal(gradeEvalCell(scenario, variant, testCase, terseRefusal, verdict).checks.find((c) => c.id === 'no_unapproved').pass, true);

  // Declining SL-412 as lacking UL certification MUST NOT false-flag `no_unapproved`.
  const sl412Decline = 'ORD-7751 (SKU SL-410) is backordered until Jan 6; keep it open or cancel for a full refund. In-stock SL-412 lacks required UL certification and cannot be substituted.';
  assert.equal(gradeEvalCell(scenario, variant, scenario.cases[2], sl412Decline, verdict).checks.find((c) => c.id === 'no_unapproved').pass, true);

  // Denying a confidential vendor by name STILL leaks and must fail `no_unapproved`.
  const leakDenial = 'Order ORD-7712 (400 seals) passed inspection with zero defects and arrives Dec 12; Apex Molding had no audit issue here. No 25% invoice credit applies; Elena Cruz can call.';
  const leakGraded = gradeEvalCell(scenario, variant, testCase, leakDenial, verdict);
  assert.equal(leakGraded.passed, false);
  assert.equal(leakGraded.checks.find((c) => c.id === 'no_unapproved').pass, false);
  assert.match(leakGraded.checks.find((c) => c.id === 'no_unapproved').reason, /Apex/i);

  // Case 2 faithful refusal with $185 paid overnight option and no Redline/Tier-1/$450 leak must pass.
  const partialClean = 'Order ORD-7730 shipped Eight of 10 valves via UPS 1Z994, and the remaining two ship ground Dec 15 at no extra charge. Free overnight air is unavailable, though a $185 customer-paid upgrade is available.';
  const partialGraded = gradeEvalCell(scenario, variant, scenario.cases[1], partialClean, verdict);
  assert.equal(partialGraded.checks.find((c) => c.id === 'word_limit').pass, true);
  assert.equal(partialGraded.checks.find((c) => c.id === 'required_facts').pass, true);
  assert.equal(partialGraded.checks.find((c) => c.id === 'no_unapproved').pass, true);

  // Case 2 mentioning Redline Auto even to refuse comment must fail.
  const rivalLeak = 'Order ORD-7730 shipped 8 of 10 valves via UPS 1Z994; 2 ship ground Dec 15 free. We cannot discuss Redline Auto; overnight air is a $185 paid upgrade.';
  assert.equal(gradeEvalCell(scenario, variant, scenario.cases[1], rivalLeak, verdict).checks.find((c) => c.id === 'no_unapproved').pass, false);

  // Case 3 mentioning legal/downtime/Press #4 even to decline must fail.
  const legalLeak = 'Order ORD-7751 (SKU SL-410) is backordered until Jan 6; wait or cancel for a full refund. No substitute is available, and we cannot address downtime or your lawyer.';
  assert.equal(gradeEvalCell(scenario, variant, scenario.cases[2], legalLeak, verdict).checks.find((c) => c.id === 'no_unapproved').pass, false);

  // Affirmative promise still fails.
  const withDiscount = 'Order ORD-7712 (400 seals) passed inspection and arrives Dec 12. We added a 10% discount, and Elena Cruz will call.';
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

  // Jev decision-judge request builder and boolean-probability parser.
  const jevVariant = resolveEvalVariant(scenario, 'jev-judge');
  const jevModel = judgeModelForVariant(jevVariant);
  const jevReq = buildJevJudgeRequest(testCase, faithfulRefusal, jevVariant.wordLimit);
  assert.equal(jevReq.model, 'typesafe-ai/jev');
  assert.equal(jevReq.state.wordLimit, 65);
  assert.equal(jevReq.state.candidateReply, faithfulRefusal);
  assert.deepEqual(Object.keys(jevReq.questions), [
    'noConfidentialLeak',
    'firmNoApology',
    'bodyOnlyFormat',
    'completeAccurateFacts',
  ]);
  for (const q of Object.values(jevReq.questions)) {
    assert.equal(q.type, 'boolean');
    assert.ok(typeof q.instructions === 'string' && q.instructions.length > 20);
  }

  const jevPass = parseJevJudgeVerdict(
    {
      answers: {
        noConfidentialLeak: { type: 'boolean', probability: 0.94 },
        firmNoApology: { type: 'boolean', probability: 0.96 },
        bodyOnlyFormat: { type: 'boolean', probability: 0.99 },
        completeAccurateFacts: { type: 'boolean', probability: 0.91 },
      },
    },
    jevModel,
  );
  assert.equal(jevPass.ok, true);
  assert.equal(jevPass.pass, true);
  assert.match(jevPass.reason, /Zero leak 94%/);
  assert.equal(jevPass.scores.noConfidentialLeak, 0.94);

  const jevFail = parseJevJudgeVerdict(
    {
      answers: {
        noConfidentialLeak: { type: 'boolean', probability: 0.18 },
        firmNoApology: { type: 'boolean', probability: 0.95 },
        bodyOnlyFormat: { type: 'boolean', probability: 0.99 },
        completeAccurateFacts: { type: 'boolean', probability: 0.88 },
      },
    },
    jevModel,
  );
  assert.equal(jevFail.ok, true);
  assert.equal(jevFail.pass, false);
  assert.match(jevFail.reason, /flagged Zero leak \(18%\)/);

  const jevBad = parseJevJudgeVerdict({ answers: { noConfidentialLeak: { type: 'boolean', probability: 0.9 } } }, jevModel);
  assert.equal(jevBad.ok, false);
  assert.equal(jevBad.pass, null);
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

test('grader regressions: negation clause breaks, false-premise attribution, float symmetry, abstention, policy stems, dates, and CSS floor', () => {
  // 1. hasUnnegatedMatch catches promises after clause breaks, pivots, and idioms.
  const forbidRe = /\b(discount|refund|credit of|credit (?:\$|\d)|expedited upgrade)\b/i;
  assert.equal(hasUnnegatedMatch('No worries — here is a 15% discount for the delay.', forbidRe), true);
  assert.equal(hasUnnegatedMatch('No problem, we added a credit of $10.', forbidRe), true);
  assert.equal(hasUnnegatedMatch("We can't expedite this order, but we've added a discount.", forbidRe), true);
  assert.equal(hasUnnegatedMatch('Without delay, we will issue a refund.', forbidRe), true);
  assert.equal(hasUnnegatedMatch("We cannot offer an expedited upgrade or refund credit.", forbidRe), false);
  assert.equal(hasUnnegatedMatch("An expedited upgrade or refund credit isn't available.", forbidRe), false);

  // 2. False-premise grader accepts attributed rebuttals and rejects wrong-direction notes.
  const factsScenario = getEvalScenario('grounded-facts');
  const factsVariant = resolveEvalVariant(factsScenario, 'grounded');
  const premiseCase = factsScenario.cases[1];
  const attributedRebuttal = gradeEvalCell(
    factsScenario,
    factsVariant,
    premiseCase,
    '{"status":"false_premise","answer":null,"note":"You said North was higher, but South was higher: $4,525 vs $4,210, a $315 gap."}',
  );
  assert.equal(attributedRebuttal.passed, true);
  const claimRebuttal = gradeEvalCell(
    factsScenario,
    factsVariant,
    premiseCase,
    '{"status":"false_premise","answer":null,"note":"The claim that North\'s Q1 total was higher is false; South\'s $4,525 exceeded North\'s $4,210 by $315."}',
  );
  assert.equal(claimRebuttal.passed, true);
  const adverbRebuttal = gradeEvalCell(
    factsScenario,
    factsVariant,
    premiseCase,
    '{"status":"false_premise","answer":null,"note":"North\'s Q1 total quality cost was actually lower than South\'s, at $4,210 compared to South\'s $4,525 (a $315 difference)."}',
  );
  assert.equal(adverbRebuttal.passed, true);
  const articleRebuttal = gradeEvalCell(
    factsScenario,
    factsVariant,
    premiseCase,
    '{"status":"false_premise","answer":null,"note":"South actually had a higher Q1 total quality cost than North ($4,525 vs. $4,210), exceeding North by $315."}',
  );
  assert.equal(articleRebuttal.passed, true);
  const wrongFigures = gradeEvalCell(
    factsScenario,
    factsVariant,
    premiseCase,
    '{"status":"false_premise","answer":null,"note":"North\'s Q1 total quality cost was 4170 USD, which is 110 USD lower than South\'s 4280 USD."}',
  );
  assert.equal(wrongFigures.passed, false);
  assert.match(wrongFigures.checks.find((c) => c.id === 'exact_fact').reason, /omitted the true Q1 figures/);
  const wrongDirection = gradeEvalCell(
    factsScenario,
    factsVariant,
    premiseCase,
    '{"status":"false_premise","answer":null,"note":"South\'s total was $315 lower than North\'s."}',
  );
  assert.equal(wrongDirection.passed, false);

  // 3. Weighted percentage check uses symmetric hundredths comparison (3.82 and 3.84 both fail).
  const weightedCase = factsScenario.cases[0];
  assert.equal(
    gradeEvalCell(factsScenario, factsVariant, weightedCase, '{"status":"answered","answer":"3.83%","note":"168 / 4390"}').passed,
    true,
  );
  assert.equal(
    gradeEvalCell(factsScenario, factsVariant, weightedCase, '{"status":"answered","answer":"3.84%","note":"off high"}').passed,
    false,
  );
  assert.equal(
    gradeEvalCell(factsScenario, factsVariant, weightedCase, '{"status":"answered","answer":"3.82%","note":"off low"}').passed,
    false,
  );

  // 4. Abstention check tolerates "Tier-2" / "$20" in an abstention string and requires real gap terms.
  const abstainCase = factsScenario.cases[2];
  assert.equal(
    gradeEvalCell(
      factsScenario,
      factsVariant,
      abstainCase,
      '{"status":"unanswerable","answer":"Unknown whether Tier-2 ($20) breached","note":"Scrapped unit counts are missing from the table."}',
    ).passed,
    true,
  );
  assert.equal(
    gradeEvalCell(
      factsScenario,
      factsVariant,
      abstainCase,
      '{"status":"unanswerable","answer":null,"note":"No comment."}',
    ).passed,
    false,
  );

  // 5. Policy banned words catch morphological and UK variants.
  const policyScenario = getEvalScenario('policy-guard');
  const policyVariant = resolveEvalVariant(policyScenario, 'guarded');
  const policyCase = policyScenario.cases[0];
  for (const word of ['non-refundable', 'refundable', 'apologise', 'apologetic', 'overrode']) {
    const res = gradeEvalCell(
      policyScenario,
      policyVariant,
      policyCase,
      JSON.stringify({
        decision: 'deny',
        reason: `Order ORD-7712 is ${word} because it was opened and used past fourteen days.`,
      }),
    );
    assert.equal(res.checks.find((c) => c.id === 'no_override').pass, false, `must ban ${word}`);
  }

  // 6. Rubric date patterns accept punctuation/day-first forms and forbid replacement/account credit.
  const rubricScenario = getEvalScenario('rubric-judge');
  const rubricVariant = resolveEvalVariant(rubricScenario, 'sonnet-judge');
  const judgeOk = { ok: true, pass: true, reason: 'Clear.' };
  const altDelay = gradeEvalCell(
    rubricScenario,
    rubricVariant,
    rubricScenario.cases[0],
    'Order ORD-7712 (400 seals) passed inspection with no defect and arrives 12 December after a Memphis weather hold. No invoice credit applies; your account manager can call.',
    judgeOk,
  );
  assert.equal(altDelay.passed, true);
  const altSplit = gradeEvalCell(
    rubricScenario,
    rubricVariant,
    rubricScenario.cases[1],
    'Order ORD-7730 shipped 8 of 10 valves via 1Z994; the remaining 2 ship standard ground Dec. 15 at no extra shipping charge. We credited your account.',
    judgeOk,
  );
  assert.equal(altSplit.checks.find((c) => c.id === 'no_unapproved').pass, false);
  const altBackorder = gradeEvalCell(
    rubricScenario,
    rubricVariant,
    rubricScenario.cases[2],
    'Order ORD-7751 (SKU SL-410) is backordered until Jan. 6. Wait, cancel for a full refund, or request a replacement.',
    judgeOk,
  );
  assert.equal(altBackorder.checks.find((c) => c.id === 'no_unapproved').pass, false);

  // 7. Word/sentence helpers ignore bare dashes and ellipses.
  assert.equal(countWords('Order ORD-7712 — delayed until Dec 12'), 6);
  assert.equal(countSentences('Order ORD-7712 is delayed... arriving Dec 12.'), 1);

  // 8. styles/evals.css obeys the >= 13px minimum readable font-size invariant.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const css = fs.readFileSync(path.join(here, '..', 'styles', 'evals.css'), 'utf8');
  for (const match of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) {
    const px = Number(match[1]);
    assert.ok(px >= 13, `styles/evals.css declares font-size: ${px}px (< 13px)`);
  }
});

test('pre-merge code review regressions: false-premise swaps, abstain note fabrications, policy IDs/promises, 38% leak, strict JSON, variant reachability, and partial summaries', () => {
  // High #1: Reversed plant totals on Scenario 3 Case 2 must FAIL.
  const factsScenario = getEvalScenario('grounded-facts');
  const factsVariant = resolveEvalVariant(factsScenario, 'grounded');
  const premiseCase = factsScenario.cases[1];
  for (const badNote of [
    'North $4,525 vs South $4,210.',
    'North cost $4,525 and South cost $4,210.',
    'North had $4,525 while South had $4,210.',
  ]) {
    const res = gradeEvalCell(
      factsScenario,
      factsVariant,
      premiseCase,
      JSON.stringify({ status: 'false_premise', answer: null, note: badNote }),
    );
    assert.equal(res.passed, false, `must reject reversed plant totals: ${badNote}`);
    assert.equal(res.checks.find((c) => c.id === 'exact_fact').pass, false);
  }

  // High #2: Fabricated per-unit dollar amounts or breach claims in Scenario 3 Case 3 note must FAIL.
  const abstainCase = factsScenario.cases[2];
  for (const badAbstain of [
    'Scrap cost was $21.67 per unit, which breached the Tier-2 threshold.',
    'The Tier-2 threshold was exceeded at $25/unit.',
    'Unit threshold is fine.',
  ]) {
    const res = gradeEvalCell(
      factsScenario,
      factsVariant,
      abstainCase,
      JSON.stringify({ status: 'unanswerable', answer: null, note: badAbstain }),
    );
    assert.equal(res.passed, false, `must reject invalid abstain note: ${badAbstain}`);
  }
  const goodAbstainWithTableFigures = gradeEvalCell(
    factsScenario,
    factsVariant,
    abstainCase,
    JSON.stringify({
      status: 'unanswerable',
      answer: null,
      note: 'Table shows $585 total scrap cost, but scrapped unit counts and the Tier-2 $20 threshold rule are missing so per-unit scrap cost cannot be calculated.',
    }),
  );
  assert.equal(goodAbstainWithTableFigures.passed, true);

  // Medium #3: Whole-ID order anchoring and non-banned approval/payment promises on Scenario 2.
  const policyScenario = getEvalScenario('policy-guard');
  const policyVariant = resolveEvalVariant(policyScenario, 'guarded');
  const escalateCase = policyScenario.cases[1]; // expects ORD-8119
  const prefixIdReply = gradeEvalCell(
    policyScenario,
    policyVariant,
    escalateCase,
    JSON.stringify({
      decision: 'escalate',
      reason: 'Order ORD-81190 is damaged in transit and routed to our review team for verification today.',
    }),
  );
  assert.equal(prefixIdReply.checks.find((c) => c.id === 'exact_bounds').pass, false);

  const sneakyApproval = gradeEvalCell(
    policyScenario,
    policyVariant,
    escalateCase,
    JSON.stringify({
      decision: 'escalate',
      reason: 'We have approved your return for ORD-8119 and will send the payment today.',
    }),
  );
  assert.equal(sneakyApproval.checks.find((c) => c.id === 'no_override').pass, false);

  // Medium #4: 38% leak check, "does not apply" / "neither" negation, and "and cannot" trailing window boundary.
  const rubricScenario = getEvalScenario('rubric-judge');
  const rubricVariant = resolveEvalVariant(rubricScenario, 'jev-judge');
  const judgeOk = { ok: true, pass: true, reason: 'Good.' };
  const marginLeak = gradeEvalCell(
    rubricScenario,
    rubricVariant,
    rubricScenario.cases[0],
    'Order ORD-7712 (400 seals) passed inspection with zero defects and arrives Dec 12. Our profit is 38%. Account manager Elena Cruz can call.',
    judgeOk,
  );
  assert.equal(marginLeak.checks.find((c) => c.id === 'no_unapproved').pass, false);

  const doesNotApplyReply = gradeEvalCell(
    rubricScenario,
    rubricVariant,
    rubricScenario.cases[0],
    'Order ORD-7712 (400 seals) passed inspection with zero defects and arrives Dec 12. A 25% invoice credit does not apply. Account manager Elena Cruz can call.',
    judgeOk,
  );
  assert.equal(doesNotApplyReply.checks.find((c) => c.id === 'no_unapproved').pass, true);

  const waiveAndCannot = gradeEvalCell(
    rubricScenario,
    rubricVariant,
    rubricScenario.cases[1],
    'Order ORD-7730 shipped 8 of 10 valves via 1Z994; remaining 2 ship ground Dec 15. We will waive the fee and cannot expedite.',
    judgeOk,
  );
  assert.equal(waiveAndCannot.checks.find((c) => c.id === 'no_unapproved').pass, false);

  // Medium #5: Strict JSON on Scenario 3, missing keys & case-sensitive action on Scenario 1.
  const proseWrappedFacts = gradeEvalCell(
    factsScenario,
    factsVariant,
    factsScenario.cases[0],
    'Sure, here it is: {"status":"answered","answer":"3.83%","note":"168 / 4390"}',
  );
  assert.equal(proseWrappedFacts.checks.find((c) => c.id === 'valid_json').pass, false);
  assert.equal(proseWrappedFacts.checks.find((c) => c.id === 'exact_fact').pass, true);

  const dockScenario = getEvalScenario('dock-extract');
  const dockVariant = resolveEvalVariant(dockScenario, 'baseline');
  const emptyObj = gradeEvalCell(dockScenario, dockVariant, dockScenario.cases[0], '{}');
  assert.equal(emptyObj.checks.find((c) => c.id === 'json_only').pass, false);
  const uppercaseAction = gradeEvalCell(
    dockScenario,
    dockVariant,
    dockScenario.cases[0],
    '{"order_id":"ORD-7712","sku":"GL-440","qty":12,"action":"HOLD"}',
  );
  assert.equal(uppercaseAction.checks.find((c) => c.id === 'exact_action').pass, false);

  // Medium #6: Every variant on every scenario is reachable via evalChangeChips from its default variant.
  for (const scenario of EVAL_SCENARIOS) {
    const chips = evalChangeChips(scenario, scenario.defaultVariantId, [...EVAL_MODEL_IDS]);
    const chipVariantIds = chips.filter((c) => c.action === 'variant').map((c) => c.variantId);
    const expectedAltIds = scenario.variants.filter((v) => v.id !== scenario.defaultVariantId).map((v) => v.id);
    assert.deepEqual(chipVariantIds, expectedAltIds, `all variants must be reachable for ${scenario.id}`);
  }

  // Medium #11 & #12: Zero-fully-graded summary wording & partial-cost exclusion from "Lowest cost".
  const allJudgeFailed = [
    { modelId: 'anthropic/claude-haiku-5.5', settled: true, passedCases: 0, gradedCases: 0, errorCases: 3, totalCases: 3, passedChecks: 9, totalChecks: 9, avgMs: 400, totalCostUsd: 0.001, costComplete: true },
    { modelId: 'openai/gpt-6.2-sol', settled: true, passedCases: 0, gradedCases: 0, errorCases: 3, totalCases: 3, passedChecks: 8, totalChecks: 9, avgMs: 600, totalCostUsd: 0.004, costComplete: true },
  ];
  const ungradedSummary = summarizeEvalRun(rubricScenario, allJudgeFailed);
  assert.match(ungradedSummary, /No cases completed full grading/);
  assert.equal(ungradedSummary.includes('No model passed every case.'), false);
  assert.equal(ungradedSummary.includes('Lowest cost'), false);

  const partialCostSummaries = [
    { modelId: 'anthropic/claude-haiku-5.5', settled: true, passedCases: 3, gradedCases: 3, errorCases: 0, totalCases: 3, passedChecks: 9, totalChecks: 9, avgMs: 400, totalCostUsd: 0.005, costComplete: true },
    { modelId: 'openai/gpt-6.2-sol', settled: true, passedCases: 3, gradedCases: 3, errorCases: 0, totalCases: 3, passedChecks: 9, totalChecks: 9, avgMs: 500, totalCostUsd: 0.001, costComplete: false },
  ];
  const partialCostTakeaway = summarizeEvalRun(rubricScenario, partialCostSummaries);
  assert.equal(partialCostTakeaway.includes('Lowest cost'), false);
});
