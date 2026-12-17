import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  AGENT_HONESTY,
  ALL_EXAMPLES_LABEL,
  CHANGE_SOMETHING_LABEL,
  COACH_TEXT_COLOR,
  COACH_TEXT_COST,
  DECISION_BOOLEAN_NOTE,
  DECISION_THRESHOLD_NOTE,
  EXACT_REQUEST_LABEL,
  GROUP_MIN_LABS,
  HOME_HEADLINE,
  HOME_LEDE,
  HOME_START_NOTE,
  LAB_FIELDS,
  LAB_GROUPS,
  LEGEND_BANDS,
  MODE_CARDS,
  NEW_BELOW_LABEL,
  RUN_LABELS,
  SHOW_ALL_LABEL,
  SHOW_LESS_LABEL,
  decisionBooleanReadout,
  fillLabRefs,
  homeDescription,
  homeEyebrow,
  homeGridClass,
  homeSections,
  labCardName,
  labDocumentTitle,
  labEyebrow,
  labStep,
  labRef,
  labStepperLabel,
  modeFromQuery,
  nextLabFor,
  numberLabs,
  queryForMode,
  resetLabels,
  stackLine,
} from './coachCopy.js';

// The owner's standing copy rule: explain odds with probability, distributions
// and paths, never with games of chance.
const CHANCE_GAME_WORDS = /\b(dice|die|coin|coin-flips?|toss(-| )?ups?|long(-| )shots?|roll(ed|s|ing)?|gambl\w*|bet(s|ting)?|lotter\w*)\b/i;

const read = (path) => readFileSync(path, 'utf8');

test('the labs are Call, Generate, Prompt, Tools, Decide, Agent, Analyze, and Evals, in that order', () => {
  assert.deepEqual(
    MODE_CARDS.map((card) => card.label),
    ['Call', 'Generate', 'Prompt', 'Tools', 'Decide', 'Agent', 'Analyze', 'Evals'],
  );
  assert.deepEqual(
    MODE_CARDS.map((card) => card.id),
    ['call', 'generate', 'prompt', 'tools', 'decide', 'agent', 'analyze', 'evals'],
  );
  assert.deepEqual(
    MODE_CARDS.map((card) => card.kicker),
    [
      'An API call',
      'A language model (LLM)',
      'A language model + a system prompt',
      'A language model + an API',
      'A decision model',
      'A language model + tools, in a loop',
      'A language model + a code runner',
      'One test, many models',
    ],
  );
  assert.equal(AGENT_HONESTY, 'Tools ≠ judgment');
});

test('Call carries the approved copy', () => {
  const call = MODE_CARDS[0];
  assert.deepEqual(call, {
    id: 'call',
    mode: 'call',
    aliases: ['api'],
    label: 'Call',
    kicker: 'An API call',
    lesson: 'An API call is a question one program asks another, in a strict format. The answer comes back as data, not as prose.',
    youSend: 'A request: an address with a few blanks filled in.',
    comesBack: 'Data, in the same shape every time.',
    comesBackShort: 'Data',
    catch: 'Exact ≠ flexible',
    catchNote: 'It answers only the question it was built for.',
    cardBody: 'Ask a computer for one fact. It answers in a strict format, the same way every time.',
    group: 'blocks',
    nextBridge: 'The API needed an exact form. Meet a model that takes plain English.',
    stackWord: 'a call',
  });
  assert.deepEqual(RUN_LABELS.call, { idle: 'Send the request', busy: 'Sending…', again: 'Send it again' });
});

test('Tools carries the approved copy and points back at the Call lab by number', () => {
  const tools = MODE_CARDS.find((card) => card.id === 'tools');
  assert.equal(tools.mode, 'tools');
  assert.equal(tools.group, 'blocks');
  assert.equal(tools.lesson, 'A model can’t look anything up. But it can write a request for an API, and our server can run it.');
  assert.equal(tools.youSend, 'A question, plus a description of one tool.');
  assert.equal(tools.comesBack, 'Not an answer: a request the model wants run.');
  assert.equal(tools.comesBackShort, 'A request');
  assert.equal(tools.catch, 'Asking ≠ doing');
  assert.equal(tools.catchNote, 'The model only writes the request. Our server decides whether to run it.');
  assert.equal(tools.cardBody, 'The model can’t know today’s weather. Hand it the API from lab 1 and it writes the request for our server to run.');
  assert.equal(tools.nextBridge, 'That model wrote a request. The next one writes nothing at all.');
  assert.equal(tools.stackWord, 'a tool');
});

test('a sentence that names another lab takes the number from the list', () => {
  const prompt = MODE_CARDS.find((card) => card.id === 'prompt');
  const agent = MODE_CARDS.find((card) => card.id === 'agent');
  assert.equal(prompt.nextBridge, 'A prompt steers wording, not live facts. Give the model the API from lab 1.');
  assert.equal(
    agent.lesson,
    'An agent is the tool call from lab 4 in a loop: the model asks, our server runs, the result goes back, until the model can answer.',
  );
  assert.equal(labRef('call'), 'lab 1');
  assert.equal(labRef('prompt'), 'lab 3');
  assert.equal(labRef('tools'), 'lab 4');
  assert.equal(labRef('llm'), 'lab 2');
  assert.equal(labRef('nope'), '');

  // The numbers are worked out, not typed: no lab's copy in the source holds
  // a literal "lab 3", and no placeholder reaches a reader.
  const source = read('lib/coachCopy.js').replace(/^\s*\/\/.*$/gm, '');
  const definitions = source.slice(source.indexOf('const LAB_DEFINITIONS = ['), source.indexOf('function labNumberText'));
  assert.equal(/\blab \d/i.test(definitions), false, 'a lab number is typed by hand');
  assert.equal(definitions.match(/\{lab:[a-z]+\}/g).length, 3);
  for (const card of MODE_CARDS) {
    assert.equal(/\{lab:/.test(JSON.stringify(card)), false, card.id);
  }

  // Move a lab and every sentence that names it follows.
  const stub = (id) => ({ id, mode: id, text: 'See {lab:tools}, then {lab:call}.' });
  assert.deepEqual(
    numberLabs([stub('tools'), stub('other'), stub('call')]).map((lab) => lab.text),
    Array(3).fill('See lab 1, then lab 3.'),
  );
  assert.throws(() => fillLabRefs('See {lab:gone}.', MODE_CARDS), /not in the list: gone/);
  // Every other number a visitor reads comes from the same list.
  for (const file of ['lib/toolsLab.js', 'lib/callLab.js', 'lib/promptLab.js', 'components/ToolsWorkbench.js', 'components/CallWorkbench.js', 'components/PromptWorkbench.js']) {
    assert.equal(/\blab [1-9]\b/.test(read(file).replace(/^\s*\/\/.*$/gm, '')), false, `${file} types a lab number by hand`);
  }
});

test('every lab carries every template field', () => {
  MODE_CARDS.forEach((card, index) => {
    assert.deepEqual(Object.keys(card).sort(), [...LAB_FIELDS].sort(), card.id);
    for (const field of LAB_FIELDS) {
      if (field === 'aliases') {
        assert.ok(Array.isArray(card.aliases), `${card.id}.aliases`);
        continue;
      }
      if (field === 'nextBridge' && index === MODE_CARDS.length - 1) {
        assert.equal(card.nextBridge, null, 'the last lab has no bridge');
        continue;
      }
      assert.equal(typeof card[field], 'string', `${card.id}.${field}`);
      assert.ok(card[field].trim().length > 0, `${card.id}.${field} is empty`);
    }
    assert.ok(card.catch.includes(' ≠ '), `${card.id}.catch`);
    assert.ok(LAB_GROUPS.some((group) => group.id === card.group), `${card.id}.group`);
    assert.ok(card.comesBackShort.split(/\s+/).length <= 3, `${card.id}.comesBackShort is short`);
    assert.match(card.stackWord, /^an? \w+$/, `${card.id}.stackWord`);
    for (const old of ['tags', 'title', 'cta', 'mechanic', 'honesty', 'step']) {
      assert.equal(Object.hasOwn(card, old), false, `${card.id}.${old} is gone`);
    }
  });
});

test('the scroll follow has two labels of its own', () => {
  assert.equal(NEW_BELOW_LABEL, 'New below');
  assert.equal(SHOW_ALL_LABEL, 'Show all');
  assert.equal(SHOW_LESS_LABEL, 'Show less');
  // The pill is a real button whose name is the label; the chevron is decoration.
  const pill = read('components/NewBelowPill.js');
  assert.match(pill, /<button\b[\s\S]*?type="button"/);
  assert.match(pill, /\{NEW_BELOW_LABEL\}/);
  assert.match(pill, /className="new-below-chevron"[\s\S]*?aria-hidden="true"/);
  const fence = read('components/CodeFence.js');
  assert.match(fence, /expanded \? SHOW_LESS_LABEL : SHOW_ALL_LABEL/);
  assert.match(fence, /aria-expanded=\{expanded\}/);
});

test('no lab copy shouts, claims calibration, or names a game of chance', () => {
  const shared = [
    HOME_HEADLINE, HOME_LEDE, HOME_START_NOTE, DECISION_BOOLEAN_NOTE, DECISION_THRESHOLD_NOTE,
    ALL_EXAMPLES_LABEL, EXACT_REQUEST_LABEL, CHANGE_SOMETHING_LABEL,
    NEW_BELOW_LABEL, SHOW_ALL_LABEL, SHOW_LESS_LABEL,
    JSON.stringify(RUN_LABELS), JSON.stringify(LAB_GROUPS), stackLine(),
  ];
  for (const text of [...MODE_CARDS.map((card) => JSON.stringify(card)), ...shared]) {
    assert.equal(text.includes('!'), false, text);
    assert.equal(/calibrat/i.test(text), false, text);
    assert.equal(CHANCE_GAME_WORDS.test(text), false, text);
    assert.equal(/same honesty/i.test(text), false, text);
  }
});

test('the legend bands are likely, mixed, unlikely, with no chance-game wording', () => {
  assert.deepEqual(LEGEND_BANDS.map((band) => band.label), ['likely', 'mixed', 'unlikely']);
  assert.deepEqual(LEGEND_BANDS.map((band) => band.id), ['sure', 'unsure', 'very-unsure']);
  for (const band of LEGEND_BANDS) {
    assert.equal(CHANCE_GAME_WORDS.test(band.label), false, band.label);
  }
  // Nothing a visitor can read, anywhere in the app, uses the old band names.
  const files = [
    ...readdirSync('components').filter((name) => name.endsWith('.js')).map((name) => `components/${name}`),
    ...readdirSync('components/lab').map((name) => `components/lab/${name}`),
    ...readdirSync('lib').filter((name) => name.endsWith('.js') && !name.endsWith('.test.js')).map((name) => `lib/${name}`),
  ];
  for (const file of files) {
    assert.equal(/toss-?up|long shot/i.test(read(file)), false, file);
  }
  const header = read('components/ChatInterface.js');
  assert.match(header, /LEGEND_BANDS/);
});

test('?mode=decide is canonical; evaluate and decision stay as aliases', () => {
  assert.equal(modeFromQuery('decide'), 'decision');
  assert.equal(modeFromQuery('evaluate'), 'decision');
  assert.equal(modeFromQuery('decision'), 'decision');
  assert.equal(modeFromQuery('Decide'), 'decision');
  assert.equal(queryForMode('decision'), 'decide');

  assert.equal(modeFromQuery('call'), 'call');
  assert.equal(modeFromQuery('api'), 'call');
  assert.equal(modeFromQuery('API'), 'call');
  assert.equal(queryForMode('call'), 'call');
  assert.equal(modeFromQuery('generate'), 'llm');
  assert.equal(modeFromQuery('llm'), 'llm');
  assert.equal(queryForMode('llm'), 'generate');
  assert.equal(modeFromQuery('prompt'), 'prompt');
  assert.equal(modeFromQuery('system'), 'prompt');
  assert.equal(modeFromQuery('system-prompt'), 'prompt');
  assert.equal(queryForMode('prompt'), 'prompt');
  assert.equal(modeFromQuery('tools'), 'tools');
  assert.equal(modeFromQuery('tool'), 'tools');
  assert.equal(modeFromQuery('Tools'), 'tools');
  assert.equal(queryForMode('tools'), 'tools');
  assert.equal(modeFromQuery('analyze'), 'code');
  assert.equal(modeFromQuery('code'), 'code');
  assert.equal(queryForMode('code'), 'analyze');
  assert.equal(modeFromQuery('agent'), 'agent');
  assert.equal(queryForMode('agent'), 'agent');
  assert.equal(modeFromQuery('evals'), 'evals');
  assert.equal(modeFromQuery('eval'), 'evals');
  assert.equal(modeFromQuery('evaluations'), 'evals');
  assert.equal(queryForMode('evals'), 'evals');

  for (const unknown of ['', 'nope', 'home', null, undefined, 42, 'constructor', '__proto__']) {
    assert.equal(modeFromQuery(unknown), 'home', String(unknown));
  }
  assert.equal(queryForMode('home'), null);

  // Every lab round-trips, and no two labs claim the same query value.
  const seen = new Set();
  for (const card of MODE_CARDS) {
    assert.equal(modeFromQuery(queryForMode(card.mode)), card.mode);
    for (const value of [card.id, ...card.aliases]) {
      assert.equal(seen.has(value), false, value);
      seen.add(value);
    }
  }
});

test('names, numbers and titles all come from the lab list', () => {
  assert.equal(homeEyebrow(), 'Eight short labs');
  assert.match(homeDescription(), /^Eight short labs on how AI works: Call, Generate, Prompt, Tools, Decide, Agent, Analyze, and Evals\./);
  assert.equal(/Evaluate/.test(homeDescription()), false);
  assert.equal(labEyebrow('call'), 'Lab 1 of 8');
  assert.equal(labStepperLabel('call'), 'Lab 1 of 8 · Call');
  assert.equal(labCardName('call'), 'Lab 1: Call, an API call');
  assert.equal(labDocumentTitle('call'), 'ChatProb — Call');
  assert.deepEqual(resetLabels('call'), ['Reset Call', 'Confirm reset Call']);
  assert.equal(labEyebrow('prompt'), 'Lab 3 of 8');
  assert.equal(labStepperLabel('prompt'), 'Lab 3 of 8 · Prompt');
  assert.equal(labCardName('prompt'), 'Lab 3: Prompt, a language model + a system prompt');
  assert.equal(labDocumentTitle('prompt'), 'ChatProb — Prompt');
  assert.deepEqual(resetLabels('prompt'), ['Reset Prompt', 'Confirm reset Prompt']);
  assert.equal(labEyebrow('tools'), 'Lab 4 of 8');
  assert.equal(labStepperLabel('tools'), 'Lab 4 of 8 · Tools');
  assert.equal(labCardName('tools'), 'Lab 4: Tools, a language model + an API');
  assert.equal(labDocumentTitle('tools'), 'ChatProb — Tools');
  assert.deepEqual(resetLabels('tools'), ['Reset Tools', 'Confirm reset Tools']);
  assert.equal(labEyebrow('decide'), 'Lab 5 of 8');
  assert.equal(labEyebrow('decision'), 'Lab 5 of 8');
  assert.equal(labStepperLabel('decision'), 'Lab 5 of 8 · Decide');
  assert.equal(labCardName('decide'), 'Lab 5: Decide, a decision model');
  assert.equal(labCardName('generate'), 'Lab 2: Generate, a language model (LLM)');
  assert.equal(labCardName('evals'), 'Lab 8: Evals, one test, many models');
  assert.equal(labDocumentTitle('decision'), 'ChatProb — Decide');
  assert.equal(labDocumentTitle('llm'), 'ChatProb — Generate');
  assert.equal(labDocumentTitle('code'), 'ChatProb — Analyze');
  assert.equal(labDocumentTitle('agent'), 'ChatProb — Agent');
  assert.equal(labDocumentTitle('evals'), 'ChatProb — Evals');
  assert.match(labDocumentTitle('home'), /^ChatProb — /);
  assert.deepEqual(resetLabels('decision'), ['Reset Decide', 'Confirm reset Decide']);
  assert.deepEqual(resetLabels('evals'), ['Reset Evals', 'Confirm reset Evals']);
  assert.equal(labStep(0), '01');
  assert.equal(labStep(11), '12');
});

test('the Next footer chains every lab and the last one closes the stack', () => {
  assert.deepEqual(
    MODE_CARDS.map((card) => nextLabFor(card.id)?.lab.id ?? null),
    ['generate', 'prompt', 'tools', 'decide', 'agent', 'analyze', 'evals', null],
  );
  const first = nextLabFor('call');
  assert.equal(first.eyebrow, 'Next · Lab 2');
  assert.equal(first.bridge, 'The API needed an exact form. Meet a model that takes plain English.');
  assert.equal(first.button, 'Generate →');
  const second = nextLabFor('generate');
  assert.equal(second.eyebrow, 'Next · Lab 3');
  assert.equal(second.bridge, 'Same model, new steering. Put an instruction ahead of your message and watch the odds shift.');
  assert.equal(second.button, 'Prompt →');
  const third = nextLabFor('prompt');
  assert.equal(third.eyebrow, 'Next · Lab 4');
  assert.equal(third.bridge, 'A prompt steers wording, not live facts. Give the model the API from lab 1.');
  assert.equal(third.button, 'Tools →');
  const fourth = nextLabFor('tools');
  assert.equal(fourth.eyebrow, 'Next · Lab 5');
  assert.equal(fourth.bridge, 'That model wrote a request. The next one writes nothing at all.');
  assert.equal(fourth.button, 'Decide →');
  const seventh = nextLabFor('analyze');
  assert.equal(seventh.eyebrow, 'Next · Lab 8');
  assert.equal(seventh.button, 'Evals →');
  assert.equal(
    stackLine(),
    'That’s the whole stack: a call, a model, a prompt, a tool, a score, a loop, a program, a test.',
  );
});

test('eight labs sit in two groups (four fundamentals, four at work), each under its heading', () => {
  assert.equal(GROUP_MIN_LABS, 3);
  const sections = homeSections();
  assert.deepEqual(sections.map((section) => section.title), ['The building blocks', 'Putting them to work']);
  assert.deepEqual(
    sections.map((section) => section.items.map(({ lab }) => lab.id)),
    [['call', 'generate', 'prompt', 'tools'], ['decide', 'agent', 'analyze', 'evals']],
  );
  assert.deepEqual(sections.map((section) => section.items.map(({ index }) => index)), [[0, 1, 2, 3], [4, 5, 6, 7]]);
  assert.equal(LAB_GROUPS[0].caption, 'An API call, a model call, a system prompt, and the two together.');

  // A shorter or longer list changes the counts, and a group of two turns
  // the headings off again.
  const five = MODE_CARDS.slice(2, 7);
  assert.equal(homeEyebrow(five), 'Five short labs');
  assert.equal(labEyebrow('decide', five), 'Lab 3 of 5');
  assert.equal(homeSections(five).length, 1);
  assert.equal(homeSections(five)[0].title, null);
  assert.equal(stackLine(five), 'That’s the whole stack: a prompt, a tool, a score, a loop, a program.');
  const nine = [...MODE_CARDS, { ...MODE_CARDS[7], id: 'extra', mode: 'extra', label: 'Extra', stackWord: 'an extra' }];
  assert.equal(homeEyebrow(nine), 'Nine short labs');
  assert.equal(labStepperLabel('evals', nine), 'Lab 8 of 9 · Evals');
  assert.equal(nextLabFor('evals', nine).lab.id, 'extra');
});

test('the front door lays its cards out in full rows', () => {
  assert.equal(homeGridClass(1), 'is-1-up');
  assert.equal(homeGridClass(2), 'is-2-up');
  assert.equal(homeGridClass(3), 'is-3-up');
  assert.equal(homeGridClass(4), 'is-2-up');
  assert.equal(homeGridClass(6), 'is-3-up');
  assert.deepEqual(
    homeSections().map((section) => homeGridClass(section.items.length)),
    ['is-2-up', 'is-2-up'],
  );

  const home = read('components/LandingOverview.js');
  assert.match(home, /homeGridClass\(section\.items\.length\)/);
  // The front door opens on the first lab in the list, whichever that is.
  assert.match(home, /const first = MODE_CARDS\[0\];/);
  assert.match(home, /onSelectMode\(first\.mode\)/);
  const css = read('styles/home.css');
  assert.match(css, /\.home-grid \{\s*display: grid;\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(css, /\.home-grid\.is-2-up \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  // The layout for exactly five labs went away with the fifth-lab list.
  assert.equal(css.includes('is-2-over-3'), false);
  assert.equal(read('lib/coachCopy.js').includes('is-2-over-3'), false);
});

test('the header, front door and labs take their names from the list, not from literals', () => {
  const shell = read('components/ChatInterface.js');
  assert.match(shell, /MODE_CARDS\.map/);
  assert.match(shell, /<title>\{labDocumentTitle\(mode\)\}<\/title>/);
  // Next's head manager owns the title and its router owns the address bar;
  // writing either directly is undone while the page hydrates.
  assert.equal(shell.includes('document.title ='), false);
  assert.match(shell, /router\.replace\(/);
  assert.match(shell, /modeFromQuery/);
  assert.match(shell, /queryForMode/);
  for (const label of ['Call', 'Generate', 'Tools', 'Decide', 'Evaluate', 'Analyze', 'Agent', 'LLM', 'Decision', 'Code']) {
    assert.equal(new RegExp(`>\\s*${label}\\s*<`).test(shell), false, `tab label ${label} is hard-coded`);
    assert.equal(shell.includes(`ChatProb — ${label}`), false, `document title ${label} is hard-coded`);
  }
  const home = read('components/LandingOverview.js');
  assert.match(home, /homeSections/);
  assert.match(home, /homeEyebrow/);
  assert.equal(/Four|Five|Six/.test(home), false);
});

test('the color coach sentence is the approved one and names no game of chance', () => {
  assert.equal(
    COACH_TEXT_COLOR,
    'Color shows the odds of the word that landed. A red word is not a mistake: the model took a less likely path and kept going. Tap any word to see the others it weighed.',
  );
  assert.equal(CHANCE_GAME_WORDS.test(COACH_TEXT_COLOR), false);
  // Phones have no hover, so the instruction has to be one that works on both.
  assert.equal(/hover/i.test(COACH_TEXT_COLOR), false);
});

test('the yes-or-no readout is a chance of yes with a static scale', () => {
  assert.equal(DECISION_BOOLEAN_NOTE, 'Low is a clear no. High is a clear yes.');
  assert.equal(
    decisionBooleanReadout('3%'),
    'Chance of yes: 3%. Low is a clear no. High is a clear yes.',
  );
  assert.equal(DECISION_BOOLEAN_NOTE.includes('0.02'), false);
  assert.equal(
    DECISION_THRESHOLD_NOTE,
    'Drag the lines. Nothing is sent to the model: these are your rules, applied to the scores you already have.',
  );
});

test('decision cards name the three answer shapes in plain words', () => {
  const source = read('components/DecisionWorkbench.js');
  assert.match(source, /choice: 'Pick one'/);
  assert.match(source, /score: 'Rate on a scale'/);
  assert.match(source, /boolean: 'Yes or no'/);
  assert.equal(source.includes('boolean · noul'), false);
  assert.equal(/P\(true\)/.test(source), false);
});

test('every lab uses the shared template and its approved button labels', () => {
  assert.deepEqual(RUN_LABELS.call, { idle: 'Send the request', busy: 'Sending…', again: 'Send it again' });
  assert.deepEqual(RUN_LABELS.prompt, { idle: 'Run both prompts', busy: 'Running…', again: 'Run both again' });
  assert.deepEqual(RUN_LABELS.decide, { idle: 'Score it', busy: 'Scoring…', again: 'Score it again' });
  assert.deepEqual(RUN_LABELS.tools, { idle: 'Ask the model', busy: 'Asking…', again: 'Ask again' });
  assert.deepEqual(RUN_LABELS.analyze, { idle: 'Ask the table', busy: 'Working…', again: 'Ask again' });
  assert.deepEqual(RUN_LABELS.agent, { idle: 'Run the agent', busy: 'Running…', again: 'Run it again' });
  assert.deepEqual(RUN_LABELS.evals, { idle: 'Run the eval', busy: 'Running…', again: 'Run it again' });
  assert.equal(ALL_EXAMPLES_LABEL, '← All examples');
  assert.equal(EXACT_REQUEST_LABEL, 'See the exact request');
  assert.equal(CHANGE_SOMETHING_LABEL, 'Now change something');

  const labs = {
    call: read('components/CallWorkbench.js'),
    generate: read('components/ChatInterface.js'),
    prompt: read('components/PromptWorkbench.js'),
    tools: read('components/ToolsWorkbench.js'),
    decide: read('components/DecisionWorkbench.js'),
    analyze: read('components/CodeWorkbench.js'),
    agent: read('components/AgentWorkbench.js'),
    evals: read('components/EvalsWorkbench.js'),
  };
  for (const [id, source] of Object.entries(labs)) {
    for (const part of ['LabIntro', 'ExampleCards', 'LabCrumb', 'ExactRequest', 'ChangeSomething', 'NextLab']) {
      assert.match(source, new RegExp(`<${part}\\b`), `${id} renders ${part}`);
    }
    assert.match(source, /<Receipt\b/, `${id} renders Receipt`);
  }
  // The cards and an open example share one scroller. Each view starts at its
  // top, so a card picked from far down a phone opens on its title and action.
  // LabIntro asks the shared scroll follow for that instead of scrolling itself.
  const intro = read('components/lab/LabIntro.js');
  assert.match(intro, /toTop\(rootRef\.current\)/, 'LabIntro starts each view at the top');
  assert.match(intro, /\}, \[compact, toTop\]\);/, 'and does so when the view changes');
  assert.match(read('components/useStreamFollow.js'), /scroller\.scrollTop = 0/, 'the shared follow does the scrolling');
  // Words the template replaced must not come back in what a visitor reads.
  const visible = [
    ...Object.values(labs),
    read('components/LandingOverview.js'),
    read('components/CodeAnswerBox.js'),
    read('components/CodeFlowDiagram.js'),
    read('lib/codeFlow.js'),
    read('lib/agentFormat.js'),
    read('lib/agentScenarios.js'),
    read('lib/decisionScenarios.js'),
    read('lib/codeDatasets.js'),
    read('lib/evalsScenarios.js'),
  ].map((source) => source.replace(/^\s*\/\/.*$/gm, ''));
  const OLD_WORDS = [
    /All situations/, /All tables/, /All tasks/, /Run this judgment/, /Judging/, /\bRMA log\b/,
    /\bmsgs\b/, /\bnoul\b/, /P\(true\)/, /Model call [12]/, /same honesty/i, /Open task/,
    /step cap/i, /Run the Agent\b/,
  ];
  for (const source of visible) {
    for (const word of OLD_WORDS) {
      assert.equal(word.test(source), false, String(word));
    }
  }
});

test('Generate no longer offers the weather tool: that is the Tools lab', () => {
  const shell = read('components/ChatInterface.js');
  const panel = read('components/SamplingPanel.js');
  // Nothing in Generate can put `tools` on a request or a Control any more.
  assert.doesNotMatch(shell, /tools:\s*(true|false)/);
  assert.doesNotMatch(shell, /sampling\.tools|snapshot\.tools/);
  assert.doesNotMatch(shell, /tool on/);
  assert.doesNotMatch(panel, /weather|WEATHER_TOOL|>Tools</i);
  assert.doesNotMatch(panel, /\btools\b/);
  // A chip that names a lab opens it and sends nothing.
  assert.match(shell, /if \(chip\.lab\) \{\s*switchMode\(chip\.lab\);\s*return;/);
  // It is a real link (new tab, link role), taken over only on a plain click.
  const change = read('components/lab/ChangeSomething.js');
  assert.match(change, /chip\.href \? \(/);
  assert.match(change, /<a\s+key=\{chip\.id \?\? chip\.label\}\s+className="lab-chip is-link"\s+href=\{chip\.href\}/);
  assert.match(change, /if \(!isPlainClick\(event\)\) return;\s*event\.preventDefault\(\);/);
  assert.match(shell, /href: chip\.lab \? `\/\?mode=\$\{queryForMode\(chip\.lab\)\}` : null,/);
  assert.match(read('styles/base.css'), /\.lab-chip\.is-link \{/);
  // Saved conversations still carry their tool turns to the transcript.
  const message = read('components/Message.js');
  assert.match(message, /<ToolRound/);
  assert.match(shell, /toolsOffered=\{offeredTools\(followingAssistant\)\}/);
});

test('Controls keeps Temperature in front and the rest of Sampling behind Go deeper', () => {
  const panel = read('components/SamplingPanel.js');
  const at = (needle) => {
    const index = panel.indexOf(needle);
    assert.ok(index >= 0, needle);
    return index;
  };
  const temperature = at('>Temperature</label>');
  const toggle = at('Go deeper\n');
  const body = at('className="sampling-deeper"');
  const memory = at('>Memory</h4>');
  const delivery = at('>Delivery</h4>');
  assert.ok(temperature < toggle && toggle < body && body < memory && memory < delivery);
  for (const label of ['>Top-p</label>', '>Presence penalty</label>', '>Make it repeatable</label>']) {
    const index = at(label);
    assert.ok(index > body && index < memory, `${label} sits inside Go deeper`);
  }
  assert.equal(panel.match(/Go deeper\n/g).length, 1, 'one disclosure, not one per control');
  assert.match(panel, /aria-expanded=\{deeper\}/);
  assert.match(panel, /hidden=\{!deeper\}/);
  assert.match(panel, /useState\(\(\) => deeperControlsMoved\(\{ topP, presencePenalty, boring \}\)\)/);
  // Memory and Delivery keep their controls.
  for (const label of ['>Forget older turns</label>', '>Exchanges replayed</label>', '>Stream the reply</label>']) {
    assert.ok(at(label) > memory, label);
  }
});

test('the cost card starts closed and floating coach-mark hint cards are not shown', () => {
  const shell = read('components/ChatInterface.js');
  const message = read('components/Message.js');
  assert.match(shell, /const \[lessonOpen, setLessonOpen\] = useState\(false\)/);
  assert.doesNotMatch(shell, /setLessonOpen\(true\)/, 'nothing opens the card except the learner');
  assert.match(shell, /What each request carried/);
  assert.match(shell, /<PromptStaircase messages=\{messages\} \/>/);
  assert.match(shell, /\{lessonOpen \? 'Hide' : 'Details'\}/);
  assert.doesNotMatch(shell, /CoachMark/);
  assert.doesNotMatch(message, /CoachMark/);
  assert.equal(COACH_TEXT_COST.includes('!'), false);
});
