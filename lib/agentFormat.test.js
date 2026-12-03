import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  describeStepBarLabel,
  describeStepHeadline,
  describeStepSubline,
  describeToolAction,
  describeToolOutcome,
  formatArgsPairs,
  formatToolResultView,
  weatherErrorNote,
  parseAnswerMarkdown,
  parseInlineMarkdown,
} from './agentFormat.js';
import { AGENT_SCENARIOS, RETIRED_AGENT_SCENARIOS, agentChangeChips, getAgentScenario } from './agentScenarios.js';
import { AGENT_ACCOUNTS, AGENT_POLICIES, findAgentOrder } from './agentData.js';
import { AGENT_TOOL_DOCS } from './agentTools.js';

test('describeToolAction produces plain-English titles for all server tools', () => {
  assert.equal(describeToolAction('lookup_account', { query: 'Maya Chen' }), 'Look up account "Maya Chen"');
  assert.equal(describeToolAction('lookup_order', { order_id: 'ORD-7712' }), 'Inspect order ORD-7712');
  assert.equal(describeToolAction('check_rma_log', { part_id: 'PART-CLIP-4' }), 'Check returns log for PART-CLIP-4');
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

test('the step limit is named the same way everywhere a visitor reads it', () => {
  const wrapUp = { step: 3, forcedWrapUp: true, status: 'complete', decision: 'answer', toolCalls: [] };
  assert.equal(describeStepBarLabel(wrapUp), 'Limit reached');
  assert.match(describeStepHeadline(wrapUp), /^Step limit reached/);
  assert.match(describeStepSubline(wrapUp), /at the step limit/);
  assert.match(describeStepHeadline({ ...wrapUp, status: 'thinking' }), /step limit/);
  for (const text of [
    describeStepBarLabel(wrapUp),
    describeStepHeadline(wrapUp),
    describeStepSubline(wrapUp),
    describeStepSubline({ ...wrapUp, status: 'thinking' }),
  ]) {
    assert.equal(/\bcap\b/i.test(text), false, text);
  }
});

test('agent examples say "returns log", and their watch-for lines name no identifiers', () => {
  assert.equal(AGENT_SCENARIOS.length, 4);
  assert.equal(
    getAgentScenario('maya-defect-return').coach,
    'The second step needs the first step’s answer. The model cannot guess an order number.',
  );
  for (const scenario of AGENT_SCENARIOS) {
    const visible = `${scenario.title} ${scenario.blurb} ${scenario.coach} ${scenario.task}`;
    assert.equal(/\bRMA\b/.test(visible), false, scenario.id);
    assert.equal(/Step \d/.test(scenario.coach), false, scenario.id);
    assert.equal(/\b(ORD|PART|ACC)-/.test(scenario.coach), false, scenario.id);
    assert.equal(/!/.test(visible), false, scenario.id);
  }
  assert.match(getAgentScenario('maya-defect-return').task, /check the returns log for the affected part/);
});

test('the four agent goals are weather, billing, returns, and the boundary, in that order', () => {
  assert.deepEqual(AGENT_SCENARIOS.map(({ id, title }) => [id, title]), [
    ['beacon-weather-hold', 'Is weather still holding Beacon’s order?'],
    ['devon-double-charge', 'Audit a claimed double charge'],
    ['maya-defect-return', 'Replace or refund Maya’s clips?'],
    ['missing-write-tools', 'Ask for an action it cannot take'],
  ]);
  for (const scenario of AGENT_SCENARIOS) {
    // About five words, and one plain line under it.
    assert.ok(scenario.title.split(/\s+/).length <= 7, scenario.title);
    assert.ok(scenario.blurb.length <= 100, scenario.blurb);
    assert.equal(/\b(dice|coin|roll|gamble|lottery)\b/i.test(`${scenario.title} ${scenario.blurb} ${scenario.coach}`), false);
  }
});

test('the weather goal can only be met with the account, the order, live weather, and the policy', () => {
  const { task } = getAgentScenario('beacon-weather-hold');
  // The goal names the customer and nothing a tool has to find: no account
  // id, no order id, no city.
  assert.match(task, /Beacon Plant Ops/);
  assert.equal(/\b(ACCT|ORD|PART)-/.test(task), false);
  assert.equal(/Denver/.test(task), false);
  // The steps are in the order they depend on each other: the city comes
  // out of the order, so the weather cannot be asked for before it.
  const at = (pattern) => task.search(pattern);
  assert.ok(at(/find their account/i) >= 0);
  assert.ok(at(/find their account/i) < at(/the one still in transit/));
  assert.ok(at(/the one still in transit/) < at(/which city it is held in/));
  assert.ok(at(/which city it is held in/) < at(/Only once you know that city, check the live weather there today/));
  assert.ok(at(/check the live weather there today/) < at(/shipping delay policy/));
  // What the record says about the hold and what the weather is today are
  // asked for as two things.
  assert.match(task, /Answer in three short points: what the order record says about the hold, whether today’s weather there is consistent with it, and what we can offer them\.$/);

  // The records it has to reach, each from the one before.
  const account = AGENT_ACCOUNTS.find((item) => item.name === 'Beacon Plant Ops');
  assert.ok(account.recentOrderIds.length > 1, 'the account alone does not say which order');
  const held = account.recentOrderIds.map((id) => findAgentOrder(id)).filter((order) => order.status === 'in_transit_delayed');
  assert.equal(held.length, 1);
  assert.equal(held[0].orderId, 'ORD-7820');
  assert.equal(held[0].destinationCity, 'Denver');
  assert.match(held[0].trackingNote, /Held at Denver regional hub due to weather/);
  assert.match(AGENT_POLICIES.shipping_delay.title, /Weather & Carrier Delay/);
  assert.ok(AGENT_TOOL_DOCS.some((tool) => tool.name === 'get_weather'));
});

test('a goal id that was retired opens the goal it was folded into, and a bad id is no goal', () => {
  assert.deepEqual(Object.keys(RETIRED_AGENT_SCENARIOS), ['beacon-remake-vs-credit']);
  assert.equal(getAgentScenario('beacon-remake-vs-credit').id, 'maya-defect-return');
  for (const [retired, successor] of Object.entries(RETIRED_AGENT_SCENARIOS)) {
    assert.equal(AGENT_SCENARIOS.some((item) => item.id === retired), false, retired);
    assert.equal(AGENT_SCENARIOS.some((item) => item.id === successor), true, successor);
  }
  for (const bad of ['no-such-goal', '', '__proto__', 'constructor', 'toString', null, undefined, 7, {}, []]) {
    assert.equal(getAgentScenario(bad), null, String(bad));
  }
  // The lab reads goals through the same lookup, so an old id cannot throw.
  const workbench = readFileSync('components/AgentWorkbench.js', 'utf8');
  assert.match(workbench, /const activeScenario = getAgentScenario\(session\.scenarioId\);/);
  assert.match(workbench, /const scenario = getAgentScenario\(scenarioId\);/);
  assert.doesNotMatch(workbench, /AGENT_SCENARIOS\.find\(/);
});

test('agent change chips re-run with a different step limit and leave out the one in use', () => {
  assert.deepEqual(agentChangeChips(6), [
    { id: 'steps-2', label: 'Allow only 2 steps', maxSteps: 2 },
    { id: 'steps-4', label: 'Allow 4 steps', maxSteps: 4 },
  ]);
  assert.deepEqual(agentChangeChips(2).map((chip) => chip.label), ['Allow 4 steps', 'Allow all 6 steps']);
  assert.deepEqual(agentChangeChips(4).map((chip) => chip.label), ['Allow only 2 steps', 'Allow all 6 steps']);
});

test('a weather lookup that fails is shown as the model got it, with plain words beside it', () => {
  const noKey = { error: 'WEATHER_API_KEY is not set' };
  // The step line never shows the name of a setting.
  assert.equal(describeToolOutcome('get_weather', noKey, false), 'Our server has no key for the weather API, so it made no API call');
  assert.equal(
    describeStepSubline({ status: 'done', decision: 'tools', toolCalls: [{ name: 'get_weather', ok: false, result: noKey }] }),
    'Our server has no key for the weather API, so it made no API call',
  );
  // The card keeps the error word for word and says what it means.
  const view = formatToolResultView('get_weather', noKey, false);
  assert.deepEqual(view.fields, [{ label: 'Error', value: 'WEATHER_API_KEY is not set' }]);
  assert.match(view.note, /^Our server has no key for the weather API, so it made no API call\. This is a setup problem on our side\./);
  assert.match(view.note, /The model was handed this error, unedited/);

  const timedOut = formatToolResultView('get_weather', { error: 'Weather lookup for Denver timed out or could not connect' }, false);
  assert.match(timedOut.note, /^The weather lookup did not succeed\. The model was handed this error, unedited/);
  assert.equal(describeToolOutcome('get_weather', { error: 'Weather lookup for Denver timed out or could not connect' }, false), 'Weather lookup for Denver timed out or could not connect');

  // Only the weather tool leaves our server: the others get no such line.
  assert.equal(weatherErrorNote('lookup_order', 'No order found'), null);
  assert.equal(formatToolResultView('lookup_order', { error: 'No order found' }, false).note, null);
  // Weather that did come back reads the way it does in lab 1, and is marked real.
  const found = formatToolResultView('get_weather', {
    location: 'Denver', region: 'Colorado', temp_f: 38.5, temp_c: 3.6, condition: 'Heavy snow', wind_mph: 11, humidity: 88, feels_like_f: 31.3,
  }, true);
  assert.deepEqual(found.fields, [
    { label: 'Place', value: 'Denver, Colorado' },
    { label: 'Conditions', value: 'Heavy snow' },
    { label: 'Temperature', value: '38.5 °F (3.6 °C)' },
    { label: 'Feels like', value: '31.3 °F' },
    { label: 'Wind', value: '11 mph' },
    { label: 'Humidity', value: '88%' },
  ]);
  assert.equal(found.note, 'Real weather, read just now. Every other record in this lab is made up.');
  // A place the model guessed and the weather service matched to another:
  // the card says what was asked for and what answered.
  const guessed = formatToolResultView('get_weather', {
    requested_location: 'Beacon City', location: 'Baldy Beacon', region: 'Cayo', country: 'Belize', condition: 'Fog', temp_f: 70.7,
    match_warning: 'You asked for "Beacon City". The weather service answered for Baldy Beacon, Cayo, Belize.',
    observed: 'current conditions at the time of this call',
  }, true);
  assert.deepEqual(guessed.fields.slice(0, 2), [
    { label: 'Asked for', value: 'Beacon City' },
    { label: 'Place', value: 'Baldy Beacon, Cayo, Belize' },
  ]);
  assert.equal(
    guessed.note,
    'The model asked for “Beacon City”. The weather service matched that to Baldy Beacon, Cayo, Belize, so this is that place’s weather. Real weather, read just now. Every other record in this lab is made up.',
  );
  // Asked for the place that answered: no extra row.
  const asked = formatToolResultView('get_weather', { requested_location: 'Denver', location: 'Denver', region: 'Colorado', condition: 'Heavy snow' }, true);
  assert.deepEqual(asked.fields[0], { label: 'Place', value: 'Denver, Colorado' });
  assert.equal(asked.note, 'Real weather, read just now. Every other record in this lab is made up.');
  assert.doesNotMatch(found.note, /WEATHER_API_KEY/);

  // An upstream 401/403 invalid-key weather error is translated to plain words
  // instead of surfacing raw provider auth text.
  const badKey = { error: 'Weather API returned 401 for "Denver": API key is invalid.' };
  assert.equal(
    describeToolOutcome('get_weather', badKey, false),
    'The weather service rejected our server’s API key',
  );
  const badKeyView = formatToolResultView('get_weather', badKey, false);
  assert.equal(badKeyView.fields[0].value, 'The weather service rejected our server’s API key.');
  assert.doesNotMatch(badKeyView.fields[0].value, /401|API key is invalid/);
  assert.match(badKeyView.note, /setup problem on our side/);
});
