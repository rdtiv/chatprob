import test from 'node:test';
import assert from 'node:assert/strict';
import { getDataset } from './codeDatasets.js';
import { buildFlowStages } from './codeFlow.js';

const DATASET = getDataset('support-weeks');

test('preview flow renders four idle stages and clear data-boundary labels', () => {
  const flow = buildFlowStages(DATASET, null);
  assert.equal(flow.mode, 'preview');
  assert.equal(flow.stages.length, 4);
  assert.deepEqual(flow.connectors, ['4 rows + ask', 'TypeScript', 'JSON only']);
  assert.equal(flow.stages[0].clickable, true);
  assert.equal(flow.stages[1].clickable, false);
  assert.equal(flow.stages[0].detail, '48 rows on server');
});

test('live flow advances active state across code, sandbox, and markdown phases', () => {
  const codeLive = buildFlowStages(DATASET, {
    live: true,
    livePhase: 'code',
    typescript: 'function analyze() {',
    rowCount: 48,
  });
  assert.equal(codeLive.mode, 'live');
  assert.equal(codeLive.stages[1].status, 'active');
  assert.equal(codeLive.stages[2].status, 'idle');

  const sandboxLive = buildFlowStages(DATASET, {
    live: true,
    livePhase: 'running',
    typescript: 'function analyze() { return {}; }',
    rowCount: 48,
  });
  assert.equal(sandboxLive.stages[1].status, 'done');
  assert.equal(sandboxLive.stages[2].status, 'active');

  const noteLive = buildFlowStages(DATASET, {
    live: true,
    livePhase: 'markdown',
    typescript: 'function analyze() { return {}; }',
    output: { total: 48 },
    markdown: 'Week 8',
    rowCount: 48,
    sandboxMs: 2,
  });
  assert.equal(noteLive.stages[2].status, 'done');
  assert.equal(noteLive.stages[3].status, 'active');
});

test('completed recap shows timings, tokens, and verified or replaced grounding status', () => {
  const verified = buildFlowStages(DATASET, {
    live: false,
    typescript: 'function analyze() { return { week8: 266 }; }',
    output: { week8: 266 },
    markdown: 'Week 8 hit 266.',
    markdownSource: 'model',
    rowCount: 48,
    timing: { codeMs: 920, sandboxMs: 2, narrativeMs: 640 },
    usage: {
      rounds: [
        { prompt_tokens: 510, completion_tokens: 100 },
        { prompt_tokens: 220, completion_tokens: 60 },
      ],
    },
  });
  assert.equal(verified.mode, 'recap');
  assert.deepEqual(verified.stages.map((s) => s.status), ['done', 'done', 'done', 'done']);
  assert.deepEqual(verified.stages.map((s) => s.clickable), [true, true, true, true]);
  assert.match(verified.stages[1].meta, /510 in/);
  assert.match(verified.stages[2].meta, /2 ms/);
  assert.equal(verified.stages[3].detail, 'Commentary verified');

  const replaced = buildFlowStages(DATASET, {
    live: false,
    typescript: 'function analyze() { return { week8: 266 }; }',
    output: { week8: 266 },
    markdown: '| week8 | 266 |',
    markdownSource: 'run',
    ungrounded: ['99999'],
    rowCount: 48,
  });
  assert.equal(replaced.stages[3].status, 'warn');
  assert.match(replaced.stages[3].detail, /Caught 1 extra number/);
  assert.equal(replaced.stages[3].meta, 'Draft replaced');
});

test('sandbox block marks step 2 as warn and step 3 as not called', () => {
  const blocked = buildFlowStages(DATASET, {
    live: false,
    typescript: 'function analyze() { return fetch("x"); }',
    output: null,
    error: 'The sandbox does not allow fetch.',
    errorKind: 'sandbox',
    rowCount: 48,
  });
  assert.equal(blocked.stages[1].status, 'done');
  assert.equal(blocked.stages[2].status, 'warn');
  assert.equal(blocked.stages[2].detail, 'Blocked code');
  assert.equal(blocked.stages[3].status, 'idle');
  assert.equal(blocked.stages[3].detail, 'Not called');
});
