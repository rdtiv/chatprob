import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPromptEvent,
  closePromptRun,
  failPromptRun,
  laneMessage,
  startPromptRun,
  stopPromptRun,
} from './promptSession.js';

test('promptSession streams both lanes in parallel and finishes cleanly', () => {
  let run = startPromptRun({
    userPrompt: 'The best pizza topping is',
    leftLabel: 'Baseline',
    leftSystem: '',
    rightLabel: 'Gordon Ramsay',
    rightSystem: 'Respond as Chef Gordon Ramsay.',
    temperature: 1.0,
  });

  assert.equal(run.status, 'running');
  assert.equal(run.left.completions.length, 3);
  assert.equal(run.right.completions.length, 3);

  run = applyPromptEvent(run, {
    type: 'meta',
    model: 'gpt-4o-mini',
    temperature: 1.0,
    requests: { left: { messages: [] }, right: { messages: [] } },
  });
  assert.ok(run.requests);

  run = applyPromptEvent(run, {
    type: 'delta',
    lane: 'left',
    index: 0,
    text: 'Pepperoni',
    tokens: [{ token: 'Pepperoni', logprob: -0.9, top_logprobs: { Pepperoni: -0.9 } }],
  });
  run = applyPromptEvent(run, {
    type: 'delta',
    lane: 'right',
    index: 0,
    text: 'Listen',
    tokens: [{ token: 'Listen', logprob: -0.4, top_logprobs: { Listen: -0.4 } }],
  });

  assert.equal(run.left.completions[0].content, 'Pepperoni');
  assert.equal(run.right.completions[0].content, 'Listen');
  assert.equal(laneMessage(run.left, 0, run).isStreaming, true);

  run = applyPromptEvent(run, {
    type: 'lane_done',
    lane: 'left',
    durationMs: 900,
    usage: { prompt_tokens: 12, completion_tokens: 30 },
  });
  run = applyPromptEvent(run, {
    type: 'lane_done',
    lane: 'right',
    durationMs: 1100,
    usage: { prompt_tokens: 35, completion_tokens: 45 },
  });
  run = applyPromptEvent(run, {
    type: 'done',
    durationMs: 1120,
  });

  assert.equal(run.status, 'done');
  assert.equal(run.left.status, 'done');
  assert.equal(run.right.status, 'done');
  assert.equal(run.totalUsage.prompt_tokens, 47);
  assert.equal(run.totalUsage.completion_tokens, 75);
  assert.equal(laneMessage(run.right, 0, run).isStreaming, false);
});

test('stopPromptRun, failPromptRun, and closePromptRun handle aborts and errors', () => {
  const fresh = startPromptRun({
    userPrompt: 'Hello',
    leftLabel: 'Baseline',
    leftSystem: '',
    rightLabel: 'Custom',
    rightSystem: 'Be concise.',
    temperature: 1.0,
  });

  const stopped = stopPromptRun(fresh);
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.left.status, 'stopped');
  assert.equal(stopped.right.status, 'stopped');

  const failed = failPromptRun(fresh, 'Rate limit reached.');
  assert.equal(failed.status, 'error');
  assert.equal(failed.error, 'Rate limit reached.');

  const closedEmpty = closePromptRun(fresh);
  assert.equal(closedEmpty.status, 'error');

  const partial = applyPromptEvent(fresh, {
    type: 'delta',
    lane: 'left',
    index: 0,
    text: 'Hi',
    tokens: [],
  });
  const closedPartial = closePromptRun(partial);
  assert.equal(closedPartial.status, 'done');
});
