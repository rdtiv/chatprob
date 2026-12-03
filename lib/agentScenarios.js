// Four examples for the Agent lab, shown with the same example cards as
// Decide and Analyze. Each task requires multi-step tool calls
// where later steps depend on what earlier tools returned.

export const AGENT_MAX_STEPS_MIN = 1;
export const AGENT_MAX_STEPS_MAX = 6;
export const AGENT_MAX_STEPS_DEFAULT = 6;
export const AGENT_STEP_OPTIONS = [2, 4, 6];

export const AGENT_SCENARIOS = [
  {
    id: 'maya-defect-return',
    title: 'Why did Maya’s return stall?',
    blurb: 'Look up Maya Chen’s account, read her order, check the returns log, and apply our policy.',
    coach: 'The second step needs the first step’s answer. The model cannot guess an order number.',
    task:
      'Maya Chen says her recent shipment had loose clips and wants to know if she qualifies for a free expedited replacement or a refund. Check her account, inspect the order, check the returns log for the affected part, and verify our replacement and refund policies.',
  },
  {
    id: 'devon-double-charge',
    title: 'Audit a claimed double charge',
    blurb: 'Check Devon Ortiz’s billing history, work out the exact refund with tax, and see who can approve it.',
    coach: 'The loop looks up the billing facts first, then hands the arithmetic to the calculator tool.',
    task:
      'Devon Ortiz says he was charged twice last month. Check his account and billing events, verify our duplicate-charge policy, calculate the exact total owed back including tax, and tell me whether frontline support can approve it without a manager.',
  },
  {
    id: 'beacon-remake-vs-credit',
    title: 'Remake or credit a plant return?',
    blurb: 'Beacon Plant Ops returned order ORD-7801. Weigh stock, remake lead time, and total dollar value.',
    coach: 'Each step adds facts from a different place. The conversation grows until the model has enough to answer.',
    task:
      'Beacon Plant Ops returned order ORD-7801. Look up the order, check the returns log for every part in it, calculate the total order value, and recommend whether a remake or an account credit fits our policy better (and whether manager approval is needed).',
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

export function getAgentScenario(id) {
  if (typeof id !== 'string') return null;
  return BY_ID.get(id) ?? null;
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
