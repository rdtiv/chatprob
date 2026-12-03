import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AGENT_HONESTY,
  COACH_TEXT_COLOR,
  DECISION_BOOLEAN_NOTE,
  MODE_CARDS,
  MODE_SUBTITLE,
} from './coachCopy.js';

test('the boolean footnote is a static scale, not a sample score', () => {
  assert.equal(
    DECISION_BOOLEAN_NOTE,
    'P(true) only — low is a clear no; high is a clear yes.',
  );
  assert.equal(DECISION_BOOLEAN_NOTE.includes('0.02'), false);
});

test('the header and front door name Generate, Evaluate, Analyze, and Agent', () => {
  assert.equal(
    MODE_SUBTITLE,
    'Generate token by token. Evaluate a situation. Analyze a table. Run an agent loop.',
  );
  assert.equal(AGENT_HONESTY, 'Tools ≠ judgment');
  assert.deepEqual(
    MODE_CARDS.map((card) => card.label),
    ['Generate', 'Evaluate', 'Analyze', 'Agent'],
  );

  const source = readFileSync('components/ChatInterface.js', 'utf8');
  assert.match(source, />\s*Generate\s*</);
  assert.match(source, />\s*Evaluate\s*</);
  assert.match(source, />\s*Analyze\s*</);
  assert.match(source, />\s*Agent\s*</);
  assert.equal(/>\s*LLM\s*</.test(source), false);
  assert.equal(/>\s*Decision\s*</.test(source), false);
  assert.equal(/>\s*Code\s*</.test(source), false);
  assert.match(source, /ChatProb — Generate/);
  assert.match(source, /ChatProb — Evaluate/);
  assert.match(source, /ChatProb — Analyze/);
  assert.match(source, /ChatProb — Agent/);
  assert.match(source, /MODE_SUBTITLE/);
});

// The owner's standing copy rule: explain odds with probability, distributions
// and paths, never with games of chance. The legend band names (toss-up, long
// shot) are a separate decision and are not covered here.
const CHANCE_GAME_WORDS = /\b(dice|die|coin|coin-flips?|roll(ed|s|ing)?|gambl\w*|lotter\w*)\b/i;

test('the color coach sentence is the approved one and names no game of chance', () => {
  assert.equal(
    COACH_TEXT_COLOR,
    'Color shows the odds of the word that landed. A red word is not a mistake: the model took a less likely path and kept going. Tap any word to see the others it weighed.',
  );
  assert.equal(CHANCE_GAME_WORDS.test(COACH_TEXT_COLOR), false);
  // Phones have no hover, so the instruction has to be one that works on both.
  assert.equal(/hover/i.test(COACH_TEXT_COLOR), false);
});

test('front-door cards and the header caption make no calibration claim', () => {
  for (const card of MODE_CARDS) {
    assert.equal(/calibrat/i.test(JSON.stringify(card)), false, card.id);
    assert.equal(CHANCE_GAME_WORDS.test(JSON.stringify(card)), false, card.id);
  }
  const source = readFileSync('components/ChatInterface.js', 'utf8');
  assert.equal(/caption:[^\n]*calibrat/i.test(source), false);
});

test('decision cards name the three answer shapes in plain words', () => {
  const source = readFileSync('components/DecisionWorkbench.js', 'utf8');
  assert.match(source, /choice: 'Pick one'/);
  assert.match(source, /score: 'Rate on a scale'/);
  assert.match(source, /boolean: 'Yes or no'/);
  assert.equal(source.includes('boolean · noul'), false);
});
