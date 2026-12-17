import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROMPT_DEFAULT_TEMPERATURE,
  PROMPT_EXAMPLES,
  PROMPT_MAX_TOKENS,
  PROMPT_MODEL,
  PROMPT_SAMPLES,
  PROMPT_SYSTEM_MAX,
  PROMPT_TOP_LOGPROBS,
  PROMPT_USER_MAX,
  VOICE_PRESETS,
  buildLaneMessages,
  buildLaneRequest,
  buildPromptReceipt,
  combineUsage,
  compareLanes,
  compareWithPrevious,
  displayToken,
  estimateTokens,
  exampleById,
  firstTokenSummary,
  formatForkLabel,
  formatPct,
  promptVerdict,
  summarizeLane,
  validatePromptBody,
} from './promptLab.js';

function makeToken(token, prob, alts = {}) {
  const lp = Math.log(prob);
  const top = { [token]: lp };
  for (const [k, p] of Object.entries(alts)) {
    top[k] = Math.log(p);
  }
  return { token, logprob: lp, top_logprobs: top };
}

test('Prompt examples cover pizza voice and three business cases with no shouting or chance words', () => {
  assert.equal(PROMPT_EXAMPLES.length, 4);
  assert.equal(PROMPT_EXAMPLES[0].id, 'pizza-voice');
  assert.equal(PROMPT_EXAMPLES[0].userPrompt, 'The best pizza topping is');
  assert.equal(PROMPT_EXAMPLES[0].leftSystem, '');
  assert.equal(PROMPT_EXAMPLES[0].rightLabel, 'Gordon Ramsay');
  assert.ok(PROMPT_EXAMPLES[0].changes.some((c) => c.rightLabel === VOICE_PRESETS.shakespeare.label));
  assert.ok(PROMPT_EXAMPLES[0].changes.some((c) => c.rightLabel === VOICE_PRESETS.hunterSThompson.label));

  const chance = /\b(dice|die|coin|roll(ed|s|ing)?|gambl\w*|bet(s|ting)?|lotter\w*|toss-?up)\b/i;
  for (const ex of PROMPT_EXAMPLES) {
    assert.equal(exampleById(ex.id), ex);
    const json = JSON.stringify(ex);
    assert.equal(json.includes('!'), false, `${ex.id} must not use exclamation points`);
    assert.equal(chance.test(json), false, `${ex.id} must not use chance-game wording`);
    assert.ok(ex.userPrompt.length <= PROMPT_USER_MAX);
    assert.ok(ex.leftSystem.length <= PROMPT_SYSTEM_MAX);
    assert.ok(ex.rightSystem.length <= PROMPT_SYSTEM_MAX);
    assert.ok(ex.changes.length >= 2);
  }
  assert.equal(exampleById('missing'), null);
});

test('validatePromptBody enforces fields, lengths, and temperature bounds', () => {
  assert.equal(validatePromptBody(null).ok, false);
  assert.equal(validatePromptBody([]).ok, false);
  assert.equal(validatePromptBody({ userPrompt: '   ' }).ok, false);
  assert.equal(validatePromptBody({ userPrompt: 'hi', tools: true }).ok, false);
  assert.equal(validatePromptBody({ userPrompt: 'a'.repeat(PROMPT_USER_MAX + 1) }).ok, false);
  assert.equal(validatePromptBody({ userPrompt: 'hi', rightSystem: 'b'.repeat(PROMPT_SYSTEM_MAX + 1) }).ok, false);
  assert.equal(validatePromptBody({ userPrompt: 'hi', leftSystem: 123 }).ok, false);

  const ok = validatePromptBody({
    userPrompt: '  The best pizza topping is  ',
    leftSystem: '  ',
    rightSystem: '  Be concise.  ',
    temperature: 1.4,
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value, {
    userPrompt: 'The best pizza topping is',
    leftSystem: '',
    rightSystem: 'Be concise.',
    temperature: 1.4,
  });

  const clamped = validatePromptBody({ userPrompt: 'hi', temperature: 99 });
  assert.equal(clamped.ok, true);
  assert.equal(clamped.value.temperature <= 2, true);

  const defaultTemp = validatePromptBody({ userPrompt: 'hi' });
  assert.equal(defaultTemp.value.temperature, PROMPT_DEFAULT_TEMPERATURE);

  const nullTemp = validatePromptBody({ userPrompt: 'hi', temperature: null });
  assert.equal(nullTemp.ok, true);
  assert.equal(nullTemp.value.temperature, PROMPT_DEFAULT_TEMPERATURE);

  for (const bad of ['', false, true, '1.0', NaN, Infinity]) {
    const res = validatePromptBody({ userPrompt: 'hi', temperature: bad });
    assert.equal(res.ok, false, `expected temperature=${JSON.stringify(bad)} to be rejected`);
  }
});

test('buildLaneMessages omits empty system prompts and buildLaneRequest requests streaming, logprobs and n=3', () => {
  assert.deepEqual(buildLaneMessages('', 'Hello'), [{ role: 'user', content: 'Hello' }]);
  assert.deepEqual(buildLaneMessages('   ', 'Hello'), [{ role: 'user', content: 'Hello' }]);
  assert.deepEqual(buildLaneMessages('Be brief.', 'Hello'), [
    { role: 'system', content: 'Be brief.' },
    { role: 'user', content: 'Hello' },
  ]);

  const req = buildLaneRequest('Be brief.', 'Hello', 1.2);
  assert.equal(req.model, PROMPT_MODEL);
  assert.equal(req.n, PROMPT_SAMPLES);
  assert.equal(req.max_tokens, PROMPT_MAX_TOKENS);
  assert.equal(req.logprobs, true);
  assert.equal(req.top_logprobs, PROMPT_TOP_LOGPROBS);
  assert.equal(req.temperature, 1.2);
  assert.equal(req.stream, true);
  assert.deepEqual(req.stream_options, { include_usage: true });
  assert.equal(req.messages.length, 2);
});

test('summarizeLane, compareLanes, and compareWithPrevious report opening shift, variation, and fork', () => {
  const baselineCompletions = [
    {
      content: 'Pepperoni is classic.',
      tokenProbabilities: [
        makeToken('Pepperoni', 0.35, { ' Cheese': 0.28, ' Mushroom': 0.15 }),
        makeToken(' is', 0.5),
        makeToken(' classic', 0.3),
      ],
    },
    {
      content: 'Cheese wins.',
      tokenProbabilities: [
        makeToken('Cheese', 0.28, { Pepperoni: 0.35 }),
        makeToken(' wins', 0.4),
      ],
    },
    {
      content: 'Mushroom works.',
      tokenProbabilities: [
        makeToken('Mushroom', 0.15, { Pepperoni: 0.35 }),
        makeToken(' works', 0.35),
      ],
    },
  ];

  const tightCompletions = [
    {
      content: 'Status: Cleared',
      tokenProbabilities: [
        makeToken('Status', 0.96, { 'Line': 0.02 }),
        makeToken(':', 0.99),
        makeToken(' Cleared', 0.85),
      ],
    },
    {
      content: 'Status: Cleared',
      tokenProbabilities: [
        makeToken('Status', 0.96, { 'Line': 0.02 }),
        makeToken(':', 0.99),
        makeToken(' Cleared', 0.85),
      ],
    },
    {
      content: 'Status: Cleared',
      tokenProbabilities: [
        makeToken('Status', 0.96, { 'Line': 0.02 }),
        makeToken(':', 0.99),
        makeToken(' Cleared', 0.85),
      ],
    },
  ];

  const left = summarizeLane(baselineCompletions, 0);
  const right = summarizeLane(tightCompletions, 0);
  assert.equal(left.forkIndex, 0);
  assert.equal(right.forkIndex, -1);
  assert.equal(left.firstToken.top.label, 'Pepperoni');
  assert.equal(right.firstToken.top.label, 'Status');
  assert.ok(right.meanPerplexity < left.meanPerplexity);

  const cmp = compareLanes(left, right);
  assert.equal(cmp.opening.shifted, true);
  assert.equal(cmp.variation.tone, 'tighter');
  assert.equal(cmp.variation.badge, 'Tighter odds');
  assert.equal(cmp.fork.left, 'Forked on token 1');
  assert.equal(cmp.fork.right, 'All 3 matched');

  const diffLine = compareWithPrevious(
    { summary: left, rightSystem: 'Old prompt', userPrompt: 'Pizza', temperature: 1, status: 'done' },
    { summary: right, rightSystem: 'Return Status:', userPrompt: 'Pizza', temperature: 1, status: 'done' },
  );
  assert.match(diffLine, /Compared to your previous run:/);
  assert.match(diffLine, /Status/);

  // Identical reruns and stopped runs do not claim an edit moved the odds.
  assert.equal(
    compareWithPrevious(
      { summary: left, rightSystem: 'Same', userPrompt: 'Pizza', temperature: 1, status: 'done' },
      { summary: right, rightSystem: 'Same', userPrompt: 'Pizza', temperature: 1, status: 'done' },
    ),
    null,
  );
  assert.equal(
    compareWithPrevious(
      { summary: left, rightSystem: 'Old', userPrompt: 'Pizza', temperature: 1, status: 'stopped' },
      { summary: right, rightSystem: 'New', userPrompt: 'Pizza', temperature: 1, status: 'done' },
    ),
    null,
  );

  // Opening comparison uses the highest-probability candidate at token 1, not the sampled token.
  const sampledRunnerUp = [
    {
      content: 'Cheese wins.',
      tokenProbabilities: [
        makeToken('Cheese', 0.25, { Pepperoni: 0.45 }),
        makeToken(' wins', 0.6),
      ],
    },
    {
      content: 'Pepperoni wins.',
      tokenProbabilities: [
        makeToken('Pepperoni', 0.45, { Cheese: 0.25 }),
        makeToken(' wins', 0.6),
      ],
    },
  ];
  const topRunnerSummary = summarizeLane(sampledRunnerUp, 0);
  assert.equal(topRunnerSummary.firstToken.top.label, 'Pepperoni');
  assert.equal(compareLanes(left, topRunnerSummary).opening.shifted, false);

  // Empty active reply tab falls back to another non-empty reply without throwing.
  const partialEmpty = [
    { content: 'Pepperoni is classic.', tokenProbabilities: [makeToken('Pepperoni', 0.5)] },
    { content: '', tokenProbabilities: [] },
    { content: '', tokenProbabilities: [] },
  ];
  const partialSummary = summarizeLane(partialEmpty, 1);
  assert.ok(partialSummary);
  assert.equal(partialSummary.completedCount, 1);
  assert.equal(partialSummary.forkIndex, null);
  assert.equal(formatForkLabel(partialSummary.forkIndex, partialSummary.completedCount), 'Only 1 reply came back');

  const verdict = promptVerdict({
    leftSystem: '',
    rightSystem: 'Return Status:',
    comparison: cmp,
    temperature: 1.0,
  });
  assert.equal(verdict.kind, 'ok');
  assert.match(verdict.title, /tightened the odds/i);

  const highTempVerdict = promptVerdict({
    leftSystem: 'Summarize.',
    rightSystem: 'Return Status:',
    comparison: cmp,
    temperature: 1.4,
  });
  assert.equal(highTempVerdict.kind, 'amber');
});

test('helper formatters and receipt builder handle edge cases cleanly', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('hello world'), 3);
  assert.equal(displayToken('\n'), '↵');
  assert.equal(displayToken(' '), '␣');
  assert.equal(displayToken(' Listen'), 'Listen');
  assert.equal(formatForkLabel(-1, 3), 'All 3 matched');
  assert.equal(formatForkLabel(-1, 1), 'Only 1 reply came back');
  assert.equal(formatForkLabel(null, 1), 'Only 1 reply came back');
  assert.equal(formatForkLabel(0, 3), 'Forked on token 1');
  assert.equal(formatForkLabel(1, 3), 'Matched 1 token, then forked');
  assert.equal(formatForkLabel(5, 3), 'Matched 5 tokens, then forked');
  assert.equal(formatPct(99.8), '99%+');
  assert.equal(formatPct(0.4), '<1%');
  assert.equal(formatPct(42.3), '42%');
  assert.equal(firstTokenSummary([], 0), null);

  const usage = combineUsage(
    { prompt_tokens: 20, completion_tokens: 60 },
    { prompt_tokens: 55, completion_tokens: 80, prompt_tokens_details: { cached_tokens: 16 } },
  );
  assert.equal(usage.prompt_tokens, 75);
  assert.equal(usage.completion_tokens, 140);
  assert.equal(usage.prompt_tokens_details.cached_tokens, 16);

  const receipt = buildPromptReceipt({
    status: 'done',
    model: PROMPT_MODEL,
    durationMs: 1420,
    totalUsage: usage,
    left: { status: 'done' },
    right: { status: 'done' },
  });
  assert.equal(receipt.model, PROMPT_MODEL);
  assert.equal(receipt.time, '1420 ms');
  assert.equal(receipt.tokens, '75 in · 140 out (2 parallel)');
  assert.ok(receipt.cost && receipt.cost !== '$0', `expected non-zero formatted cost, got ${receipt.cost}`);
  assert.match(receipt.cost, /cent|\$/);

  const singleLaneReceipt = buildPromptReceipt({
    status: 'done',
    model: PROMPT_MODEL,
    durationMs: 900,
    totalUsage: { prompt_tokens: 20, completion_tokens: 60 },
    left: { status: 'done' },
    right: { status: 'error' },
  });
  assert.equal(singleLaneReceipt.tokens, '20 in · 60 out (1 of 2 lanes)');
});
