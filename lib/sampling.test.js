import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TEMP_MIN,
  TEMP_MAX,
  TEMP_DEFAULT,
  TOP_P_MIN,
  TOP_P_HARD_MIN,
  TOP_P_MAX,
  TOP_P_DEFAULT,
  PENALTY_MIN,
  PENALTY_MAX,
  PENALTY_DEFAULT,
  clampTemperature,
  clampTopP,
  clampPresencePenalty,
  clampSeed,
  deeperControlsMoved,
} from './sampling.js';

test('clampTemperature returns the default for non-finite input', () => {
  assert.equal(clampTemperature(NaN), TEMP_DEFAULT);
  assert.equal(clampTemperature(undefined), TEMP_DEFAULT);
  assert.equal(clampTemperature(Infinity), TEMP_DEFAULT);
});

test('clampTemperature allows exactly zero', () => {
  assert.equal(clampTemperature(0), 0);
});

test('clampTemperature clamps below the floor to zero', () => {
  assert.equal(clampTemperature(-5), TEMP_MIN);
});

test('clampTemperature clamps above the ceiling to 1.8', () => {
  assert.equal(clampTemperature(5), TEMP_MAX);
});

test('clampTemperature passes through an in-range value', () => {
  assert.equal(clampTemperature(0.7), 0.7);
});

test('clampTemperature coerces a numeric string', () => {
  assert.equal(clampTemperature('0.7'), 0.7);
});

test('clampTopP returns the default for non-finite input', () => {
  assert.equal(clampTopP(NaN), TOP_P_DEFAULT);
  assert.equal(clampTopP(undefined), TOP_P_DEFAULT);
});

test('clampTopP clamps zero up to the hard minimum', () => {
  assert.equal(clampTopP(0), TOP_P_HARD_MIN);
});

test('clampTopP clamps negative input up to the hard minimum', () => {
  assert.equal(clampTopP(-1), TOP_P_HARD_MIN);
});

test('clampTopP clamps above one', () => {
  assert.equal(clampTopP(1.5), TOP_P_MAX);
});

test('clampPresencePenalty returns the default for non-finite input', () => {
  assert.equal(clampPresencePenalty(NaN), PENALTY_DEFAULT);
  assert.equal(clampPresencePenalty(undefined), PENALTY_DEFAULT);
});

test('clampPresencePenalty clamps to the two-sided range', () => {
  assert.equal(clampPresencePenalty(-5), PENALTY_MIN);
  assert.equal(clampPresencePenalty(5), PENALTY_MAX);
});

test('clampSeed returns null for non-finite input', () => {
  assert.equal(clampSeed(NaN), null);
  assert.equal(clampSeed(Infinity), null);
  assert.equal(clampSeed(undefined), null);
});

test('clampSeed returns null for a fractional value', () => {
  assert.equal(clampSeed(1.5), null);
});

test('clampSeed returns null outside the 32-bit range', () => {
  assert.equal(clampSeed(2 ** 31), null);
  assert.equal(clampSeed(-(2 ** 31) - 1), null);
});

test('clampSeed accepts the exact int32 floor', () => {
  assert.equal(clampSeed(-(2 ** 31)), -(2 ** 31));
});

test('clampSeed coerces a numeric string integer', () => {
  assert.equal(clampSeed('42'), 42);
});

test('clampSeed passes through zero', () => {
  assert.equal(clampSeed(0), 0);
});

test('the slider floor for top_p never reaches the degenerate zero', () => {
  assert.ok(TOP_P_MIN > 0);
  assert.ok(TOP_P_MIN >= TOP_P_HARD_MIN);
});

test('Go deeper opens by itself only when a control behind it has been moved', () => {
  assert.equal(deeperControlsMoved({ topP: TOP_P_DEFAULT, presencePenalty: PENALTY_DEFAULT, boring: false }), false);
  assert.equal(deeperControlsMoved({}), false);
  assert.equal(deeperControlsMoved(), false);
  assert.equal(deeperControlsMoved({ topP: 0.5, presencePenalty: PENALTY_DEFAULT, boring: false }), true);
  assert.equal(deeperControlsMoved({ topP: TOP_P_DEFAULT, presencePenalty: 0, boring: false }), true);
  assert.equal(deeperControlsMoved({ topP: TOP_P_DEFAULT, presencePenalty: PENALTY_DEFAULT, boring: true }), true);
  // Temperature is in front of the disclosure, so moving it opens nothing.
  assert.equal(deeperControlsMoved({ temperature: 0, topP: TOP_P_DEFAULT, presencePenalty: PENALTY_DEFAULT }), false);
});
