import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GENERATE_EXAMPLES,
  HIGH_TEMPERATURE,
  NAME_QUESTION,
  exampleForConversation,
  exampleStartOverride,
  generateExample,
  generateChangeChips,
  generateChangeNote,
} from './generateExamples.js';

test('Generate has the four approved examples and prompts', () => {
  assert.deepEqual(GENERATE_EXAMPLES.map((example) => [example.title, example.prompt]), [
    ['Finish a sentence', 'The best pizza topping is'],
    ['One prompt, three replies', 'Write two different metaphors for rain.'],
    ['Tell it your name, then make it forget', 'My name is Ada. Remember it.'],
    ['Ask about today', "What's the weather in Denver right now?"],
  ]);
  for (const example of GENERATE_EXAMPLES) {
    assert.ok(example.blurb.length > 0 && !example.blurb.includes('!'), example.id);
    assert.equal(/\b(dice|coin|roll\w*|gambl\w*|lotter\w*)\b/i.test(JSON.stringify(example)), false, example.id);
  }
});

test('a conversation knows which example started it', () => {
  assert.equal(exampleForConversation([]), null);
  assert.equal(exampleForConversation([{ role: 'user', content: 'hi' }]), null);
  assert.equal(
    exampleForConversation([{ role: 'user', content: 'x', exampleId: 'memory' }, { role: 'assistant' }]).id,
    'memory',
  );
  assert.equal(exampleForConversation([{ role: 'user', content: 'x', exampleId: 'gone' }]), null);
});

const ids = (chips) => chips.map((chip) => chip.id);
const example = (id) => GENERATE_EXAMPLES.find((item) => item.id === id);

test('every example offers two or three chips, each changing one Control', () => {
  for (const item of GENERATE_EXAMPLES) {
    const chips = generateChangeChips({ example: item, sampling: { temperature: 1, keepTurns: null, tools: false } });
    assert.ok(chips.length >= 2 && chips.length <= 3, item.id);
    for (const chip of chips) {
      assert.ok(Object.keys(chip.override).length <= 2, chip.id);
      assert.ok(chip.text.length > 0, chip.id);
      assert.equal(chip.label.includes('!'), false, chip.id);
    }
    assert.match(generateChangeNote(item), /Controls/);
  }
});

test('the temperature chips re-send the same prompt and never offer the current value', () => {
  const finish = example('finish');
  assert.deepEqual(ids(generateChangeChips({ example: finish, sampling: { temperature: 1 } })), ['temp-0', 'temp-high']);
  assert.deepEqual(ids(generateChangeChips({ example: finish, sampling: { temperature: 0 } })), ['temp-high', 'temp-1']);
  assert.deepEqual(
    ids(generateChangeChips({ example: finish, sampling: { temperature: HIGH_TEMPERATURE } })),
    ['temp-0', 'temp-1'],
  );
  const [zero] = generateChangeChips({ example: finish, sampling: { temperature: 1 } });
  assert.equal(zero.text, finish.prompt);
  assert.deepEqual(zero.override, { temperature: 0, boring: false });
});

test('the name example asks for the name back, then forgets, then remembers', () => {
  const memory = example('memory');
  const before = generateChangeChips({ example: memory, sampling: { keepTurns: null } });
  assert.deepEqual(ids(before), ['name-back', 'forget']);
  assert.equal(before[0].text, NAME_QUESTION);
  assert.deepEqual(before[0].override, {});
  assert.deepEqual(before[1].override, { keepTurns: 0 });
  // With Memory off, every chip offered must do what its label says: the
  // only one left turns Memory back on.
  const after = generateChangeChips({ example: memory, sampling: { keepTurns: 0 } });
  assert.deepEqual(ids(after), ['remember']);
  assert.deepEqual(after[0].override, { keepTurns: null });
  assert.equal(after[0].text, NAME_QUESTION);
});

test('the weather example hands over the tool and takes it away again', () => {
  const today = example('today');
  const off = generateChangeChips({
    example: today, sampling: { tools: false }, lastUserContent: today.prompt, lastMentionsWeather: true,
  });
  assert.deepEqual(ids(off), ['tool', 'paris']);
  assert.equal(off[0].label, 'Now give it the tool');
  assert.equal(off[0].text, today.prompt);
  assert.deepEqual(off[0].override, { tools: true });
  const on = generateChangeChips({ example: today, sampling: { tools: true } });
  assert.deepEqual(ids(on), ['tool-off', 'paris']);
});

test('a typed weather question still gets the tool chip, and nothing else does', () => {
  const typed = { sampling: { tools: false }, lastUserContent: 'weather in Oslo?', lastMentionsWeather: true };
  assert.deepEqual(ids(generateChangeChips(typed)), ['tool']);
  assert.deepEqual(ids(generateChangeChips({ ...typed, replyUsedTool: true })), []);
  assert.deepEqual(ids(generateChangeChips({ ...typed, sampling: { tools: true } })), []);
  assert.deepEqual(ids(generateChangeChips({ ...typed, lastMentionsWeather: false })), []);
  assert.match(generateChangeNote(null), /Controls/);
});

test('a card starts clean: no chip from an earlier example follows it', () => {
  const defaults = { temperature: 1, boring: false, tools: false, keepTurns: null, topP: 1 };
  for (const example of GENERATE_EXAMPLES) {
    assert.equal(exampleStartOverride(example, defaults), null, example.id);
  }
  // Each of these is where a "Now change something" chip can leave Controls.
  // topP is not chip-controlled, so it is left alone.
  const moved = { temperature: 0, boring: true, tools: true, keepTurns: 0, topP: 0.5 };
  for (const example of GENERATE_EXAMPLES) {
    assert.deepEqual(
      exampleStartOverride(example, moved),
      { temperature: 1, boring: false, keepTurns: null, tools: false },
      example.id,
    );
  }
  assert.deepEqual(exampleStartOverride(generateExample('finish'), { ...defaults, tools: true }), { tools: false });
  assert.deepEqual(exampleStartOverride(generateExample('today'), { ...defaults, keepTurns: 0 }), { keepTurns: null });
  assert.equal(exampleStartOverride(null, moved), null);
  // After the reset, the first chips offered are the ones the lesson starts with.
  const today = generateExample('today');
  const chips = generateChangeChips({ example: today, sampling: { ...moved, ...exampleStartOverride(today, moved) } });
  assert.equal(chips[0].label, 'Now give it the tool');
});
