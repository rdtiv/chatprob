// Shared teaching copy across all four ChatProb labs (Generate, Evaluate,
// Analyze, Agent) and the Front Door overview. Keeping every honesty rule,
// coach sentence, and lab summary in one file prevents drift between the
// landing cards, header sub-bars, and tooltips.

export const COACH_TEXT_COLOR =
  "Color is the odds of the word that actually landed. A red word isn't confusion — the model rolled a long shot and kept going. Hover any word to see what else it weighed.";
export const COACH_TEXT_TABS = 'This prompt was answered 3 times — try tab 2.';
export const COACH_TEXT_COST = 'Every request re-sends the whole chat. Watch the pale part grow.';

// One line describing the four labs together.
export const MODE_SUBTITLE =
  'Generate token by token. Evaluate a situation. Analyze a table. Run an agent loop.';

// Front Door overview copy.
export const HOME_HEADLINE = 'Four ways modern AI works — made visible.';
export const HOME_SUBTITLE =
  'Pick any lab to see what the model actually outputs, what our server computes, and where probability stops being truth.';
export const HOME_ORDER_NOTE =
  'New here? Follow 1 through 4 in order — from single-word probability to a full tool-calling loop — or jump straight into any lab.';

// Evaluate tab. The header chip says "Scores ≠ answers".
export const DECISION_COACH = [
  'Context in. Probabilities out. No tokens generated.',
  'A high score can still be the wrong queue — same honesty as Likely ≠ true.',
];

// Static teaching line under the boolean card. It does not change with P(true).
export const DECISION_BOOLEAN_NOTE =
  'P(true) only — low is a clear no; high is a clear yes.';

// Analyze tab. The header chip says "Numbers ≠ narrative".
export const CODE_HONESTY = 'Numbers ≠ narrative';

export const CODE_COACH = [
  'You ask. The model writes TypeScript from a 4-row sample. Our server runs it on the full saved table.',
  'A second model call writes the note from that JSON alone. The write-up can still tell the wrong story — same honesty as Likely ≠ true.',
];

// Agent tab. The header chip says "Tools ≠ judgment".
export const AGENT_HONESTY = 'Tools ≠ judgment';

export const AGENT_COACH = [
  'You set a goal. The model asks for tools. Our server runs them and loops back until it can answer.',
  'Tools return real facts, not judgment — the loop can still miss a detail or stop early, same honesty as Likely ≠ true.',
];

// Single source of truth for the 4-card Front Door and mode sub-bars.
export const MODE_CARDS = [
  {
    id: 'generate',
    step: '01',
    label: 'Generate',
    title: 'Generate text, token by token',
    mechanic: 'Chat with a model and inspect the exact odds behind every word it chose — plus 3 parallel takes from the same prompt.',
    honesty: 'Likely ≠ true',
    tags: ['Token logprobs', '3 parallel takes', 'Temperature & top-p'],
    cta: 'Open Generate',
    documentTitle: 'ChatProb — Generate',
  },
  {
    id: 'evaluate',
    step: '02',
    label: 'Evaluate',
    title: 'Evaluate a situation into scores',
    mechanic: 'Give a real case to a model and get calibrated probabilities across options — without generating a chat reply.',
    honesty: 'Scores ≠ answers',
    tags: ['Decision probabilities', 'Edit & re-score', 'No text generation'],
    cta: 'Open Evaluate',
    documentTitle: 'ChatProb — Evaluate',
  },
  {
    id: 'analyze',
    step: '03',
    label: 'Analyze',
    title: 'Analyze a table by running code',
    mechanic: 'Ask a question about a saved table. Model call 1 writes TypeScript from a 4-row sample, our server runs it on all rows, and Model call 2 explains the JSON.',
    honesty: CODE_HONESTY,
    tags: ['Model-written TypeScript', 'Sandboxed run', 'Two-call receipt'],
    cta: 'Open Analyze',
    documentTitle: 'ChatProb — Analyze',
  },
  {
    id: 'agent',
    step: '04',
    label: 'Agent',
    title: 'Run an agent loop with tools',
    mechanic: 'Give a multi-step goal and watch the model request tools, wait for our server to execute them, feed the results back in, and repeat until it answers.',
    honesty: AGENT_HONESTY,
    tags: ['Multi-step loop', '6 server tools', 'Hard step cap'],
    cta: 'Open Agent',
    documentTitle: 'ChatProb — Agent',
  },
];
