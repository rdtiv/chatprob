// Shared teaching copy for every ChatProb lab and the front door. The lab
// list below is the one source for anything that names, counts, or orders
// labs: the front-door cards, the header tabs, the "Lab N of M" eyebrow, the
// three-cell strip, the Next footer, and the closing line. Nothing else may
// hard-code how many labs there are.

export const COACH_TEXT_COLOR =
  'Color shows the odds of the word that landed. A red word is not a mistake: the model took a less likely path and kept going. Tap any word to see the others it weighed.';
export const COACH_TEXT_TABS = 'This prompt was answered 3 times. Try tab 2.';
export const COACH_TEXT_COST = 'Every request re-sends the whole chat. Watch the pale part grow.';

// Front door copy.
export const HOME_HEADLINE = 'See how AI works, one call at a time.';
export const HOME_LEDE =
  'Every lab sends a real request and shows exactly what comes back. Each one adds a single idea to the lab before it, so start at 1 if this is new to you.';
export const HOME_START_NOTE = 'About five minutes a lab. Nothing to install.';
export const HOME_DOCUMENT_TITLE = 'ChatProb — See how AI works, one call at a time';

// Group headings on the front door. They render only once every group holds
// at least GROUP_MIN_LABS labs; until then the cards sit in one grid.
export const GROUP_MIN_LABS = 3;
export const LAB_GROUPS = [
  {
    id: 'blocks',
    title: 'The building blocks',
    caption: 'An API call, a model call, a system prompt, and the two together.',
  },
  {
    id: 'work',
    title: 'Putting them to work',
    caption: 'Scoring a ticket, finishing a task, reading a table, comparing models.',
  },
];

// Heatmap band names as shown in the legend. The ids are the internal band
// ids from lib/completionStats.js and do not change.
export const LEGEND_BANDS = [
  { id: 'sure', label: 'likely' },
  { id: 'unsure', label: 'mixed' },
  { id: 'very-unsure', label: 'unlikely' },
];

// Template labels shared by every lab.
export const LAB_STRIP_LABELS = {
  youSend: 'You send',
  comesBack: 'Comes back',
  catch: 'The catch',
};
export const ALL_EXAMPLES_LABEL = '← All examples';
export const EXACT_REQUEST_LABEL = 'See the exact request';
export const EXACT_REQUEST_HIDE_LABEL = 'Hide the exact request';
export const CHANGE_SOMETHING_LABEL = 'Now change something';
// The pill that appears when a reader scrolled away while a run kept going.
// The arrow after it is decoration and is not read out.
export const NEW_BELOW_LABEL = 'New below';
// A code block is held to a fixed height; these open and close the rest.
export const SHOW_ALL_LABEL = 'Show all';
export const SHOW_LESS_LABEL = 'Show less';

// One primary action per lab: first run, in progress, and repeat.
export const RUN_LABELS = {
  call: { idle: 'Send the request', busy: 'Sending…', again: 'Send it again' },
  generate: { idle: 'Send message', busy: 'Stop reply', again: 'Send message' },
  prompt: { idle: 'Run both prompts', busy: 'Running…', again: 'Run both again' },
  decide: { idle: 'Score it', busy: 'Scoring…', again: 'Score it again' },
  tools: { idle: 'Ask the model', busy: 'Asking…', again: 'Ask again' },
  analyze: { idle: 'Ask the table', busy: 'Working…', again: 'Ask again' },
  agent: { idle: 'Run the agent', busy: 'Running…', again: 'Run it again' },
  evals: { idle: 'Run the eval', busy: 'Running…', again: 'Run it again' },
};

// Decide: the static line under a yes-or-no question, and the readout once
// a score is back.
export const DECISION_BOOLEAN_NOTE = 'Low is a clear no. High is a clear yes.';
export function decisionBooleanReadout(percentText) {
  return `Chance of yes: ${percentText}. ${DECISION_BOOLEAN_NOTE}`;
}
export const DECISION_THRESHOLD_NOTE =
  'Drag the lines. Nothing is sent to the model: these are your rules, applied to the scores you already have.';

// The labs, in order. `id` is the canonical ?mode= value; `aliases` keep old
// links working; `mode` is the internal view id the components switch on.
// Copy that points at another lab writes `{lab:id}`; the number is filled in
// from that lab's place in this list, so reordering can never leave a
// sentence pointing at the wrong lab.
const LAB_DEFINITIONS = [
  {
    id: 'call',
    mode: 'call',
    aliases: ['api'],
    label: 'Call',
    kicker: 'An API call',
    lesson:
      'An API call is a question one program asks another, in a strict format. The answer comes back as data, not as prose.',
    youSend: 'A request: an address with a few blanks filled in.',
    comesBack: 'Data, in the same shape every time.',
    comesBackShort: 'Data',
    catch: 'Exact ≠ flexible',
    catchNote: 'It answers only the question it was built for.',
    cardBody: 'Ask a computer for one fact. It answers in a strict format, the same way every time.',
    group: 'blocks',
    nextBridge: 'The API needed an exact form. Meet a model that takes plain English.',
    stackWord: 'a call',
  },
  {
    id: 'generate',
    mode: 'llm',
    aliases: ['llm'],
    label: 'Generate',
    kicker: 'A language model (LLM)',
    lesson:
      'A language model writes its reply one token (a word-piece) at a time, choosing each from a list of odds.',
    youSend: 'Plain English.',
    comesBack: 'Words, with the odds behind each one.',
    comesBackShort: 'Words',
    catch: 'Likely ≠ true',
    catchNote: 'Green means the wording was expected, not that the claim is correct.',
    cardBody:
      'Ask in plain English. Watch the reply get written one word-piece at a time, with the odds behind each pick.',
    group: 'blocks',
    nextBridge: 'Same model, new steering. Put an instruction ahead of your message and watch the odds shift.',
    stackWord: 'a model',
  },
  {
    id: 'prompt',
    mode: 'prompt',
    aliases: ['system', 'system-prompt'],
    label: 'Prompt',
    kicker: 'A language model + a system prompt',
    lesson:
      'A system prompt is an instruction sent ahead of your message. It shifts the odds behind every word before the model begins, steering voice, format, and boundaries.',
    youSend: 'One user message, paired with two different system prompts.',
    comesBack: 'Two color-coded replies from the same message, with their odds and variation.',
    comesBackShort: 'Two replies',
    catch: 'Instructions ≠ rules',
    catchNote: 'A system prompt shifts the odds strongly, but it is still text in the same window — not code.',
    cardBody:
      'Send the same user message under two different system prompts. Watch the voice, token odds, and variation diverge side by side.',
    group: 'blocks',
    nextBridge: 'A prompt steers wording, not live facts. Give the model the API from {lab:call}.',
    stackWord: 'a prompt',
  },
  {
    id: 'tools',
    mode: 'tools',
    aliases: ['tool'],
    label: 'Tools',
    kicker: 'A language model + an API',
    lesson:
      'A model can’t look anything up. But it can write a request for an API, and our server can run it.',
    youSend: 'A question, plus a description of one tool.',
    comesBack: 'Not an answer: a request the model wants run.',
    comesBackShort: 'A request',
    catch: 'Asking ≠ doing',
    catchNote: 'The model only writes the request. Our server decides whether to run it.',
    cardBody:
      'The model can’t know today’s weather. Hand it the API from {lab:call} and it writes the request for our server to run.',
    group: 'blocks',
    nextBridge: 'That model wrote a request. The next one writes nothing at all.',
    stackWord: 'a tool',
  },
  {
    id: 'decide',
    mode: 'decision',
    aliases: ['evaluate', 'decision'],
    label: 'Decide',
    kicker: 'A decision model',
    lesson:
      'A decision model doesn’t write. It reads a situation and scores the options you gave it. Your rules decide what happens next.',
    youSend: 'A situation and a short list of options.',
    comesBack: 'A score for each option. No sentences.',
    comesBackShort: 'Scores',
    catch: 'A score ≠ a decision',
    catchNote: 'A high score can still point to the wrong queue.',
    cardBody:
      'Some models never write a sentence. Give one a support ticket and it scores each option. Your rules draw the line.',
    group: 'work',
    nextBridge: 'That model scored a single ticket. Next, a model picks from pre-built tools in a loop.',
    stackWord: 'a score',
  },
  {
    id: 'agent',
    mode: 'agent',
    aliases: [],
    label: 'Agent',
    kicker: 'A language model + tools, in a loop',
    lesson:
      'An agent is the tool call from {lab:tools} in a loop: the model asks, our server runs, the result goes back, until the model can answer.',
    youSend: 'A goal, and a limit on steps.',
    comesBack: 'A finished task and the trail of steps behind it.',
    comesBackShort: 'A finished task',
    catch: 'Tools ≠ judgment',
    catchNote: 'Tools return facts. The loop can still miss a detail or stop early.',
    cardBody:
      'Give it a goal. It keeps asking for tools until it can answer, and you set how far it may go.',
    group: 'work',
    nextBridge: 'That agent picked from pre-built tools. Next, when no fixed tool fits, the model writes a small program on the fly.',
    stackWord: 'a loop',
  },
  {
    id: 'analyze',
    mode: 'code',
    aliases: ['code'],
    label: 'Analyze',
    kicker: 'A language model + a code runner',
    lesson:
      'Instead of doing the math itself, the model writes a small program. Our server runs it on the full table, so the numbers come from code.',
    youSend: 'A question about a table.',
    comesBack: 'Code, then the numbers it produced, then a write-up.',
    comesBackShort: 'Code',
    catch: 'Right numbers ≠ right story',
    catchNote: 'The code can be correct and the summary can still mislead.',
    cardBody:
      'Ask a question about a table. The model writes a small program, our server runs it, and the numbers come from the run.',
    group: 'work',
    nextBridge: 'Every lab so far used one model. Next, run the same test across ten models and grade every answer.',
    stackWord: 'a program',
  },
  {
    id: 'evals',
    mode: 'evals',
    aliases: ['eval', 'evaluations'],
    label: 'Evals',
    kicker: 'One test, many models',
    lesson:
      'An eval runs the same prompt and the same checks against several models, so you can compare pass rate, speed, and cost instead of guessing from one reply.',
    youSend: 'One prompt, three test cases, and the rules that grade them.',
    comesBack: 'Every model’s answers, pass/fail grades, time, and cost.',
    comesBackShort: 'A scorecard',
    catch: 'One reply ≠ a reliable model',
    catchNote: 'A test checks only the cases you wrote, and a model that wins one task can still miss another.',
    cardBody:
      'Run the same test set across ten models through one gateway, grade every answer with explicit checks, and compare accuracy, speed, and cost.',
    group: 'work',
    // The last lab has no next lab; its footer is the closing line instead.
    nextBridge: null,
    stackWord: 'a test',
  },
];

// "lab 3" for a lab, by its place in a list. Empty for a lab that is not in
// it, so a sentence can never name a lab that does not exist.
function labNumberText(idOrMode, labs) {
  const index = labs.findIndex((lab) => lab.id === idOrMode || lab.mode === idOrMode);
  return index >= 0 ? `lab ${index + 1}` : '';
}

// Fills every `{lab:id}` in a sentence from the list. An unknown id throws:
// a sentence that points nowhere should fail the build, not reach a reader.
export function fillLabRefs(text, labs) {
  return text.replace(/\{lab:([a-z]+)\}/g, (_, id) => {
    const filled = labNumberText(id, labs);
    if (!filled) throw new Error(`copy points at a lab that is not in the list: ${id}`);
    return filled;
  });
}

export function numberLabs(definitions) {
  return definitions.map((lab) => Object.fromEntries(
    Object.entries(lab).map(([field, value]) => [
      field,
      typeof value === 'string' ? fillLabRefs(value, definitions) : value,
    ]),
  ));
}

export const MODE_CARDS = numberLabs(LAB_DEFINITIONS);

// "lab 1", for copy outside this file that points at a lab.
export function labRef(idOrMode, labs = MODE_CARDS) {
  return labNumberText(idOrMode, labs);
}

// Every field a lab must carry. `nextBridge` may be null on the last lab only.
export const LAB_FIELDS = [
  'id', 'mode', 'aliases', 'label', 'kicker', 'lesson', 'youSend', 'comesBack',
  'comesBackShort', 'catch', 'catchNote', 'cardBody', 'group', 'nextBridge', 'stackWord',
];

const COUNT_WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

export function labCountWord(count = MODE_CARDS.length) {
  return COUNT_WORDS[count] ?? String(count);
}

export function homeEyebrow(labs = MODE_CARDS) {
  return `${labCountWord(labs.length)} short labs`;
}

// The page description for search results and link previews: the count and
// every lab's name, in order, from the list.
export function homeDescription(labs = MODE_CARDS) {
  const names = labs.map((lab) => lab.label);
  const list = names.length > 1
    ? `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
    : names.join('');
  return `${homeEyebrow(labs)} on how AI works: ${list}. Every lab sends a real request and shows exactly what comes back.`;
}

// "01", "02", … for the front-door cards.
export function labStep(index) {
  return String(index + 1).padStart(2, '0');
}

export function labIndex(idOrMode, labs = MODE_CARDS) {
  return labs.findIndex((lab) => lab.id === idOrMode || lab.mode === idOrMode);
}

export function labFor(idOrMode, labs = MODE_CARDS) {
  const index = labIndex(idOrMode, labs);
  return index >= 0 ? labs[index] : null;
}

export function labEyebrow(idOrMode, labs = MODE_CARDS) {
  const index = labIndex(idOrMode, labs);
  return index >= 0 ? `Lab ${index + 1} of ${labs.length}` : '';
}

// Label of the phone stepper button: "Lab 2 of 4 · Decide".
export function labStepperLabel(idOrMode, labs = MODE_CARDS) {
  const lab = labFor(idOrMode, labs);
  return lab ? `${labEyebrow(idOrMode, labs)} · ${lab.label}` : '';
}

export function labDocumentTitle(idOrMode, labs = MODE_CARDS) {
  const lab = labFor(idOrMode, labs);
  return lab ? `ChatProb — ${lab.label}` : HOME_DOCUMENT_TITLE;
}

// Accessible name of a front-door card: "Lab 2: Decide, a decision model".
export function labCardName(idOrMode, labs = MODE_CARDS) {
  const index = labIndex(idOrMode, labs);
  if (index < 0) return '';
  const lab = labs[index];
  const kicker = lab.kicker.charAt(0).toLowerCase() + lab.kicker.slice(1);
  return `Lab ${index + 1}: ${lab.label}, ${kicker}`;
}

export function resetLabels(idOrMode, labs = MODE_CARDS) {
  const lab = labFor(idOrMode, labs);
  return lab ? [`Reset ${lab.label}`, `Confirm reset ${lab.label}`] : ['Reset', 'Confirm reset'];
}

// What the Next footer of a lab needs, or null on the last lab.
export function nextLabFor(idOrMode, labs = MODE_CARDS) {
  const index = labIndex(idOrMode, labs);
  if (index < 0 || index >= labs.length - 1) return null;
  const next = labs[index + 1];
  return {
    lab: next,
    eyebrow: `Next · Lab ${index + 2}`,
    bridge: labs[index].nextBridge,
    button: `${next.label} →`,
  };
}

// The line that closes the last lab, assembled from each lab's stackWord.
export function stackLine(labs = MODE_CARDS) {
  return `That’s the whole stack: ${labs.map((lab) => lab.stackWord).join(', ')}.`;
}

// ?mode= handling. Returns the internal view id, or 'home' for anything else.
export function modeFromQuery(value, labs = MODE_CARDS) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!raw) return 'home';
  const lab = labs.find((item) => item.id === raw || item.aliases.includes(raw));
  return lab ? lab.mode : 'home';
}

// The canonical ?mode= value for a view, or null for the front door.
export function queryForMode(mode, labs = MODE_CARDS) {
  const lab = labs.find((item) => item.mode === mode);
  return lab ? lab.id : null;
}

// Front-door sections. Headings appear only when every group that has labs
// has at least GROUP_MIN_LABS of them and there is more than one such group.
export function homeSections(labs = MODE_CARDS) {
  const numbered = labs.map((lab, index) => ({ lab, index }));
  const groups = LAB_GROUPS
    .map((group) => ({ ...group, items: numbered.filter(({ lab }) => lab.group === group.id) }))
    .filter((group) => group.items.length > 0);
  const grouped = groups.length > 1 &&
    groups.every((group) => group.items.length >= GROUP_MIN_LABS) &&
    groups.reduce((sum, group) => sum + group.items.length, 0) === labs.length;
  if (!grouped) return [{ id: 'all', title: null, caption: null, items: numbered }];
  return groups;
}

// How a front-door section lays out its cards on a wide screen: up to three
// share one row, four sit two by two, and more than that fill rows of three.
export function homeGridClass(count) {
  if (count === 4) return 'is-2-up';
  return `is-${Math.max(1, Math.min(count, 3))}-up`;
}

// Legacy names kept for the catch line of the two labs that import them.
export const CODE_HONESTY = labFor('analyze').catch;
export const AGENT_HONESTY = labFor('agent').catch;
