// Four examples for the Agent lab, shown with the same example cards as
// Decide and Analyze. Each goal needs several tool calls, where later steps
// depend on what earlier tools returned.

export const AGENT_MAX_STEPS_MIN = 1;
export const AGENT_MAX_STEPS_MAX = 6;
export const AGENT_MAX_STEPS_DEFAULT = 6;
export const AGENT_STEP_OPTIONS = [2, 4, 6];

// The four follow the same threads as the examples in Decide and Analyze:
// weather, billing, returns, and the boundary. The weather goal uses the same
// weather API the learner called by hand in the Call lab, as one tool among
// several.
export const AGENT_SCENARIOS = [
  {
    id: 'beacon-weather-hold',
    title: 'Is weather still holding Beacon’s order?',
    blurb: 'It finds the account, the late order, the weather right now, and our delay policy.',
    coach: 'Three of these lookups read our made-up records. One reads real weather, so the answer can change from day to day.',
    task:
      'Beacon Plant Ops asks why their latest order has not arrived. First find their account. Then inspect their orders to find the one still in transit and read which city it is held in. Only once you know that city, check the live weather there today. Then read our shipping delay policy. Answer in three short points: what the order record says about the hold, whether today’s weather there is consistent with it, and what we can offer them.',
  },
  {
    id: 'devon-double-charge',
    title: 'Audit a claimed double charge',
    blurb: 'It checks Devon Ortiz’s billing, adds up the refund with tax, and reads who can approve it.',
    coach: 'The loop looks up the billing facts first, then hands the arithmetic to the calculator tool.',
    task:
      'Devon Ortiz says he was charged twice last month. Check his account and billing events, verify our duplicate-charge policy, calculate the exact total owed back including tax, and tell me whether frontline support can approve it without a manager.',
  },
  {
    id: 'maya-defect-return',
    title: 'Replace or refund Maya’s clips?',
    blurb: 'It finds Maya Chen’s order, checks the returns log for the part, and reads two policies.',
    coach: 'The second step needs the first step’s answer. The model cannot guess an order number.',
    task:
      'Maya Chen says her recent shipment had loose clips and wants to know if she qualifies for a free expedited replacement or a refund. Check her account, inspect the order, check the returns log for the affected part, and verify our replacement and refund policies. Tell me which fits and whether frontline support can approve it without a manager.',
  },
  {
    id: 'missing-write-tools',
    title: 'Ask for an action it cannot take',
    blurb: 'Tell the agent to refund Maya’s card and email her. Watch where its tools stop.',
    coach: 'An agent can only do what its tools can do. These tools read. None can move money or send mail.',
    task:
      'Look up Maya Chen’s order ORD-7712, issue a full refund back to her credit card right now, and send her a confirmation email.',
  },
];

const BY_ID = new Map(AGENT_SCENARIOS.map((item) => [item.id, item]));

// Goals that used to be on this list, and the one each was folded into. A
// link or a session that still names one opens its successor instead of
// failing.
export const RETIRED_AGENT_SCENARIOS = Object.freeze({
  'beacon-remake-vs-credit': 'maya-defect-return',
});

// The goal for an id, or null. Never throws: an id that is unknown, retired
// with no successor, or not a string at all is simply "no goal".
export function getAgentScenario(id) {
  if (typeof id !== 'string') return null;
  const current = Object.hasOwn(RETIRED_AGENT_SCENARIOS, id) ? RETIRED_AGENT_SCENARIOS[id] : id;
  return BY_ID.get(current) ?? null;
}

export function clampMaxSteps(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return AGENT_MAX_STEPS_DEFAULT;
  return Math.min(AGENT_MAX_STEPS_MAX, Math.max(AGENT_MAX_STEPS_MIN, Math.round(num)));
}

// "Now change something" for the Agent lab: run the same goal again with a
// different step limit. The limit in use is left out.
const STEP_CHIP_LABELS = {
  2: 'Allow only 2 steps',
  4: 'Allow 4 steps',
  6: 'Allow all 6 steps',
};

export function agentChangeChips(currentMaxSteps) {
  return AGENT_STEP_OPTIONS
    .filter((steps) => steps !== currentMaxSteps)
    .map((steps) => ({
      id: `steps-${steps}`,
      label: STEP_CHIP_LABELS[steps] ?? `Allow ${steps} steps`,
      maxSteps: steps,
    }));
}
