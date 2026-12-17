import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { MODE_CARDS } from './coachCopy.js';
import { EVAL_MODEL_PRESETS } from './evalsCatalog.js';
import { EVAL_SCENARIOS } from './evalsScenarios.js';

// The README and docs/ are checked against the app, so a renamed lab, a
// moved file or a dropped glossary term fails here instead of going stale.

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const exists = (path) => existsSync(new URL(path, root));

const DOC_FILES = ['README.md', ...readdirSync(new URL('docs/', root))
  .filter((name) => name.endsWith('.md'))
  .sort()
  .map((name) => `docs/${name}`)];
const DOCS = Object.fromEntries(DOC_FILES.map((path) => [path, read(path)]));

// The cells of every row of the first table under a heading.
function tableUnder(markdown, heading) {
  const start = markdown.indexOf(`\n${heading}\n`);
  assert.notEqual(start, -1, `heading not found: ${heading}`);
  const lines = markdown.slice(start + heading.length + 2).split('\n');
  const first = lines.findIndex((line) => line.startsWith('|'));
  assert.notEqual(first, -1, `no table under: ${heading}`);
  const rows = [];
  for (const line of lines.slice(first)) {
    if (!line.startsWith('|')) break;
    rows.push(line.split('|').slice(1, -1).map((cell) => cell.trim()));
  }
  // Drop the header row and the |---| row under it.
  return rows.slice(2);
}

// The anchor GitHub gives a heading: lower case, punctuation dropped, spaces
// to hyphens.
function slug(heading) {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');
}

function anchorsOf(markdown) {
  return new Set([...markdown.matchAll(/^#{1,6} (.+)$/gm)].map((match) => slug(match[1])));
}

test('the README lab table matches the lab list: names, order and approved words', () => {
  const rows = tableUnder(DOCS['README.md'], '## The eight labs');
  assert.deepEqual(
    rows.map((row) => row[1]),
    MODE_CARDS.map((lab) => lab.label),
    'lab names and their order',
  );
  assert.deepEqual(
    rows,
    MODE_CARDS.map((lab, index) => [String(index + 1), lab.label, lab.kicker, lab.comesBackShort, lab.catch]),
  );
});

test('the README names every lab address and every route file', () => {
  const readme = DOCS['README.md'];
  for (const lab of MODE_CARDS) {
    assert.ok(readme.includes(`\`/?mode=${lab.id}\``), `README is missing /?mode=${lab.id}`);
    for (const alias of lab.aliases) {
      assert.ok(readme.includes(`\`${alias}\``), `README is missing the older name ${alias}`);
    }
  }
  const routes = [];
  const walk = (dir) => {
    for (const name of readdirSync(new URL(dir, root))) {
      const path = `${dir}${name}`;
      if (statSync(new URL(path, root)).isDirectory()) walk(`${path}/`);
      else if (name.endsWith('.js')) routes.push(path.replace(/^pages/, '').replace(/\.js$/, ''));
    }
  };
  walk('pages/api/');
  assert.ok(routes.length > 0);
  for (const route of routes) {
    assert.match(readme, new RegExp(`\`(GET|POST) ${route}[?\`]`), `README is missing the route ${route}`);
  }
});

test('the README lists every shared lab part, and nothing that is not there', () => {
  const readme = DOCS['README.md'];
  const section = readme.slice(readme.indexOf('\n## How a lab is built\n'), readme.indexOf('\n## Design notes\n'));
  const onDisk = readdirSync(new URL('components/lab/', root)).filter((name) => name.endsWith('.js')).sort();
  const named = tableUnder(section, '## How a lab is built')
    .flatMap((row) => [...row[0].matchAll(/`([A-Za-z]+\.js)`/g)].map((match) => match[1]))
    .sort();
  assert.deepEqual(named, onDisk);
});

const GLOSSARY_TERMS = [
  'API', 'API call', 'request', 'response', 'JSON', 'status code', 'token', 'odds',
  'language model (LLM)', 'system prompt', 'tool', 'tool call', 'decision model', 'score', 'threshold',
  'stage', 'step', 'agent', 'step limit', 'eval', 'grader', 'judge model',
];

test('the glossary defines each core term in one sentence', () => {
  const glossary = DOCS['docs/glossary.md'];
  for (const term of GLOSSARY_TERMS) {
    const start = glossary.indexOf(`\n## ${term}\n\n`);
    assert.notEqual(start, -1, `glossary is missing: ${term}`);
    const body = glossary.slice(start + term.length + 6).split('\n\n')[0];
    const definition = body.replace(/ See \[.*$/s, '');
    assert.ok(definition.length > 20, `${term} has no definition`);
    assert.ok(definition.endsWith('.'), `${term}: the definition should end with a full stop`);
    assert.doesNotMatch(definition.slice(0, -1), /[.?] [A-Z]/, `${term}: more than one sentence`);
    assert.match(body, / See \[/, `${term}: say where the term is first needed`);
  }
});

test('the glossary is in alphabetical order', () => {
  const headings = [...DOCS['docs/glossary.md'].matchAll(/^## (.+)$/gm)].map((match) => match[1]);
  const sorted = [...headings].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase(), 'en'));
  assert.deepEqual(headings, sorted);
});

test('every lab has a docs page that opens with its number and address', () => {
  const pages = {
    call: 'call.md',
    generate: 'generate.md',
    prompt: 'prompt.md',
    tools: 'tools.md',
    decide: 'decision.md',
    analyze: 'code.md',
    agent: 'agent.md',
    evals: 'evals.md',
  };
  MODE_CARDS.forEach((lab, index) => {
    // Generate also has the long walkthrough, which numbers its own chapters.
    if (lab.id === 'generate') {
      assert.match(DOCS['docs/inside-chatprob.md'], new RegExp(`\\*\\*${lab.label}\\*\\*, lab ${index + 1} of ${MODE_CARDS.length}`));
    }
    const page = DOCS[`docs/${pages[lab.id]}`];
    assert.ok(page, `no docs page for ${lab.id}`);
    assert.ok(page.startsWith(`# ${lab.label}\n`), `${pages[lab.id]} should be titled ${lab.label}`);
    assert.ok(page.includes(`Lab ${index + 1} of ${MODE_CARDS.length}. Open it at \`/?mode=${lab.id}\`.`), `${pages[lab.id]}: number and address`);
    assert.ok(page.includes(`**The catch: ${lab.catch}.**`), `${pages[lab.id]}: the catch`);
  });
});

test('docs keep to the copy rules: no games of chance, no exclamation points, no retired names', () => {
  const chance = /\b(dice|coins?|roll(s|ed|ing)?|gambl\w*|bets?|betting|toss-?ups?|long[- ]shots?|lotter\w+)\b/i;
  for (const [path, text] of Object.entries(DOCS)) {
    let inFence = false;
    text.split('\n').forEach((line, index) => {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        return;
      }
      if (inFence) return;
      const where = `${path}:${index + 1}`;
      assert.doesNotMatch(line, chance, `${where} uses a game-of-chance word`);
      // `![` opens a picture in Markdown; any other exclamation point is copy.
      assert.doesNotMatch(line.replace(/!\[/g, '['), /!/, `${where} has an exclamation point`);
      assert.doesNotMatch(line, /\bEvaluate\b|Liquid Glass|View the exact request|View what was sent|step cap/, `${where} uses a retired name`);
    });
  }
});

test('every link between docs points at a file and a heading that exist', () => {
  for (const [path, text] of Object.entries(DOCS)) {
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
    for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = match[1];
      if (/^(https?:|mailto:)/.test(target)) continue;
      const [file, anchor] = target.split('#');
      const resolved = file ? new URL(file, new URL(dir, 'file:///repo/')).pathname.replace('/repo/', '') : path;
      assert.ok(exists(resolved), `${path} links to a missing file: ${target}`);
      if (anchor && resolved.endsWith('.md')) {
        assert.ok(anchorsOf(read(resolved)).has(anchor), `${path} links to a missing heading: ${target}`);
      }
    }
  }
});

test('every repo path written in the docs exists', () => {
  const pathLike = /^(\.github|components|data|docs|lib|pages|public|scripts|styles)\/[\w./\-[\]]*$/;
  for (const [path, text] of Object.entries(DOCS)) {
    for (const match of text.matchAll(/`([^`\n]+)`/g)) {
      const candidate = match[1];
      if (!pathLike.test(candidate)) continue;
      assert.ok(exists(candidate), `${path} names a path that does not exist: ${candidate}`);
    }
  }
});

test('every npm command in the README is a script in package.json', () => {
  const scripts = JSON.parse(read('package.json')).scripts;
  const commands = [...DOCS['README.md'].matchAll(/^npm (?:run )?([a-z]+)/gm)].map((match) => match[1]);
  assert.ok(commands.includes('test') && commands.includes('lint') && commands.includes('build'));
  for (const command of commands) {
    if (command === 'install') continue;
    assert.ok(scripts[command], `README runs "npm ${command}", which package.json does not define`);
  }
});

test('docs/evals.md stays in sync with Lab 7 scenario titles, presets, and NDJSON events', () => {
  const evalsDoc = DOCS['docs/evals.md'];
  for (const scenario of EVAL_SCENARIOS) {
    assert.ok(evalsDoc.includes(scenario.title), `docs/evals.md is missing scenario title: ${scenario.title}`);
    assert.ok(evalsDoc.includes(scenario.graderKind), `docs/evals.md is missing grader kind: ${scenario.graderKind}`);
  }
  for (const preset of EVAL_MODEL_PRESETS) {
    assert.ok(evalsDoc.includes(preset.label), `docs/evals.md is missing model preset: ${preset.label}`);
  }
  for (const eventName of ['`start`', '`cell`', '`model_done`', '`done`', '`error`']) {
    assert.ok(evalsDoc.includes(eventName), `docs/evals.md is missing NDJSON event: ${eventName}`);
  }
  for (const sortLabel of ['Model order', 'Pass rate', 'Speed', 'Cost']) {
    assert.ok(evalsDoc.includes(sortLabel), `docs/evals.md is missing sort label: ${sortLabel}`);
  }
});
