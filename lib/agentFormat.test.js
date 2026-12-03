import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeStepBarLabel,
  describeStepHeadline,
  describeStepSubline,
  describeToolAction,
  describeToolOutcome,
  formatArgsPairs,
  formatToolResultView,
  parseAnswerMarkdown,
  parseInlineMarkdown,
} from './agentFormat.js';

test('describeToolAction produces plain-English titles for all server tools', () => {
  assert.equal(describeToolAction('lookup_account', { query: 'Maya Chen' }), 'Look up account "Maya Chen"');
  assert.equal(describeToolAction('lookup_order', { order_id: 'ORD-7712' }), 'Inspect order ORD-7712');
  assert.equal(describeToolAction('check_rma_log', { part_id: 'PART-CLIP-4' }), 'Check defect log for PART-CLIP-4');
  assert.equal(describeToolAction('lookup_policy', { topic: 'replacement' }), 'Read Replacement policy');
  assert.equal(describeToolAction('calculate', { expression: '49 + 4.04' }), 'Calculate 49 + 4.04');
  assert.equal(describeToolAction('get_weather', { location: 'Denver' }), 'Check weather in Denver');
});

test('describeToolOutcome summarizes structured server payloads and errors cleanly', () => {
  const acct = describeToolOutcome('lookup_account', {
    accountId: 'ACCT-1042',
    name: 'Maya Chen',
    plan: 'plus',
    recentOrderIds: ['ORD-7712'],
  }, true);
  assert.match(acct, /Maya Chen/);
  assert.match(acct, /ORD-7712/);

  const calc = describeToolOutcome('calculate', { expression: '49 + 4.04', result: 53.04, rounded: 53.04 }, true);
  assert.equal(calc, '49 + 4.04 = 53.04');

  const err = describeToolOutcome('issue_refund', { error: 'Unknown tool "issue_refund".' }, false);
  assert.match(err, /Unknown tool/);

  const wx = describeToolOutcome('get_weather', { location: 'Denver', temp_f: 48, condition: 'Clear' }, true);
  assert.equal(wx, 'Denver: 48°F · Clear');
});

test('formatToolResultView builds structured key-value cards and lists without raw JSON', () => {
  const orderView = formatToolResultView('lookup_order', {
    orderId: 'ORD-7712',
    status: 'delivered',
    carrier: 'UPS Ground',
    destinationCity: 'Denver',
    orderDate: '2026-11-18',
    deliveredDate: '2026-11-22',
    items: [{ partId: 'PART-CLIP-4', partName: 'Adhesive clip', qty: 4, unitPriceUsd: 18 }],
    trackingNote: 'Delivered to front porch.',
  }, true);

  assert.equal(orderView.fields.length, 4);
  assert.equal(orderView.lists.length, 1);
  assert.match(orderView.lists[0].items[0], /PART-CLIP-4/);
  assert.equal(orderView.note, 'Delivered to front porch.');

  const pairs = formatArgsPairs({ query: 'Maya Chen' }, '{"query":"Maya Chen"}');
  assert.deepEqual(pairs, [{ key: 'query', value: 'Maya Chen' }]);
});

test('step headline, subline, and bar labels stay concise for active and completed steps', () => {
  const step1 = {
    step: 1,
    status: 'complete',
    decision: 'tools',
    messageCount: 2,
    toolCalls: [{
      id: 'c1',
      name: 'lookup_account',
      parsedArgs: { query: 'Maya Chen' },
      status: 'done',
      ok: true,
      result: { accountId: 'ACCT-1042', name: 'Maya Chen', plan: 'plus', recentOrderIds: ['ORD-7712'] },
    }],
  };
  assert.equal(describeStepBarLabel(step1), 'Step 1 · Account');
  assert.equal(describeStepHeadline(step1), 'Look up account "Maya Chen"');
  assert.match(describeStepSubline(step1), /ACCT-1042/);

  const finalStep = { step: 3, status: 'complete', decision: 'answer', messageCount: 7, toolCalls: [] };
  assert.equal(describeStepBarLabel(finalStep), 'Step 3 · Answer');
  assert.match(describeStepHeadline(finalStep), /final answer/i);
});

test('parseAnswerMarkdown parses loose numbered lists, headings, bullets, and tables cleanly', () => {
  const sample = [
    "Here's what I found regarding Maya Chen's shipment:",
    '',
    '1. **Account Information**: Maya is on the Plus plan.',
    '',
    '2. **Order Details**: 4 packs of `PART-CLIP-4`.',
    '',
    '3. **Refund Policy**: Full refund available.',
    '',
    '### Conclusion:',
    'Maya qualifies for a **free expedited replacement** or a **full refund**.',
    '',
    '- Next step A',
    '- Next step B',
    '',
    '| Item | Total |',
    '| --- | --- |',
    '| Clips | $72.00 |',
  ].join('\n');

  const blocks = parseAnswerMarkdown(sample);
  assert.equal(blocks[0].type, 'paragraph');
  assert.equal(blocks[1].type, 'ol');
  assert.equal(blocks[1].items.length, 3);
  assert.equal(blocks[2].type, 'heading');
  assert.equal(blocks[2].level, 3);
  assert.equal(blocks[2].text, 'Conclusion:');
  assert.equal(blocks[3].type, 'paragraph');
  assert.equal(blocks[4].type, 'ul');
  assert.deepEqual(blocks[4].items, ['Next step A', 'Next step B']);
  assert.equal(blocks[5].type, 'table');
  assert.deepEqual(blocks[5].header, ['Item', 'Total']);
  assert.deepEqual(blocks[5].rows, [['Clips', '$72.00']]);
});

test('parseInlineMarkdown handles bold, italic, code, and safe links without breaking arithmetic or identifiers', () => {
  const tokens = parseInlineMarkdown('Order `ORD-7712` qualifies for **free replacement** (*2-day*) at 4 * 18 = 72 and 12*22 + 6*20 = 384 (see __init__ / snake__case__x).');
  assert.deepEqual(
    tokens.filter((t) => t.type !== 'text').map((t) => [t.type, t.value]),
    [
      ['code', 'ORD-7712'],
      ['strong', 'free replacement'],
      ['em', '2-day'],
    ],
  );
  // Ensure spaced and unspaced arithmetic and underscore identifiers stay plain text
  const plain = tokens.filter((t) => t.type === 'text').map((t) => t.value).join('');
  assert.ok(plain.includes('4 * 18 = 72'));
  assert.ok(plain.includes('12*22 + 6*20 = 384'));
  assert.ok(plain.includes('__init__'));
  assert.ok(plain.includes('snake__case__x'));

  const linkTokens = parseInlineMarkdown('See [Policy](https://example.com/policy) and [bad](javascript:alert(1)).');
  assert.equal(linkTokens.filter((t) => t.type === 'link').length, 1);
  assert.equal(linkTokens.find((t) => t.type === 'link').href, 'https://example.com/policy');
});
