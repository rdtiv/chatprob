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
  TOOLS_LAB_CHIP,
} from './generateExamples.js';
import { MODE_CARDS } from './coachCopy.js';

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

test('every example offers two or three chips: each changes one Control, or opens a lab', () => {
  for (const item of GENERATE_EXAMPLES) {
    const chips = generateChangeChips({ example: item, sampling: { temperature: 1, keepTurns: null } });
    assert.ok(chips.length >= 2 && chips.length <= 3, item.id);
    for (const chip of chips) {
      assert.equal(chip.label.includes('!'), false, chip.id);
      if (chip.lab) {
        // The way to another lab re-sends nothing and moves nothing here.
        assert.deepEqual(Object.keys(chip).sort(), ['id', 'lab', 'label'], chip.id);
        continue;
      }
      assert.ok(Object.keys(chip.override).length <= 2, chip.id);
      assert.ok(chip.text.length > 0, chip.id);
    }
    // The note names what the chips do: a Control, or (weather) the Tools lab.
    assert.match(generateChangeNote(item), item.id === 'today' ? /Tools lab/ : /Controls/);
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

test('the weather example points to the Tools lab instead of flipping a tool here', () => {
  const today = example('today');
  const chips = generateChangeChips({
    example: today, sampling: {}, lastUserContent: today.prompt, lastMentionsWeather: true,
  });
  assert.deepEqual(ids(chips), ['tools-lab', 'paris']);
  // The first chip is a way out, not a re-send: it names a lab and carries
  // nothing to send and no Control to move.
  assert.deepEqual(chips[0], { id: 'tools-lab', label: 'Give it a tool →', lab: 'tools' });
  assert.deepEqual(chips[0], TOOLS_LAB_CHIP);
  assert.notEqual(chips[0], TOOLS_LAB_CHIP, 'callers get a copy, never the frozen original');
  assert.equal(MODE_CARDS.some((card) => card.id === chips[0].lab), true, 'the chip names a lab that exists');
  // The second still re-asks, with every Control where it was.
  assert.equal(chips[1].label, 'Ask about Paris instead');
  assert.deepEqual(chips[1].override, {});
  assert.match(chips[1].text, /Paris/);
  assert.match(generateChangeNote(today), /Tools lab/);
});

test('no chip in any example offers a tool inside Generate any more', () => {
  const states = [
    {},
    { temperature: 0 },
    { temperature: HIGH_TEMPERATURE },
    { keepTurns: 0 },
    { tools: true }, // a Controls value left over from before the trim
  ];
  for (const item of GENERATE_EXAMPLES) {
    for (const sampling of states) {
      const chips = generateChangeChips({
        example: item, sampling, lastUserContent: item.prompt, lastMentionsWeather: item.id === 'today',
      });
      for (const chip of chips) {
        assert.equal('tools' in (chip.override || {}), false, `${item.id}:${chip.id}`);
        assert.equal(/chip-tool/.test(chip.source || ''), false, `${item.id}:${chip.id}`);
        assert.equal(Boolean(chip.lab) !== Boolean(chip.text), true, `${item.id}:${chip.id} either opens a lab or re-sends`);
      }
      assert.equal(chips.filter((chip) => chip.lab).length, item.id === 'today' ? 1 : 0, item.id);
    }
    assert.equal(/Controls/.test(generateChangeNote(item)) && /tool/i.test(generateChangeNote(item)), false, item.id);
  }
});

test('a conversation saved with a tool reply does not get sent to the Tools lab again', () => {
  const today = example('today');
  const chips = generateChangeChips({
    example: today, sampling: {}, replyUsedTool: true, lastUserContent: today.prompt, lastMentionsWeather: true,
  });
  assert.deepEqual(ids(chips), ['paris']);
  // The line under the chips describes the chips that are there.
  assert.equal(generateChangeNote(today, chips), null);
  const fresh = generateChangeChips({ example: today, sampling: {}, lastUserContent: today.prompt, lastMentionsWeather: true });
  assert.match(generateChangeNote(today, fresh), /first chip opens the Tools lab/);
  assert.equal(generateChangeNote(null, []), null);
  assert.match(generateChangeNote(null, [{ ...TOOLS_LAB_CHIP }]), /Tools lab/);
  assert.match(generateChangeNote(example('finish'), []), /Temperature/);
});

test('a typed weather question gets the way to the Tools lab, and nothing else does', () => {
  const typed = { sampling: {}, lastUserContent: 'weather in Oslo?', lastMentionsWeather: true };
  assert.deepEqual(generateChangeChips(typed), [{ id: 'tools-lab', label: 'Give it a tool →', lab: 'tools' }]);
  assert.deepEqual(ids(generateChangeChips({ ...typed, replyUsedTool: true })), []);
  assert.deepEqual(ids(generateChangeChips({ ...typed, lastMentionsWeather: false })), []);
  assert.deepEqual(ids(generateChangeChips({ ...typed, lastUserContent: '' })), []);
  assert.match(generateChangeNote(null), /Tools lab/);
});

test('a card starts clean: no chip from an earlier example follows it', () => {
  const defaults = { temperature: 1, boring: false, keepTurns: null, topP: 1 };
  for (const example of GENERATE_EXAMPLES) {
    assert.equal(exampleStartOverride(example, defaults), null, example.id);
  }
  // Each of these is where a "Now change something" chip can leave Controls.
  // topP is not chip-controlled, so it is left alone.
  const moved = { temperature: 0, boring: true, keepTurns: 0, topP: 0.5 };
  for (const example of GENERATE_EXAMPLES) {
    assert.deepEqual(
      exampleStartOverride(example, moved),
      { temperature: 1, boring: false, keepTurns: null },
      example.id,
    );
  }
  assert.deepEqual(exampleStartOverride(generateExample('finish'), { ...defaults, temperature: 1.6 }), { temperature: 1 });
  assert.deepEqual(exampleStartOverride(generateExample('today'), { ...defaults, keepTurns: 0 }), { keepTurns: null });
  assert.equal(exampleStartOverride(null, moved), null);
  // The reset covers every Control any chip can move: collect them from the
  // chips themselves, so a new chip cannot add one the reset forgets.
  const chipControls = new Set();
  const states = [defaults, moved, { ...defaults, temperature: HIGH_TEMPERATURE }];
  for (const example of GENERATE_EXAMPLES) {
    for (const sampling of states) {
      const chips = generateChangeChips({
        example, sampling, lastUserContent: example.prompt, lastMentionsWeather: example.id === 'today',
      });
      for (const chip of chips) Object.keys(chip.override || {}).forEach((key) => chipControls.add(key));
    }
  }
  assert.deepEqual([...chipControls].sort(), ['boring', 'keepTurns', 'temperature']);
  const everyChipControlMoved = { temperature: 0, boring: true, keepTurns: 0 };
  assert.deepEqual(
    Object.keys(exampleStartOverride(generateExample('finish'), everyChipControlMoved)).sort(),
    [...chipControls].sort(),
  );
  // The tool switch left Controls; a stale value must not come back as a reset.
  assert.equal(exampleStartOverride(generateExample('finish'), { ...defaults, tools: true }), null);
  // After the reset, the first chip offered is the one the lesson starts with.
  const today = generateExample('today');
  const chips = generateChangeChips({ example: today, sampling: { ...moved, ...exampleStartOverride(today, moved) } });
  assert.equal(chips[0].label, 'Give it a tool →');
});
