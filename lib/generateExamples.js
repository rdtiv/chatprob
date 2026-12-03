// Generate's four examples and the "Now change something" chips each one
// offers. A card sends its prompt as the first message of a new conversation;
// a chip re-sends with exactly one Control changed, so the two replies sit
// next to each other in the transcript. One chip sends nothing: on a weather
// question it opens the Tools lab, where the model is given a tool.

export const NAME_QUESTION = 'What is my name?';
export const HIGH_TEMPERATURE = 1.5;

export const GENERATE_EXAMPLES = [
  {
    id: 'finish',
    title: 'Finish a sentence',
    blurb: 'Send half a sentence and see the odds behind every word the model adds.',
    prompt: 'The best pizza topping is',
    source: 'chip-starter',
  },
  {
    id: 'three',
    title: 'One prompt, three replies',
    blurb: 'The same request is answered three times. See where the replies part ways.',
    prompt: 'Write two different metaphors for rain.',
    source: 'chip-starter',
  },
  {
    id: 'memory',
    title: 'Tell it your name, then make it forget',
    blurb: 'The model only knows what is sent again. Leave a turn out and the name is gone.',
    prompt: 'My name is Ada. Remember it.',
    source: 'chip-memory',
  },
  {
    id: 'today',
    title: 'Ask about today',
    blurb: 'Ask for the weather in Denver. The model cannot look anything up, so see what it says.',
    prompt: "What's the weather in Denver right now?",
    source: 'chip-starter',
  },
];

export const PARIS_PROMPT = "What's the weather in Paris right now?";

export function generateExample(id) {
  return GENERATE_EXAMPLES.find((example) => example.id === id) ?? null;
}

// The example a conversation was started from, or null when the visitor
// typed the first message.
export function exampleForConversation(messages) {
  const first = (messages || []).find((message) => message?.role === 'user');
  return first?.exampleId ? generateExample(first.exampleId) : null;
}

const sameNumber = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-9;

export const TOOLS_LAB_CHIP = Object.freeze({
  id: 'tools-lab',
  label: 'Give it a tool →',
  lab: 'tools',
});

// Chips for the current state. A chip that re-sends is { id, label, text,
// source, override }: `override` is merged into the Controls and applied to
// that one send. A chip with `lab` opens that lab instead and sends nothing.
export function generateChangeChips({
  example = null,
  sampling = {},
  replyUsedTool = false,
  lastUserContent = '',
  lastMentionsWeather = false,
} = {}) {
  const chips = [];

  if (!example) {
    // A typed weather question gets the one chip that changes its answer:
    // the way to the lab where the model has a tool. A reply that already
    // came from a tool (a conversation saved before Tools was its own lab)
    // does not need it.
    if (lastMentionsWeather && !replyUsedTool && lastUserContent) chips.push({ ...TOOLS_LAB_CHIP });
    return chips;
  }

  if (example.id === 'finish' || example.id === 'three') {
    const temperature = sampling.temperature;
    if (!sameNumber(temperature, 0)) {
      chips.push({
        id: 'temp-0',
        label: 'Set temperature to 0',
        text: example.prompt,
        source: 'chip-change',
        override: { temperature: 0, boring: false },
      });
    }
    if (!sameNumber(temperature, HIGH_TEMPERATURE)) {
      chips.push({
        id: 'temp-high',
        label: `Set temperature to ${HIGH_TEMPERATURE}`,
        text: example.prompt,
        source: 'chip-change',
        override: { temperature: HIGH_TEMPERATURE, boring: false },
      });
    }
    if (!sameNumber(temperature, 1)) {
      chips.push({
        id: 'temp-1',
        label: 'Set temperature back to 1',
        text: example.prompt,
        source: 'chip-change',
        override: { temperature: 1, boring: false },
      });
    }
    return chips.slice(0, 3);
  }

  if (example.id === 'memory') {
    // With Memory off, asking again would only repeat the forgetting, so the
    // one chip offered is the one that turns it back on.
    if (sampling.keepTurns != null) {
      chips.push({
        id: 'remember',
        label: 'Let it remember again',
        text: NAME_QUESTION,
        source: 'chip-memory',
        override: { keepTurns: null },
      });
      return chips;
    }
    chips.push({
      id: 'name-back',
      label: 'Ask for your name back',
      text: NAME_QUESTION,
      source: 'chip-memory',
      override: {},
    });
    chips.push({
      id: 'forget',
      label: 'Now make it forget',
      text: NAME_QUESTION,
      source: 'chip-memory',
      override: { keepTurns: 0 },
    });
    return chips;
  }

  if (example.id === 'today') {
    if (!replyUsedTool) chips.push({ ...TOOLS_LAB_CHIP });
    chips.push({
      id: 'paris',
      label: 'Ask about Paris instead',
      text: PARIS_PROMPT,
      source: 'chip-change',
      override: {},
    });
    return chips;
  }

  return chips;
}

// What a card resets before it sends: every Control a "Now change something"
// chip can move, in any example. A chip in one example must never follow the
// visitor into the next one (Memory left off would change what "Finish a
// sentence" sends). Controls no chip touches are left alone.
// Returns null when those Controls are already at their starting values.
export function exampleStartOverride(example, sampling = {}) {
  if (!example) return null;
  const override = {};
  if (!sameNumber(sampling.temperature ?? 1, 1)) override.temperature = 1;
  if (sampling.boring) override.boring = false;
  if (sampling.keepTurns != null) override.keepTurns = null;
  return Object.keys(override).length > 0 ? override : null;
}

// The one-line pointer shown under the chips: the Control they move, or
// where the first one leads. Pass the chips on screen so the line never
// describes a chip that is not there (a saved reply that already used a tool
// gets no way to the Tools lab, so no line about one).
export function generateChangeNote(example, chips = null) {
  const opensLab = chips ? chips.some((chip) => chip.lab) : true;
  if (!example) return opensLab ? 'The chip opens the Tools lab, where the model is given a weather tool.' : null;
  if (example.id === 'memory') return 'Forgetting and remembering flip Memory in Controls.';
  if (example.id === 'today') {
    return opensLab ? 'The first chip opens the Tools lab, where the model is given a weather tool.' : null;
  }
  return 'Each chip moves Temperature in Controls.';
}
