import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNarrativeMessages,
  fallbackMarkdown,
  markdownBlocks,
  markdownFromRun,
  narrativeUsesOnlyRunNumbers,
  ungroundedNumbers,
} from './codeMarkdown.js';

test('ISO dates and hyphenated ranges do not parse as negative numbers', () => {
  const output = {
    lastDate: '2026-09-18',
    peakWeeks: '7-9',
    highF: 71,
    lowF: 52,
  };
  const draft = 'The saved file runs through 2026-09-18 (high 71, low 52) and clusters in weeks 7-9.';
  assert.deepEqual(ungroundedNumbers(draft, output), []);
  assert.equal(narrativeUsesOnlyRunNumbers(draft, output), true);
  assert.equal(markdownFromRun(draft, output).source, 'model');
});

test('rounding decimals and scaling 0-1 ratios to percentages pass grounding', () => {
  const output = {
    avgHours: 64.3333333333,
    churnRate: 0.14285714,
  };
  const draft = 'Average close time is 64.3 hours with a 14.3% (14%) cancel rate.';
  assert.deepEqual(ungroundedNumbers(draft, output), []);
  assert.equal(markdownFromRun(draft, output).source, 'model');
});

test('invented numbers are reported in ungrounded and trigger fallback replacement', () => {
  const output = { tickets: 200, week: 8 };
  const draft = 'Week 8 jumped to 99999 tickets across 12 queues.';
  const result = markdownFromRun(draft, output);
  assert.equal(result.source, 'run');
  assert.deepEqual(result.ungrounded, ['99999', '12']);
  assert.equal(result.markdown.includes('99999'), false);
  assert.match(result.markdown, /200/);
});

test('fallbackMarkdown preserves nested plain objects and arrays of primitives', () => {
  const output = {
    byWeek: {
      1: { tickets: 116, refunds: 9 },
      8: { tickets: 266, refunds: 24 },
    },
    byQueue: {
      billing: 160,
      technical: 64,
    },
    spikeWeeks: [7, 8, 9],
  };
  const md = fallbackMarkdown(output);
  assert.match(md, /### By Week/);
  assert.match(md, /116/);
  assert.match(md, /266/);
  assert.match(md, /### By Queue/);
  assert.match(md, /billing/);
  assert.match(md, /160/);
  assert.match(md, /7, 8, 9/);
});

test('markdownBlocks parses headings, unordered lists, ordered lists, and tables', () => {
  const blocks = markdownBlocks([
    '### Summary',
    '',
    '1. First finding',
    '2. Second finding',
    '',
    '- Bullet a',
    '- Bullet b',
    '',
    '| Queue | Tickets |',
    '| --- | --- |',
    '| billing | 160 |',
  ].join('\n'));
  assert.deepEqual(blocks.map((b) => b.type), ['h', 'ol', 'ul', 'table']);
  assert.deepEqual(blocks[1].items, ['First finding', 'Second finding']);
  assert.deepEqual(blocks[2].items, ['Bullet a', 'Bullet b']);
  assert.deepEqual(blocks[3].header, ['Queue', 'Tickets']);
  assert.deepEqual(blocks[3].rows, [['billing', '160']]);
});

test('buildNarrativeMessages includes priorQuestions only when present', () => {
  const first = buildNarrativeMessages({ question: 'Which week?', output: { week: 8 } });
  assert.equal(JSON.parse(first[1].content).priorQuestions, undefined);
  const follow = buildNarrativeMessages({
    question: 'What about refunds?',
    output: { refunds: 24 },
    priorQuestions: ['Which week?'],
  });
  assert.deepEqual(JSON.parse(follow[1].content).priorQuestions, ['Which week?']);
});

test('numbers echoed from the question or short ranges pass grounding while invented counts fail', () => {
  const output = {
    isTrendingUp: false,
    weeklyTotals: { 1: 116, 7: 116, 9: 116, 12: 116 },
  };
  const context = {
    question: 'Exclude week 8 — do weekly ticket totals still trend up?',
    priorQuestions: ['Which week jumped?'],
  };
  const validDraft = 'Excluding week 8, weekly totals hold steady at 116 and do not trend up.';
  assert.deepEqual(ungroundedNumbers(validDraft, output, context), []);
  assert.equal(markdownFromRun(validDraft, output, context).source, 'model');

  const inventedDraft = 'Excluding week 8, totals rose by 42 tickets to 116.';
  const replaced = markdownFromRun(inventedDraft, output, context);
  assert.equal(replaced.source, 'run');
  assert.deepEqual(replaced.ungrounded, ['42']);

  const rangeContext = { question: 'Exclude weeks 7–9 and measure the baseline adhesive failure rate' };
  const rangeDraft = 'Excluding weeks 7, 8, and 9 leaves a 4.2% baseline rate.';
  assert.deepEqual(ungroundedNumbers(rangeDraft, { baselineRate: 0.042 }, rangeContext), []);
});

test('ordered list numbers do not falsely trigger grounding replacement', () => {
  const output = { billing: 18.75, account: 7.14 };
  const context = { question: 'Rank queues by refund asks per 100 tickets' };
  const draft = [
    'Refund asks per 100 tickets:',
    '',
    '1. Billing: 18.8 per 100 tickets',
    '2. Account: 7.1 per 100 tickets',
  ].join('\n');
  assert.deepEqual(ungroundedNumbers(draft, output, context), []);
  assert.equal(markdownFromRun(draft, output, context).source, 'model');
});
